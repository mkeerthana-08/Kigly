import { randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  LIMITS,
  SOCKET_EVENTS,
  canTransitionPairingState,
  validateDeviceName,
  validatePairingCode,
  validatePlatform,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import {
  generateId,
  generateOpaqueToken,
  sha256Hex,
  signAccessJwt,
} from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import type { Logger } from "../lib/logger.ts";
import type { SlidingWindowRateLimiter } from "../lib/rate-limiter.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import {
  toPublicDevice,
  toPublicPairingSummary,
  toPublicUser,
  type KiglyStore,
  type StoredDevice,
  type StoredPairingSession,
  type StoredRefreshToken,
} from "../store/store.ts";

export interface PairingRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  limiter: SlidingWindowRateLimiter;
  logger: Logger;
  hub: RealtimeHub;
  now?: () => number;
}

function enforceLimit(
  limiter: SlidingWindowRateLimiter,
  res: ServerResponse,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): void {
  const verdict = limiter.check(key, limit, windowMs, nowMs);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    throw new HttpError(
      429,
      "RATE_LIMITED",
      `Too many pairing attempts. Try again in ${verdict.retryAfterSeconds}s.`,
      true,
    );
  }
}

function expireIfNeeded(session: StoredPairingSession, nowMs: number): boolean {
  if (
    Date.parse(session.expiresAt) <= nowMs &&
    session.status !== "used" &&
    session.status !== "rejected" &&
    session.status !== "expired"
  ) {
    session.status = "expired";
    return true;
  }
  return false;
}

export async function handleCreatePairing(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  enforceLimit(deps.limiter, res, `pairing:create:${user.id}`, 10, 60_000, nowMs);

  const code = String(randomInt(0, 1_000_000)).padStart(LIMITS.pairingCodeDigits, "0");
  const expiresAt = new Date(nowMs + LIMITS.pairingCodeTtlSeconds * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  const session: StoredPairingSession = {
    id: generateId(),
    createdByUserId: user.id,
    pairingCodeHash: sha256Hex(code),
    claimSecretHash: null,
    expiresAt,
    requestingDeviceName: null,
    requestingPlatform: null,
    requestingDeviceType: null,
    approvedAt: null,
    usedAt: null,
    issuedDeviceId: null,
    status: "pending_redeem",
    createdAt: nowIso,
  };
  await deps.store.createPairingSession(session);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "pairing.created",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { pairingSessionId: session.id },
    createdAt: nowIso,
  });

  sendJson(res, 201, {
    pairingSessionId: session.id,
    pairingCode: code,
    expiresAt,
    ttlSeconds: LIMITS.pairingCodeTtlSeconds,
  });
}

export async function handleListPendingPairings(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const sessions = deps.store.listPendingPairingsForUser(user.id);
  const active: StoredPairingSession[] = [];
  for (const s of sessions) {
    if (expireIfNeeded(s, nowMs)) {
      await deps.store.updatePairingSession(s);
    } else {
      active.push(s);
    }
  }
  sendJson(res, 200, {
    pending: active.map(toPublicPairingSummary),
  });
}

export async function handleRedeemPairing(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceLimit(deps.limiter, res, `pairing:redeem:${ip}`, 5, 60_000, nowMs);
  enforceLimit(deps.limiter, res, "pairing:redeem:global", 30, 60_000, nowMs);

  const body = await readJsonBody(req);
  const codeRes = validatePairingCode(body.code);
  if (!codeRes.ok) throw new HttpError(400, codeRes.code, codeRes.message);

  const nameRes = validateDeviceName(body.deviceName);
  if (!nameRes.ok) throw new HttpError(400, nameRes.code, nameRes.message);

  const platRes = validatePlatform(body.platform);
  if (!platRes.ok) throw new HttpError(400, platRes.code, platRes.message);

  const deviceType =
    typeof body.deviceType === "string" && body.deviceType.trim().length > 0
      ? body.deviceType.trim().slice(0, 48)
      : platRes.value;

  const session = deps.store.findPairingSessionByCodeHash(sha256Hex(codeRes.value));
  if (!session) {
    throw new HttpError(400, "INVALID_PAIRING_CODE", "Pairing code is invalid or expired.");
  }

  if (expireIfNeeded(session, nowMs)) {
    await deps.store.updatePairingSession(session);
    throw new HttpError(410, "PAIRING_CODE_EXPIRED", "Pairing code has expired.");
  }

  if (!canTransitionPairingState(session.status, "pending_approval")) {
    throw new HttpError(409, "PAIRING_CODE_ALREADY_USED", "Pairing code has already been used.");
  }

  const claimSecret = generateOpaqueToken(32);
  session.status = "pending_approval";
  session.requestingDeviceName = nameRes.value;
  session.requestingPlatform = platRes.value;
  session.requestingDeviceType = deviceType;
  session.claimSecretHash = sha256Hex(claimSecret);
  await deps.store.updatePairingSession(session);

  deps.hub.emitToUser(session.createdByUserId, SOCKET_EVENTS.pairingRequested, {
    pairingSession: toPublicPairingSummary(session),
  });

  sendJson(res, 200, {
    pairingSessionId: session.id,
    claimSecret,
    status: session.status,
    expiresAt: session.expiresAt,
  });
}

