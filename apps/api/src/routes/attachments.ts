import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  LIMITS,
  SOCKET_EVENTS,
  detectImageMimeFromBytes,
  isAllowedDeclaredImageMime,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import { generateId, sha256Hex } from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import type { PushDispatcherPort } from "../lib/push-dispatcher.ts";
import type { SlidingWindowRateLimiter } from "../lib/rate-limiter.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import { recordAndEmitNotification } from "./settings.ts";
import {
  signBlobToken,
  verifyBlobToken,
  type ObjectStoragePort,
} from "../storage/object-storage.ts";
import type {
  KiglyStore,
  StoredAttachment,
  StoredDeliveryReceipt,
  StoredMessage,
} from "../store/store.ts";

export interface AttachmentRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  objectStorage: ObjectStoragePort;
  limiter: SlidingWindowRateLimiter;
  hub: RealtimeHub;
  pushDispatcher?: PushDispatcherPort;
  now?: () => number;
}

function sanitizeFileName(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return "image";
  }
  const base = raw.split(/[/\\]/).pop() ?? "image";
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").slice(0, 120).trim();
  return cleaned || "image";
}

function assertConversationAccess(
  store: KiglyStore,
  conversationId: string,
  userId: string,
) {
  const conv = store.findConversationById(conversationId);
  if (!conv || !conv.participantUserIds.includes(userId)) {
    throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  }
  if (!conv.isSelfConversation) {
    const peerId = conv.participantUserIds.find((id) => id !== userId);
    if (peerId) {
      const conn = store.findContactBetween(userId, peerId);
      if (!conn || conn.status !== "accepted") {
        throw new HttpError(
          403,
          "CONTACT_REQUIRED",
          "An accepted contact connection is required.",
        );
      }
    }
  }
  return conv;
}

async function readBinaryBodyWithLimit(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "binary") : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new HttpError(
        413,
        "FILE_TOO_LARGE",
        `Image exceeds maximum allowed size of ${maxBytes} bytes.`,
      );
    }
    chunks.push(buf);
  }
  if (total === 0) {
    throw new HttpError(400, "EMPTY_FILE", "Uploaded file is empty.");
  }
  return Buffer.concat(chunks);
}

export async function handleUploadAuthorisation(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const verdict = deps.limiter.check(`att:upload:${user.id}`, 20, 60_000, nowMs);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    throw new HttpError(429, "RATE_LIMITED", "Too many upload requests.", true);
  }

  const body = await readJsonBody(req);
  if (typeof body.conversationId !== "string") {
    throw new HttpError(400, "INVALID_CONVERSATION", "conversationId is required.");
  }
  const conv = assertConversationAccess(deps.store, body.conversationId, user.id);

  if (!isAllowedDeclaredImageMime(body.mimeType)) {
    throw new HttpError(
      400,
      "UNSUPPORTED_MIME_TYPE",
      "Only JPEG, PNG, and WebP images are supported.",
    );
  }

  if (
    typeof body.fileSize !== "number" ||
    !Number.isInteger(body.fileSize) ||
    body.fileSize <= 0
  ) {
    throw new HttpError(400, "INVALID_FILE_SIZE", "fileSize must be a positive integer.");
  }
  if (body.fileSize > LIMITS.maxImageBytes) {
    throw new HttpError(
      413,
      "FILE_TOO_LARGE",
      `Maximum image size is ${LIMITS.maxImageBytes} bytes (10 MiB).`,
    );
  }

  const attachmentId = generateId();
  const nowIso = new Date(nowMs).toISOString();
  const ttlSec = LIMITS.signedDownloadTtlSeconds;
  const expiresAt = new Date(nowMs + ttlSec * 1000).toISOString();

  const attachment: StoredAttachment = {
    id: attachmentId,
    ownerUserId: user.id,
    conversationId: conv.id,
    storageObjectKey: `${user.id}/${attachmentId}.bin`,
    originalFileName: sanitizeFileName(body.fileName),
    declaredMimeType: body.mimeType,
    detectedMimeType: body.mimeType,
    fileSize: body.fileSize,
    checksum: "",
    status: "pending",
    createdAt: nowIso,
    expiresAt: null,
  };
  await deps.store.createAttachment(attachment);

  const uploadToken = signBlobToken(
    {
      aid: attachment.id,
      op: "upload",
      uid: user.id,
      exp: Math.floor(nowMs / 1000) + ttlSec,
    },
    deps.config.jwtAccessSecret,
  );

  sendJson(res, 201, {
    attachmentId: attachment.id,
    uploadUrl: `/api/attachments/upload/${uploadToken}`,
    expiresAt,
    maxBytes: LIMITS.maxImageBytes,
  });
}

