import type { IncomingMessage, ServerResponse } from "node:http";
import {
  SOCKET_EVENTS,
  type QuietHoursConfig,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import { generateId } from "../lib/crypto.ts";
import { HttpError, readJsonBody, sendJson } from "../lib/http.ts";
import { ensureVapidKeys, sendWebPushToUser } from "../lib/web-push.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import type {
  KiglyStore,
  StoredMessage,
  StoredNotificationHistory,
  StoredNotificationPreference,
} from "../store/store.ts";

export interface SettingsRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  hub: RealtimeHub;
  now?: () => number;
}

const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function defaultNotificationPref(
  userId: string,
  deviceId: string | null,
  nowIso: string,
): StoredNotificationPreference {
  return {
    id: `${userId}:${deviceId ?? "global"}`,
    userId,
    deviceId,
    enabled: true,
    showPreview: true,
    soundEnabled: true,
    messageAlertsEnabled: true,
    imageAlertsEnabled: true,
    mutedContactUserIds: [],
    quietHours: {
      enabled: false,
      startLocalTime: "22:00",
      endLocalTime: "07:00",
      timezone: "UTC",
    },
    updatedAt: nowIso,
  };
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isInQuietHours(q: QuietHoursConfig, nowMs: number): boolean {
  if (!q.enabled) return false;
  const tz = isValidTimeZone(q.timezone) ? q.timezone : "UTC";
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(nowMs));
  const localTime = formatted.startsWith("24:") ? `00:${formatted.slice(3)}` : formatted;

  if (q.startLocalTime === q.endLocalTime) return false;
  if (q.startLocalTime < q.endLocalTime) {
    return localTime >= q.startLocalTime && localTime < q.endLocalTime;
  }
  return localTime >= q.startLocalTime || localTime < q.endLocalTime;
}

export function resolveEffectiveNotificationPref(
  store: KiglyStore,
  userId: string,
  deviceId: string | null,
  nowIso: string,
): StoredNotificationPreference {
  if (deviceId) {
    const devPref = store.getNotificationPreference(userId, deviceId);
    if (devPref) return devPref;
  }
  return store.getNotificationPreference(userId, null) ?? defaultNotificationPref(userId, null, nowIso);
}

export async function recordNotificationForMessage(
  store: KiglyStore,
  recipientUserId: string,
  senderUserId: string,
  msg: StoredMessage,
  nowMs: number,
): Promise<{ item: StoredNotificationHistory; soundEnabled: boolean }> {
  const nowIso = new Date(nowMs).toISOString();
  const pref = resolveEffectiveNotificationPref(store, recipientUserId, null, nowIso);

  const category = msg.messageType === "image" ? "image" : "message";
  const categoryAllowed =
    category === "image" ? pref.imageAlertsEnabled : pref.messageAlertsEnabled;
  const muted = pref.mutedContactUserIds.includes(senderUserId);
  const quiet = isInQuietHours(pref.quietHours, nowMs);
  const suppressedByPolicy = !pref.enabled || !categoryAllowed || muted || quiet;

  const sender = store.findUserById(senderUserId);
  const title = sender && recipientUserId !== senderUserId ? sender.displayName : "KIGLY";
  const body = !pref.showPreview
    ? "New message"
    : msg.messageType === "image"
      ? msg.textContent
        ? `Photo: ${msg.textContent}`
        : "Sent a private image"
      : (msg.textContent ?? "New message");

  const item: StoredNotificationHistory = {
    id: generateId(),
    userId: recipientUserId,
    category,
    title,
    body: body.slice(0, 160),
    conversationId: msg.conversationId,
    messageId: msg.id,
    suppressedByPolicy,
    readAt: null,
    createdAt: nowIso,
  };
  await store.appendNotificationHistory(item);
  return { item, soundEnabled: pref.soundEnabled };
}

