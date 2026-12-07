import type { IncomingMessage, ServerResponse } from "node:http";
import {
  SOCKET_EVENTS,
  canTransitionMessageState,
  validateMessageText,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import { generateId } from "../lib/crypto.ts";
import { HttpError, readJsonBody, sendJson } from "../lib/http.ts";
import type { PushDispatcherPort } from "../lib/push-dispatcher.ts";
import type { SlidingWindowRateLimiter } from "../lib/rate-limiter.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import { recordAndEmitNotification } from "./settings.ts";
import type {
  KiglyStore,
  StoredConversation,
  StoredDeliveryReceipt,
  StoredMessage,
} from "../store/store.ts";

export interface MessageRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  limiter: SlidingWindowRateLimiter;
  hub: RealtimeHub;
  pushDispatcher?: PushDispatcherPort;
  now?: () => number;
}

function assertParticipant(conv: StoredConversation | null, userId: string): StoredConversation {
  if (!conv || !conv.participantUserIds.includes(userId)) {
    throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }
  return conv;
}

function assertContactStillAllowed(
  conv: StoredConversation,
  senderUserId: string,
  store: KiglyStore,
): void {
  if (conv.isSelfConversation) return;
  const peerId = conv.participantUserIds.find((id) => id !== senderUserId);
  if (!peerId) return;
  const conn = store.findContactBetween(senderUserId, peerId);
  if (!conn || conn.status !== "accepted") {
    throw new HttpError(
      403,
      "CONTACT_REQUIRED",
      "An approved contact connection is required to message this person.",
    );
  }
}

export async function handleListConversations(
  req: IncomingMessage,
  res: ServerResponse,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conversations = deps.store.listUserConversations(user.id).map((conv) => {
    let displayTitle = conv.title ?? "Conversation";
    if (!conv.isSelfConversation) {
      const peerId = conv.participantUserIds.find((id) => id !== user.id);
      if (peerId) {
        const peer = deps.store.findUserById(peerId);
        const conn = deps.store.findContactBetween(user.id, peerId);
        displayTitle = conn?.nicknamesByUserId[user.id] ?? peer?.displayName ?? "Contact";
      }
    }
    return { ...conv, displayTitle };
  });
  sendJson(res, 200, { conversations });
}

