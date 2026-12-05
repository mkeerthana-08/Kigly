import type { IncomingMessage, ServerResponse } from "node:http";
import {
  SOCKET_EVENTS,
  validateDeviceName,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import { generateId, sha256Hex } from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import { toPublicDevice, type KiglyStore } from "../store/store.ts";

export interface DeviceRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  hub: RealtimeHub;
  now?: () => number;
}

export async function handleListDevices(
  req: IncomingMessage,
  res: ServerResponse,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const devices = deps.store
    .listUserDevices(user.id)
    .map((d) => toPublicDevice(d, d.deviceStatus === "active" && deps.hub.isDeviceOnline(d.id)));
  sendJson(res, 200, { devices });
}

export async function handleRenameDevice(
  req: IncomingMessage,
  res: ServerResponse,
  deviceIdParam: string,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const target = deps.store.findDeviceById(deviceIdParam);
  if (!target || target.userId !== user.id) {
    throw new HttpError(404, "DEVICE_NOT_FOUND", "Device not found.");
  }

  const body = await readJsonBody(req);
  const nameRes = validateDeviceName(body.deviceName);
  if (!nameRes.ok) throw new HttpError(400, nameRes.code, nameRes.message);

  target.deviceName = nameRes.value;
  await deps.store.updateDevice(target);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "device.renamed",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { targetDeviceId: target.id },
    createdAt: new Date(nowMs).toISOString(),
  });

  sendJson(res, 200, {
    device: toPublicDevice(target, deps.hub.isDeviceOnline(target.id)),
  });
}

export async function handleRevokeDevice(
  req: IncomingMessage,
  res: ServerResponse,
  deviceIdParam: string,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const target = deps.store.findDeviceById(deviceIdParam);
  if (!target || target.userId !== user.id) {
    throw new HttpError(404, "DEVICE_NOT_FOUND", "Device not found.");
  }

  const nowIso = new Date(nowMs).toISOString();
  if (target.deviceStatus !== "revoked") {
    target.deviceStatus = "revoked";
    target.revokedAt = nowIso;
    target.pushToken = null;
    await deps.store.updateDevice(target);
  }

  await deps.store.revokeDeviceRefreshTokens(target.id, nowIso);
  deps.hub.disconnectDevice(target.id, 4001, "DEVICE_REVOKED");
  deps.hub.emitToUser(user.id, SOCKET_EVENTS.deviceRevoked, {
    deviceId: target.id,
    revokedAt: nowIso,
  });

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "device.revoked",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { targetDeviceId: target.id },
    createdAt: nowIso,
  });

  sendJson(res, 200, {
    revoked: true,
    device: toPublicDevice(target, false),
  });
}

export async function handleDeviceHeartbeat(
  req: IncomingMessage,
  res: ServerResponse,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { device } = requireAuth(req, deps.config, deps.store, nowMs);
  if (!device) {
    throw new HttpError(400, "NO_DEVICE_CONTEXT", "Heartbeat requires a paired device session.");
  }
  const nowIso = new Date(nowMs).toISOString();
  device.lastSeenAt = nowIso;
  await deps.store.updateDevice(device);
  sendJson(res, 200, {
    deviceId: device.id,
    lastSeenAt: nowIso,
    isOnline: deps.hub.isDeviceOnline(device.id),
  });
}

export async function handleRegisterPushToken(
  req: IncomingMessage,
  res: ServerResponse,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { device } = requireAuth(req, deps.config, deps.store, nowMs);
  if (!device) {
    throw new HttpError(400, "NO_DEVICE_CONTEXT", "Push registration requires a paired device.");
  }
  const body = await readJsonBody(req);
  if (typeof body.pushToken !== "string" || body.pushToken.trim().length < 16 || body.pushToken.length > 512) {
    throw new HttpError(400, "INVALID_PUSH_TOKEN", "Valid pushToken (16–512 chars) is required.");
  }
  device.pushToken = body.pushToken.trim();
  await deps.store.updateDevice(device);
  sendJson(res, 200, { registered: true, deviceId: device.id });
}

export async function handleClearPushToken(
  req: IncomingMessage,
  res: ServerResponse,
  deps: DeviceRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { device } = requireAuth(req, deps.config, deps.store, nowMs);
  if (!device) {
    throw new HttpError(400, "NO_DEVICE_CONTEXT", "Requires a paired device.");
  }
  device.pushToken = null;
  await deps.store.updateDevice(device);
  sendJson(res, 200, { cleared: true, deviceId: device.id });
}