export async function recordAndEmitNotification(
  hub: RealtimeHub,
  store: KiglyStore,
  recipientUserId: string,
  senderUserId: string,
  senderDeviceId: string | null,
  msg: StoredMessage,
  nowMs: number,
): Promise<StoredNotificationHistory> {
  const { item, soundEnabled } = await recordNotificationForMessage(
    store,
    recipientUserId,
    senderUserId,
    msg,
    nowMs,
  );
  if (!item.suppressedByPolicy) {
    hub.emitToUser(recipientUserId, SOCKET_EVENTS.notificationAlert, {
      notification: item,
      clientMessageId: msg.clientMessageId,
      soundEnabled,
      senderUserId,
      senderDeviceId,
      isTest: false,
    });
    void sendWebPushToUser(store, recipientUserId, {
      title: item.title,
      body: item.body,
      tag: item.messageId ?? item.id,
      url: "/",
    });
  }
  return item;
}

export async function handleGetNotificationSettings(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const requestedDeviceId = url.searchParams.get("deviceId") ?? deviceId;
  if (requestedDeviceId) {
    const dev = deps.store.findDeviceById(requestedDeviceId);
    if (!dev || dev.userId !== user.id) {
      throw new HttpError(404, "DEVICE_NOT_FOUND", "Device not found.");
    }
  }
  const nowIso = new Date(nowMs).toISOString();
  const settings = resolveEffectiveNotificationPref(
    deps.store,
    user.id,
    requestedDeviceId,
    nowIso,
  );
  sendJson(res, 200, { settings });
}

export async function handleUpdateNotificationSettings(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  const targetDeviceId =
    typeof body.deviceId === "string" && body.deviceId.trim().length > 0
      ? body.deviceId.trim()
      : null;
  if (targetDeviceId) {
    const dev = deps.store.findDeviceById(targetDeviceId);
    if (!dev || dev.userId !== user.id) {
      throw new HttpError(404, "DEVICE_NOT_FOUND", "Device not found.");
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const existing =
    deps.store.getNotificationPreference(user.id, targetDeviceId) ??
    defaultNotificationPref(user.id, targetDeviceId, nowIso);

  const next: StoredNotificationPreference = {
    ...existing,
    quietHours: { ...existing.quietHours },
    mutedContactUserIds: [...existing.mutedContactUserIds],
    updatedAt: nowIso,
  };

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "INVALID_INPUT", "enabled must be boolean.");
    next.enabled = body.enabled;
  }
  if (body.showPreview !== undefined) {
    if (typeof body.showPreview !== "boolean") throw new HttpError(400, "INVALID_INPUT", "showPreview must be boolean.");
    next.showPreview = body.showPreview;
  }
  if (body.soundEnabled !== undefined) {
    if (typeof body.soundEnabled !== "boolean") throw new HttpError(400, "INVALID_INPUT", "soundEnabled must be boolean.");
    next.soundEnabled = body.soundEnabled;
  }
  if (body.messageAlertsEnabled !== undefined) {
    if (typeof body.messageAlertsEnabled !== "boolean") {
      throw new HttpError(400, "INVALID_INPUT", "messageAlertsEnabled must be boolean.");
    }
    next.messageAlertsEnabled = body.messageAlertsEnabled;
  }
  if (body.imageAlertsEnabled !== undefined) {
    if (typeof body.imageAlertsEnabled !== "boolean") {
      throw new HttpError(400, "INVALID_INPUT", "imageAlertsEnabled must be boolean.");
    }
    next.imageAlertsEnabled = body.imageAlertsEnabled;
  }
  if (body.mutedContactUserIds !== undefined) {
    if (!Array.isArray(body.mutedContactUserIds) || body.mutedContactUserIds.some((x) => typeof x !== "string")) {
      throw new HttpError(400, "INVALID_INPUT", "mutedContactUserIds must be an array of user IDs.");
    }
    next.mutedContactUserIds = Array.from(new Set(body.mutedContactUserIds));
  }
  if (body.quietHours !== undefined) {
    if (typeof body.quietHours !== "object" || body.quietHours === null || Array.isArray(body.quietHours)) {
      throw new HttpError(400, "INVALID_QUIET_HOURS", "quietHours must be an object.");
    }
    const qh = body.quietHours as Record<string, unknown>;
    if (qh.enabled !== undefined) {
      if (typeof qh.enabled !== "boolean") throw new HttpError(400, "INVALID_QUIET_HOURS", "quietHours.enabled must be boolean.");
      next.quietHours.enabled = qh.enabled;
    }
    if (qh.startLocalTime !== undefined) {
      if (typeof qh.startLocalTime !== "string" || !HHMM_REGEX.test(qh.startLocalTime)) {
        throw new HttpError(400, "INVALID_QUIET_HOURS", "startLocalTime must be HH:MM (00:00–23:59).");
      }
      next.quietHours.startLocalTime = qh.startLocalTime;
    }
    if (qh.endLocalTime !== undefined) {
      if (typeof qh.endLocalTime !== "string" || !HHMM_REGEX.test(qh.endLocalTime)) {
        throw new HttpError(400, "INVALID_QUIET_HOURS", "endLocalTime must be HH:MM (00:00–23:59).");
      }
      next.quietHours.endLocalTime = qh.endLocalTime;
    }
    if (qh.timezone !== undefined) {
      if (typeof qh.timezone !== "string" || !isValidTimeZone(qh.timezone)) {
        throw new HttpError(400, "INVALID_TIMEZONE", "timezone must be a valid IANA timezone.");
      }
      next.quietHours.timezone = qh.timezone;
    }
  }

  await deps.store.saveNotificationPreference(next);
  deps.hub.emitToUser(user.id, SOCKET_EVENTS.notificationsUpdated, { settings: next });
  sendJson(res, 200, { settings: next });
}