export async function handleApprovePairing(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);
  if (typeof body.pairingSessionId !== "string") {
    throw new HttpError(400, "INVALID_PAIRING_SESSION", "pairingSessionId is required.");
  }

  const session = deps.store.findPairingSessionById(body.pairingSessionId);
  if (!session || session.createdByUserId !== user.id) {
    throw new HttpError(404, "PAIRING_NOT_FOUND", "Pairing request not found.");
  }

  if (expireIfNeeded(session, nowMs)) {
    await deps.store.updatePairingSession(session);
    throw new HttpError(410, "PAIRING_CODE_EXPIRED", "Pairing request has expired.");
  }

  if (!canTransitionPairingState(session.status, "approved")) {
    throw new HttpError(
      409,
      "INVALID_PAIRING_STATE",
      `Cannot approve pairing in state "${session.status}".`,
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const newDevice: StoredDevice = {
    id: generateId(),
    userId: user.id,
    deviceName: session.requestingDeviceName ?? "New Device",
    platform: session.requestingPlatform ?? "web",
    deviceType: session.requestingDeviceType ?? "client",
    deviceStatus: "active",
    lastSeenAt: nowIso,
    createdAt: nowIso,
    revokedAt: null,
  };
  await deps.store.createDevice(newDevice);

  session.status = "approved";
  session.approvedAt = nowIso;
  session.issuedDeviceId = newDevice.id;
  await deps.store.updatePairingSession(session);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "pairing.approved",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { pairingSessionId: session.id, approvedDeviceId: newDevice.id },
    createdAt: nowIso,
  });

  deps.hub.emitToUser(user.id, SOCKET_EVENTS.pairingApproved, {
    pairingSessionId: session.id,
    device: toPublicDevice(newDevice, false),
  });

  sendJson(res, 200, {
    approved: true,
    device: toPublicDevice(newDevice, false),
  });
}

export async function handleRejectPairing(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const body = await readJsonBody(req);
  if (typeof body.pairingSessionId !== "string") {
    throw new HttpError(400, "INVALID_PAIRING_SESSION", "pairingSessionId is required.");
  }

  const session = deps.store.findPairingSessionById(body.pairingSessionId);
  if (!session || session.createdByUserId !== user.id) {
    throw new HttpError(404, "PAIRING_NOT_FOUND", "Pairing request not found.");
  }

  if (!canTransitionPairingState(session.status, "rejected")) {
    throw new HttpError(
      409,
      "INVALID_PAIRING_STATE",
      `Cannot reject pairing in state "${session.status}".`,
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  session.status = "rejected";
  await deps.store.updatePairingSession(session);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "pairing.rejected",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { pairingSessionId: session.id },
    createdAt: nowIso,
  });

  sendJson(res, 200, { rejected: true });
}

export async function handleClaimPairing(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PairingRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceLimit(deps.limiter, res, `pairing:claim:${ip}`, 30, 60_000, nowMs);

  const body = await readJsonBody(req);
  if (typeof body.pairingSessionId !== "string" || typeof body.claimSecret !== "string") {
    throw new HttpError(400, "INVALID_CLAIM_INPUT", "pairingSessionId and claimSecret are required.");
  }

  const session = deps.store.findPairingSessionById(body.pairingSessionId);
  if (!session || !session.claimSecretHash) {
    throw new HttpError(404, "PAIRING_NOT_FOUND", "Pairing session not found.");
  }

  const actualHash = Buffer.from(sha256Hex(body.claimSecret), "utf8");
  const expectedHash = Buffer.from(session.claimSecretHash, "utf8");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new HttpError(403, "INVALID_CLAIM_SECRET", "Invalid pairing claim secret.");
  }

  if (expireIfNeeded(session, nowMs)) {
    await deps.store.updatePairingSession(session);
    throw new HttpError(410, "PAIRING_CODE_EXPIRED", "Pairing session has expired.");
  }

  if (session.status === "pending_approval") {
    sendJson(res, 202, { status: "pending_approval" });
    return;
  }

  if (session.status === "rejected") {
    throw new HttpError(403, "PAIRING_REJECTED", "Pairing request was rejected by the owner.");
  }

  if (!canTransitionPairingState(session.status, "used") || !session.issuedDeviceId) {
    throw new HttpError(409, "PAIRING_ALREADY_CLAIMED", "Pairing credentials already claimed.");
  }

  const user = deps.store.findUserById(session.createdByUserId);
  const device = deps.store.findDeviceById(session.issuedDeviceId);
  if (!user || !device || device.deviceStatus !== "active") {
    throw new HttpError(403, "DEVICE_UNAVAILABLE", "Paired device is no longer active.");
  }

  const nowIso = new Date(nowMs).toISOString();
  session.status = "used";
  session.usedAt = nowIso;
  await deps.store.updatePairingSession(session);

  const rawRefresh = generateOpaqueToken(32);
  const refreshRecord: StoredRefreshToken = {
    id: generateId(),
    userId: user.id,
    deviceId: device.id,
    familyId: generateId(),
    tokenHash: sha256Hex(rawRefresh),
    expiresAt: new Date(
      nowMs + deps.config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    ).toISOString(),
    revokedAt: null,
    replacedById: null,
    createdAt: nowIso,
  };
  await deps.store.saveRefreshToken(refreshRecord);

  const accessToken = signAccessJwt(
    { sub: user.id, tv: user.tokenVersion, did: device.id },
    deps.config.jwtAccessSecret,
    deps.config.jwtAccessTtlSeconds,
    nowMs,
  );

  sendJson(res, 200, {
    status: "used",
    accessToken,
    refreshToken: rawRefresh,
    expiresInSeconds: deps.config.jwtAccessTtlSeconds,
    user: toPublicUser(user),
    device: toPublicDevice(device, deps.hub.isDeviceOnline(device.id)),
  });
}
