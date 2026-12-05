import { RETENTION_POLICIES, validatePassword, type RetentionPolicy } from "../../../../packages/shared/src/index.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiConfig } from "../config.ts";
import {
  generateId,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import type { ObjectStoragePort } from "../storage/object-storage.ts";
import type { KiglyStore } from "../store/store.ts";
import { toPublicDevice, toPublicUser } from "../store/store.ts";

export interface AccountRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  objectStorage?: ObjectStoragePort;
  hub?: RealtimeHub;
  now?: () => number;
}

export async function handleGetMe(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const { user } = requireAuth(req, deps.config, deps.store, (deps.now ?? Date.now)());
  sendJson(res, 200, { user: toPublicUser(user) });
}

export async function handleChangePassword(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);
  if (typeof body.currentPassword !== "string") {
    throw new HttpError(400, "CURRENT_PASSWORD_REQUIRED", "Current password is required.");
  }
  const validCurrent = await verifyPassword(body.currentPassword, user.passwordHash);
  if (!validCurrent) {
    throw new HttpError(401, "INVALID_PASSWORD", "Current password is incorrect.");
  }
  const newPw = validatePassword(body.newPassword);
  if (!newPw.ok) {
    throw new HttpError(400, newPw.code, newPw.message);
  }

  const nowIso = new Date(nowMs).toISOString();
  user.passwordHash = await hashPassword(newPw.value);
  user.tokenVersion += 1;
  user.updatedAt = nowIso;
  await deps.store.updateUser(user);
  await deps.store.revokeAllUserRefreshTokens(user.id, nowIso);
  deps.hub?.disconnectUser(user.id, 4002, "LOGOUT_ALL");

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "account.password_changed",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  sendJson(res, 200, { updated: true, reauthRequired: true });
}

export async function handleLogoutAll(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  user.tokenVersion += 1;
  user.updatedAt = nowIso;
  await deps.store.updateUser(user);
  await deps.store.revokeAllUserRefreshTokens(user.id, nowIso);
  deps.hub?.disconnectUser(user.id, 4002, "LOGOUT_ALL");

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "account.logout_all",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  sendJson(res, 200, { loggedOutAll: true });
}

export async function handleGetActivity(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const { user } = requireAuth(req, deps.config, deps.store, (deps.now ?? Date.now)());
  const events = deps.store.listUserAuditLogs(user.id, 50).map((e) => ({
    id: e.id,
    action: e.action,
    actorDeviceId: e.actorDeviceId,
    userAgent: e.userAgent,
    createdAt: e.createdAt,
  }));
  sendJson(res, 200, { activity: events });
}

export async function handleUpdatePreferences(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);

  if (body.retentionPolicy !== undefined) {
    if (
      typeof body.retentionPolicy !== "string" ||
      !RETENTION_POLICIES.includes(body.retentionPolicy as RetentionPolicy)
    ) {
      throw new HttpError(
        400,
        "INVALID_RETENTION_POLICY",
        `retentionPolicy must be one of: ${RETENTION_POLICIES.join(", ")}.`,
      );
    }
    user.retentionPolicy = body.retentionPolicy as RetentionPolicy;
  }

  if (body.readReceiptsEnabled !== undefined) {
    if (typeof body.readReceiptsEnabled !== "boolean") {
      throw new HttpError(400, "INVALID_INPUT", "readReceiptsEnabled must be boolean.");
    }
    user.readReceiptsEnabled = body.readReceiptsEnabled;
  }

  const nowIso = new Date(nowMs).toISOString();
  user.updatedAt = nowIso;
  await deps.store.updateUser(user);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "account.preferences_updated",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {
      retentionPolicy: user.retentionPolicy,
      readReceiptsEnabled: user.readReceiptsEnabled,
    },
    createdAt: nowIso,
  });

  sendJson(res, 200, { user: toPublicUser(user) });
}

export async function handleExportAccountData(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const exportBundle = {
    exportedAt: new Date(nowMs).toISOString(),
    user: toPublicUser(user),
    devices: deps.store
      .listUserDevices(user.id)
      .map((d) => toPublicDevice(d, deps.hub?.isDeviceOnline(d.id) ?? false)),
    contacts: deps.store.listUserContacts(user.id),
    conversations: deps.store.listUserConversations(user.id),
    messages: deps.store.listUserMessages(user.id),
    notificationHistory: deps.store.listNotificationHistory(user.id, 200),
    activity: deps.store.listUserAuditLogs(user.id, 100).map((e) => ({
      id: e.id,
      action: e.action,
      actorDeviceId: e.actorDeviceId,
      createdAt: e.createdAt,
    })),
  };
  sendJson(res, 200, { export: exportBundle });
}

export async function handleDeleteAccount(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AccountRouteDeps,
): Promise<void> {
  const { user } = requireAuth(req, deps.config, deps.store, (deps.now ?? Date.now)());
  const body = await readJsonBody(req);
  if (typeof body.password !== "string") {
    throw new HttpError(400, "PASSWORD_REQUIRED", "Password confirmation is required.");
  }
  const ok = await verifyPassword(body.password, user.passwordHash);
  if (!ok) {
    throw new HttpError(401, "INVALID_PASSWORD", "Password confirmation is incorrect.");
  }
  if (deps.objectStorage) {
    for (const att of deps.store.listUserAttachments(user.id)) {
      await deps.objectStorage.deleteObject(att.storageObjectKey);
    }
  }
  deps.hub?.disconnectUser(user.id, 4002, "ACCOUNT_DELETED");
  await deps.store.deleteUserAndData(user.id);
  sendJson(res, 200, { deleted: true });
}