export async function handleListNotificationHistory(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  sendJson(res, 200, {
    notifications: deps.store.listNotificationHistory(user.id, 50),
  });
}

export async function handleMarkAllNotificationsRead(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  await deps.store.markAllNotificationsRead(user.id, nowIso);
  sendJson(res, 200, { markedReadAt: nowIso });
}

export async function handleSendTestNotification(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const pref = resolveEffectiveNotificationPref(deps.store, user.id, deviceId, nowIso);
  const suppressedByPolicy = !pref.enabled || isInQuietHours(pref.quietHours, nowMs);

  const item: StoredNotificationHistory = {
    id: generateId(),
    userId: user.id,
    category: "message",
    title: "KIGLY",
    body: pref.showPreview ? "Test pop-up notification across your devices." : "New message",
    conversationId: "test",
    messageId: generateId(),
    suppressedByPolicy,
    readAt: null,
    createdAt: nowIso,
  };
  await deps.store.appendNotificationHistory(item);

  let webPushCount = 0;
  if (!suppressedByPolicy) {
    deps.hub.emitToUser(user.id, SOCKET_EVENTS.notificationAlert, {
      notification: item,
      soundEnabled: pref.soundEnabled,
      senderUserId: user.id,
      senderDeviceId: deviceId,
      isTest: true,
    });
    webPushCount = await sendWebPushToUser(deps.store, user.id, {
      title: item.title,
      body: item.body,
      tag: item.id,
      url: "/",
    });
  }

  sendJson(res, 200, {
    sent: !suppressedByPolicy,
    suppressedByPolicy,
    webPushCount,
    notification: item,
  });
}