export async function handleUploadBlob(
  req: IncomingMessage,
  res: ServerResponse,
  uploadToken: string,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const claims = verifyBlobToken(uploadToken, "upload", deps.config.jwtAccessSecret, nowMs);
  if (!claims) {
    throw new HttpError(401, "INVALID_UPLOAD_TOKEN", "Upload link is invalid or expired.");
  }

  const attachment = deps.store.findAttachmentById(claims.aid);
  if (!attachment || attachment.ownerUserId !== claims.uid || attachment.status !== "pending") {
    throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Pending upload not found.");
  }

  const bytes = await readBinaryBodyWithLimit(req, LIMITS.maxImageBytes);
  await deps.objectStorage.putBytes(attachment.storageObjectKey, bytes);

  sendJson(res, 200, {
    uploaded: true,
    attachmentId: attachment.id,
    bytesReceived: bytes.length,
  });
}

export async function handleCompleteUpload(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  if (typeof body.attachmentId !== "string") {
    throw new HttpError(400, "INVALID_ATTACHMENT", "attachmentId is required.");
  }

  const attachment = deps.store.findAttachmentById(body.attachmentId);
  if (!attachment || attachment.ownerUserId !== user.id) {
    throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found.");
  }
  if (attachment.status !== "pending") {
    throw new HttpError(
      409,
      "ATTACHMENT_ALREADY_PROCESSED",
      `Attachment is already in state "${attachment.status}".`,
    );
  }

  const bytes = await deps.objectStorage.readBytes(attachment.storageObjectKey);
  if (!bytes) {
    throw new HttpError(400, "UPLOAD_MISSING", "Uploaded file bytes were not found.");
  }

  const detectedMime = detectImageMimeFromBytes(bytes);
  const nowIso = new Date(nowMs).toISOString();
  if (!detectedMime || bytes.length > LIMITS.maxImageBytes) {
    attachment.status = "rejected";
    await deps.store.updateAttachment(attachment);
    await deps.objectStorage.deleteObject(attachment.storageObjectKey);

    await deps.store.appendAuditLog({
      id: generateId(),
      userId: user.id,
      actorDeviceId: deviceId,
      action: "attachment.rejected_invalid_content",
      ipHash: sha256Hex(getClientIp(req)),
      userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
      metadata: { attachmentId: attachment.id, byteLength: bytes.length },
      createdAt: nowIso,
    });

    throw new HttpError(
      400,
      "UNSUPPORTED_IMAGE_CONTENT",
      "Uploaded file content is not a valid JPEG, PNG, or WebP image.",
    );
  }

  attachment.detectedMimeType = detectedMime;
  attachment.fileSize = bytes.length;
  attachment.checksum = createHash("sha256").update(bytes).digest("hex");
  attachment.status = "active";
  await deps.store.updateAttachment(attachment);

  let createdMessage: StoredMessage | null = null;
  if (typeof body.clientMessageId === "string" && body.clientMessageId.trim().length >= 4) {
    const conv = assertConversationAccess(deps.store, attachment.conversationId, user.id);
    const clientMessageId = body.clientMessageId.trim();
    const existing = deps.store.findMessageByIdempotency(conv.id, user.id, clientMessageId);
    if (existing) {
      createdMessage = existing;
    } else {
      const caption =
        typeof body.caption === "string" && body.caption.trim().length > 0
          ? body.caption.trim().slice(0, 500)
          : null;
      const seq = conv.nextSeq;
      conv.nextSeq += 1;
      conv.lastMessageAt = nowIso;
      conv.lastMessagePreview = caption ? `[Image] ${caption.slice(0, 60)}` : "[Image]";
      conv.updatedAt = nowIso;
      await deps.store.updateConversation(conv);

      createdMessage = {
        id: generateId(),
        conversationId: conv.id,
        senderUserId: user.id,
        senderDeviceId: deviceId,
        clientMessageId,
        seq,
        messageType: "image",
        encryptionMode: "transport-acl",
        textContent: caption,
        encryptedPayload: null,
        attachmentId: attachment.id,
        replyToMessageId: null,
        deliveryState: "sent",
        createdAt: nowIso,
        editedAt: null,
        deletedAt: null,
      };
      await deps.store.createMessage(createdMessage);

      for (const uid of conv.participantUserIds) {
        const devices = deps.store
          .listUserDevices(uid)
          .filter((d) => d.deviceStatus === "active" && d.id !== deviceId);
        for (const targetDevice of devices) {
          const receipt: StoredDeliveryReceipt = {
            id: generateId(),
            messageId: createdMessage.id,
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
            deps.hub.emitToDevice(targetDevice.id, SOCKET_EVENTS.attachmentAvailable, {
              attachment,
              message: createdMessage,
            });
            deps.hub.emitToDevice(targetDevice.id, SOCKET_EVENTS.messageNew, {
              message: createdMessage,
            });
          } else if (
            targetDevice.platform === "android" &&
            targetDevice.pushToken &&
            deps.pushDispatcher
          ) {
            await deps.pushDispatcher.sendWake(targetDevice, targetDevice.pushToken, {
              type: "kigly_wake",
              event: "message_available",
              conversationId: conv.id,
              messageId: createdMessage.id,
            });
          }
        }
        deps.hub.emitToWebSessions(uid, SOCKET_EVENTS.attachmentAvailable, {
          attachment,
          message: createdMessage,
        });
        deps.hub.emitToWebSessions(uid, SOCKET_EVENTS.messageNew, {
          message: createdMessage,
        });
        if (uid !== user.id || conv.isSelfConversation) {
          await recordAndEmitNotification(
            deps.hub,
            deps.store,
            uid,
            user.id,
            deviceId,
            createdMessage,
            nowMs,
            {
              excludeEndpoint:
                typeof body.excludeEndpoint === "string" ? body.excludeEndpoint : undefined,
              senderTabId: typeof body.senderTabId === "string" ? body.senderTabId : undefined,
              targetDeviceId:
                typeof body.targetDeviceId === "string" ? body.targetDeviceId : undefined,
              targetSubscriptionId:
                typeof body.targetSubscriptionId === "string"
                  ? body.targetSubscriptionId
                  : undefined,
            },
          );
        }
      }
    }
  }

  sendJson(res, 200, { attachment, message: createdMessage });
}