export async function handleCreateConversation(
  req: IncomingMessage,
  res: ServerResponse,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  const rawRecipient =
    typeof body.recipientUserId === "string" && body.recipientUserId.trim().length > 0
      ? body.recipientUserId.trim()
      : user.id;

  const isSelf = rawRecipient === user.id;
  if (!isSelf) {
    const recipient = deps.store.findUserById(rawRecipient);
    if (!recipient) {
      throw new HttpError(404, "USER_NOT_FOUND", "Recipient account not found.");
    }
    const conn = deps.store.findContactBetween(user.id, rawRecipient);
    if (!conn || conn.status !== "accepted") {
      throw new HttpError(
        403,
        "CONTACT_REQUIRED",
        "You must have an accepted connection before messaging this user.",
      );
    }
  }

  const participants = isSelf ? [user.id] : [user.id, rawRecipient].sort();
  const existing = deps.store.findConversationByParticipants(participants);
  if (existing) {
    sendJson(res, 200, { conversation: existing });
    return;
  }

  const nowIso = new Date(nowMs).toISOString();
  const conv = await deps.store.createConversation({
    id: generateId(),
    participantUserIds: participants,
    isSelfConversation: isSelf,
    title: isSelf ? "My Devices" : null,
    lastMessageAt: null,
    lastMessagePreview: null,
    nextSeq: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  sendJson(res, 201, { conversation: conv });
}

export async function handleSendMessage(
  req: IncomingMessage,
  res: ServerResponse,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);

  const verdict = deps.limiter.check(`msg:send:${user.id}`, 120, 60_000, nowMs);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    throw new HttpError(429, "RATE_LIMITED", "Too many messages sent.", true);
  }

  const body = await readJsonBody(req);
  if (typeof body.conversationId !== "string") {
    throw new HttpError(400, "INVALID_CONVERSATION", "conversationId is required.");
  }
  const conv = assertParticipant(deps.store.findConversationById(body.conversationId), user.id);
  assertContactStillAllowed(conv, user.id, deps.store);

  if (
    typeof body.clientMessageId !== "string" ||
    body.clientMessageId.trim().length < 4 ||
    body.clientMessageId.trim().length > 128
  ) {
    throw new HttpError(
      400,
      "INVALID_CLIENT_MESSAGE_ID",
      "clientMessageId (4–128 chars) is required for idempotent delivery.",
    );
  }
  const clientMessageId = body.clientMessageId.trim();

  // Idempotency: return existing message without creating duplicates or re-emitting
  const existing = deps.store.findMessageByIdempotency(conv.id, user.id, clientMessageId);
  if (existing) {
    sendJson(res, 200, { message: existing, duplicate: true });
    return;
  }

  const textRes = validateMessageText(body.textContent);
  if (!textRes.ok) {
    throw new HttpError(400, textRes.code, textRes.message);
  }

  let replyToMessageId: string | null = null;
  if (typeof body.replyToMessageId === "string" && body.replyToMessageId.trim().length > 0) {
    const parent = deps.store.findMessageById(body.replyToMessageId.trim());
    if (!parent || parent.conversationId !== conv.id) {
      throw new HttpError(400, "INVALID_REPLY_TARGET", "Reply target message not found.");
    }
    replyToMessageId = parent.id;
  }

  const nowIso = new Date(nowMs).toISOString();
  const seq = conv.nextSeq;
  conv.nextSeq += 1;
  conv.lastMessageAt = nowIso;
  conv.lastMessagePreview = textRes.value.slice(0, 80);
  conv.updatedAt = nowIso;
  await deps.store.updateConversation(conv);

  const message: StoredMessage = {
    id: generateId(),
    conversationId: conv.id,
    senderUserId: user.id,
    senderDeviceId: deviceId,
    clientMessageId,
    seq,
    messageType: "text",
    encryptionMode: "transport-acl",
    textContent: textRes.value,
    encryptedPayload: null,
    attachmentId: null,
    replyToMessageId,
    deliveryState: "sent", // Never "delivered" until recipient device acknowledges!
    createdAt: nowIso,
    editedAt: null,
    deletedAt: null,
  };
  await deps.store.createMessage(message);

  // Create per-device delivery receipts for all active target devices
  for (const uid of conv.participantUserIds) {
    const devices = deps.store
      .listUserDevices(uid)
      .filter((d) => d.deviceStatus === "active" && d.id !== deviceId);

    for (const targetDevice of devices) {
      const receipt: StoredDeliveryReceipt = {
        id: generateId(),
        messageId: message.id,
        conversationId: conv.id,
        recipientUserId: uid,
        recipientDeviceId: targetDevice.id,
        deliveryStatus: "sent",
        sentAt: nowIso,
        deliveredAt: null,
        readAt: null,
      };
      await deps.store.createDeliveryReceipt(receipt);
      if (deps.hub.isDeviceOnline(targetDevice.id)) {
        deps.hub.emitToDevice(targetDevice.id, SOCKET_EVENTS.messageNew, { message });
      } else if (
        targetDevice.platform === "android" &&
        targetDevice.pushToken &&
        deps.pushDispatcher
      ) {
        await deps.pushDispatcher.sendWake(targetDevice, targetDevice.pushToken, {
          type: "kigly_wake",
          event: "message_available",
          conversationId: conv.id,
          messageId: message.id,
        });
      }
    }

    // Also notify browser sessions signed in directly via account session (without deviceId)
    deps.hub.emitToWebSessions(uid, SOCKET_EVENTS.messageNew, { message });
    if (uid !== user.id || conv.isSelfConversation) {
      await recordAndEmitNotification(deps.hub, deps.store, uid, user.id, deviceId, message, nowMs, {
        excludeEndpoint: typeof body.excludeEndpoint === "string" ? body.excludeEndpoint : undefined,
        senderTabId: typeof body.senderTabId === "string" ? body.senderTabId : undefined,
        targetDeviceId: typeof body.targetDeviceId === "string" ? body.targetDeviceId : undefined,
        targetSubscriptionId:
          typeof body.targetSubscriptionId === "string" ? body.targetSubscriptionId : undefined,
      });
    }
  }

  sendJson(res, 201, { message, duplicate: false });
}

export async function handleListMessages(
  req: IncomingMessage,
  res: ServerResponse,
  conversationId: string,
  url: URL,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conv = assertParticipant(deps.store.findConversationById(conversationId), user.id);

  const beforeSeqRaw = url.searchParams.get("beforeSeq");
  const limitRaw = url.searchParams.get("limit");
  const search = url.searchParams.get("q") ?? undefined;

  const beforeSeq = beforeSeqRaw ? Number(beforeSeqRaw) : undefined;
  const limit = limitRaw ? Number(limitRaw) : undefined;

  const messages = deps.store.listConversationMessages(conv.id, {
    ...(beforeSeq !== undefined && Number.isFinite(beforeSeq) ? { beforeSeq } : {}),
    ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
    ...(search ? { search } : {}),
  });

  sendJson(res, 200, { messages });
}

export async function handleListPendingMessages(
  req: IncomingMessage,
  res: ServerResponse,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  if (!deviceId) {
    sendJson(res, 200, { messages: [] });
    return;
  }
  const messages = deps.store.listPendingMessagesForDevice(deviceId);
  sendJson(res, 200, { messages });
}