export async function handleSendCustomNotification(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  const rawMsg = typeof body.message === "string" ? body.message.trim() : "";
  if (rawMsg.length < 1 || rawMsg.length > 160) {
    throw new HttpError(400, "INVALID_MESSAGE", "Notification message must be 1–160 characters.");
  }

  const targetUserId =
    typeof body.recipientUserId === "string" && body.recipientUserId.trim().length > 0
      ? body.recipientUserId.trim()
      : user.id;

  if (targetUserId !== user.id) {
    const recipient = deps.store.findUserById(targetUserId);
    if (!recipient) {
      throw new HttpError(404, "USER_NOT_FOUND", "Recipient account not found.");
    }
    const conn = deps.store.findContactBetween(user.id, targetUserId);
    if (!conn || conn.status !== "accepted") {
      throw new HttpError(
        403,
        "CONTACT_REQUIRED",
        "An accepted contact connection is required to notify this user.",
      );
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const pref = resolveEffectiveNotificationPref(deps.store, targetUserId, null, nowIso);
  const muted = targetUserId !== user.id && pref.mutedContactUserIds.includes(user.id);
  const quiet = isInQuietHours(pref.quietHours, nowMs);
  const suppressedByPolicy = !pref.enabled || !pref.messageAlertsEnabled || muted || quiet;

  const customTitle =
    typeof body.title === "string" && body.title.trim().length > 0
      ? body.title.trim().slice(0, 60)
      : targetUserId === user.id
        ? "KIGLY"
        : user.displayName;

  const item: StoredNotificationHistory = {
    id: generateId(),
    userId: targetUserId,
    category: "message",
    title: customTitle,
    body: pref.showPreview ? rawMsg : "New message",
    conversationId: targetUserId === user.id ? "device-alert" : `contact:${user.id}`,
    messageId: generateId(),
    suppressedByPolicy,
    readAt: null,
    createdAt: nowIso,
  };
  await deps.store.appendNotificationHistory(item);

  let webPushCount = 0;
  if (!suppressedByPolicy) {
    deps.hub.emitToUser(targetUserId, SOCKET_EVENTS.notificationAlert, {
      notification: item,
      soundEnabled: pref.soundEnabled,
      senderUserId: user.id,
      senderDeviceId: deviceId,
      isTest: targetUserId === user.id,
    });
    webPushCount = await sendWebPushToUser(deps.store, targetUserId, {
      title: item.title,
      body: item.body,
      tag: item.id,
      url: "/",
    });
  }

  sendJson(res, 200, {
    sent: !suppressedByPolicy,
    suppressedByPolicy,
    webPushCount,
    notification: item,
  });
}

export async function handleGetVapidPublicKey(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const vapid = await ensureVapidKeys(deps.store);
  const subscriptionCount = deps.store.listWebPushSubscriptions(user.id).length;
  sendJson(res, 200, { publicKey: vapid.publicKey, subscriptionCount });
}

export async function handleSubscribeWebPush(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  const keys =
    typeof body.keys === "object" && body.keys !== null
      ? (body.keys as Record<string, unknown>)
      : {};
  const p256dh = typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
  const auth = typeof keys.auth === "string" ? keys.auth.trim() : "";

  let parsedEndpoint: URL;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new HttpError(400, "INVALID_PUSH_SUBSCRIPTION", "Valid push endpoint URL is required.");
  }
  if (parsedEndpoint.protocol !== "https:" && parsedEndpoint.hostname !== "127.0.0.1") {
    throw new HttpError(400, "INVALID_PUSH_SUBSCRIPTION", "Push endpoint must use HTTPS.");
  }

  const p256dhBytes = Buffer.from(p256dh, "base64url");
  const authBytes = Buffer.from(auth, "base64url");
  if (p256dhBytes.length !== 65 || authBytes.length !== 16) {
    throw new HttpError(400, "INVALID_PUSH_SUBSCRIPTION", "Invalid Web Push encryption keys.");
  }

  const nowIso = new Date(nowMs).toISOString();
  await deps.store.saveWebPushSubscription({
    id: generateId(),
    userId: user.id,
    deviceId,
    endpoint,
    p256dh,
    auth,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  sendJson(res, 200, {
    subscribed: true,
    subscriptionCount: deps.store.listWebPushSubscriptions(user.id).length,
  });
}

export async function handleUnsubscribeWebPush(
  req: IncomingMessage,
  res: ServerResponse,
  deps: SettingsRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  if (endpoint) {
    await deps.store.removeWebPushSubscription(user.id, endpoint);
  }
  sendJson(res, 200, {
    subscribed: false,
    subscriptionCount: deps.store.listWebPushSubscriptions(user.id).length,
  });
}