export async function handleDownloadAuthorisation(
  req: IncomingMessage,
  res: ServerResponse,
  attachmentId: string,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);

  const attachment = deps.store.findAttachmentById(attachmentId);
  if (!attachment || attachment.status !== "active") {
    throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found.");
  }

  assertConversationAccess(deps.store, attachment.conversationId, user.id);

  const ttlSec = LIMITS.signedDownloadTtlSeconds;
  const expiresAt = new Date(nowMs + ttlSec * 1000).toISOString();
  const downloadToken = signBlobToken(
    {
      aid: attachment.id,
      op: "download",
      uid: user.id,
      exp: Math.floor(nowMs / 1000) + ttlSec,
    },
    deps.config.jwtAccessSecret,
  );

  sendJson(res, 200, {
    downloadUrl: `/api/attachments/download/${downloadToken}`,
    expiresAt,
    mimeType: attachment.detectedMimeType,
    fileSize: attachment.fileSize,
    originalFileName: attachment.originalFileName,
  });
}

export async function handleDownloadBlob(
  _req: IncomingMessage,
  res: ServerResponse,
  downloadToken: string,
  url: URL,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const claims = verifyBlobToken(downloadToken, "download", deps.config.jwtAccessSecret, nowMs);
  if (!claims) {
    throw new HttpError(401, "INVALID_DOWNLOAD_TOKEN", "Download link is invalid or expired.");
  }

  const attachment = deps.store.findAttachmentById(claims.aid);
  if (!attachment || attachment.status !== "active") {
    throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found or deleted.");
  }

  assertConversationAccess(deps.store, attachment.conversationId, claims.uid);

  const bytes = await deps.objectStorage.readBytes(attachment.storageObjectKey);
  if (!bytes) {
    throw new HttpError(404, "BLOB_MISSING", "Image blob is no longer available.");
  }

  const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
  res.statusCode = 200;
  res.setHeader("Content-Type", attachment.detectedMimeType);
  res.setHeader("Content-Length", String(bytes.byteLength));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${attachment.originalFileName}"`,
  );
  res.end(Buffer.from(bytes));
}

export async function handleDeleteAttachment(
  req: IncomingMessage,
  res: ServerResponse,
  attachmentId: string,
  deps: AttachmentRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);

  const attachment = deps.store.findAttachmentById(attachmentId);
  if (!attachment || attachment.ownerUserId !== user.id) {
    throw new HttpError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found.");
  }

  attachment.status = "deleted";
  await deps.store.updateAttachment(attachment);
  await deps.objectStorage.deleteObject(attachment.storageObjectKey);

  sendJson(res, 200, { deleted: true, attachmentId: attachment.id });
}

export async function purgeOrphanPendingAttachments(
  store: KiglyStore,
  objectStorage: ObjectStoragePort,
  nowMs = Date.now(),
  maxPendingAgeMs = 15 * 60 * 1000,
): Promise<number> {
  const cutoffIso = new Date(nowMs - maxPendingAgeMs).toISOString();
  const orphans = store.listOrphanPendingAttachments(cutoffIso);
  for (const att of orphans) {
    att.status = "deleted";
    await store.updateAttachment(att);
    await objectStorage.deleteObject(att.storageObjectKey);
  }
  return orphans.length;
}