export async function handleAckDelivered(
  req: IncomingMessage,
  res: ServerResponse,
  messageId: string,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const msg = deps.store.findMessageById(messageId);
  if (!msg) {
    throw new HttpError(404, "MESSAGE_NOT_FOUND", "Message not found.");
  }
  const conv = assertParticipant(deps.store.findConversationById(msg.conversationId), user.id);
  if (!conv.isSelfConversation && msg.senderUserId === user.id) {
    throw new HttpError(400, "CANNOT_ACK_OWN_MESSAGE", "Sender cannot acknowledge own message.");
  }
  if (conv.isSelfConversation && deviceId && msg.senderDeviceId === deviceId) {
    throw new HttpError(
      400,
      "CANNOT_ACK_OWN_MESSAGE",
      "Sending device cannot acknowledge its own message.",
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  if (deviceId) {
    const receipt = deps.store.findReceiptForMessageAndDevice(msg.id, deviceId);
    if (receipt && receipt.deliveryStatus === "sent") {
      receipt.deliveryStatus = "delivered";
      receipt.deliveredAt = nowIso;
      await deps.store.updateDeliveryReceipt(receipt);
    }
  }

  if (msg.deliveryState === "sent" && canTransitionMessageState(msg.deliveryState, "delivered")) {
    msg.deliveryState = "delivered";
    await deps.store.updateMessage(msg);
    for (const uid of conv.participantUserIds) {
      deps.hub.emitToUser(uid, SOCKET_EVENTS.messageDelivered, {
        messageId: msg.id,
        conversationId: msg.conversationId,
        deliveredAt: nowIso,
        byDeviceId: deviceId,
      });
    }
  }

  sendJson(res, 200, { message: msg });
}

export async function handleMarkRead(
  req: IncomingMessage,
  res: ServerResponse,
  messageId: string,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const msg = deps.store.findMessageById(messageId);
  if (!msg) {
    throw new HttpError(404, "MESSAGE_NOT_FOUND", "Message not found.");
  }
  const conv = assertParticipant(deps.store.findConversationById(msg.conversationId), user.id);
  if (!conv.isSelfConversation && msg.senderUserId === user.id) {
    throw new HttpError(400, "CANNOT_READ_OWN_MESSAGE", "Sender cannot mark own message as read.");
  }
  if (conv.isSelfConversation && deviceId && msg.senderDeviceId === deviceId) {
    throw new HttpError(
      400,
      "CANNOT_READ_OWN_MESSAGE",
      "Sending device cannot mark its own message read.",
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  if (deviceId) {
    const receipt = deps.store.findReceiptForMessageAndDevice(msg.id, deviceId);
    if (receipt) {
      if (receipt.deliveredAt === null) receipt.deliveredAt = nowIso;
      receipt.deliveryStatus = "read";
      receipt.readAt = nowIso;
      await deps.store.updateDeliveryReceipt(receipt);
    }
  }

  // Ensure delivered state before read, and respect user's readReceiptsEnabled preference
  if (msg.deliveryState === "sent" && canTransitionMessageState(msg.deliveryState, "delivered")) {
    msg.deliveryState = "delivered";
    await deps.store.updateMessage(msg);
  }

  if (user.readReceiptsEnabled && canTransitionMessageState(msg.deliveryState, "read")) {
    msg.deliveryState = "read";
    await deps.store.updateMessage(msg);
    for (const uid of conv.participantUserIds) {
      deps.hub.emitToUser(uid, SOCKET_EVENTS.messageRead, {
        messageId: msg.id,
        conversationId: msg.conversationId,
        readAt: nowIso,
      });
    }
  }

  sendJson(res, 200, { message: msg, readReceiptPublished: user.readReceiptsEnabled });
}

export async function handleDeleteMessage(
  req: IncomingMessage,
  res: ServerResponse,
  messageId: string,
  deps: MessageRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const msg = deps.store.findMessageById(messageId);
  if (!msg) {
    throw new HttpError(404, "MESSAGE_NOT_FOUND", "Message not found.");
  }
  const conv = assertParticipant(deps.store.findConversationById(msg.conversationId), user.id);
  if (msg.senderUserId !== user.id && !conv.isSelfConversation) {
    throw new HttpError(403, "FORBIDDEN", "Only the sender can delete this message.");
  }

  const nowIso = new Date(nowMs).toISOString();
  msg.deletedAt = nowIso;
  msg.textContent = null;
  await deps.store.updateMessage(msg);

  for (const uid of conv.participantUserIds) {
    deps.hub.emitToUser(uid, SOCKET_EVENTS.messageDeleted, {
      messageId: msg.id,
      conversationId: msg.conversationId,
      deletedAt: nowIso,
    });
  }

  sendJson(res, 200, { deleted: true, message: msg });
}
