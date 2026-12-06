import {
  validateEmail,
  validatePassword,
  validateUsername,
} from "../../../../packages/shared/src/index.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiConfig } from "../config.ts";
import {
  generateId,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signAccessJwt,
  verifyPassword,
} from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import type { Logger } from "../lib/logger.ts";
import type { SlidingWindowRateLimiter } from "../lib/rate-limiter.ts";
import { toPublicUser, type KiglyStore, type StoredRefreshToken } from "../store/store.ts";

export interface AuthRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  limiter: SlidingWindowRateLimiter;
  logger: Logger;
  now?: () => number;
}

function enforceRateLimit(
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
      `Too many requests. Try again in ${verdict.retryAfterSeconds}s.`,
      true,
    );
  }
}

function validateDisplayName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpError(400, "INVALID_DISPLAY_NAME", "Display name must be a string.");
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 64) {
    throw new HttpError(
      400,
      "INVALID_DISPLAY_NAME",
      "Display name must be 1–64 characters.",
    );
  }
  return trimmed;
}

export async function handleRegister(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `register:${ip}`, 10, 60_000, nowMs);

  const body = await readJsonBody(req);
  const pwRes = validatePassword(body.password);
  if (!pwRes.ok) throw new HttpError(400, pwRes.code, pwRes.message);

  const hasUsername = typeof body.username === "string" && body.username.trim().length > 0;
  let username: string | undefined;
  let email = "";

  if (hasUsername) {
    const usernameRes = validateUsername(body.username);
    if (!usernameRes.ok) throw new HttpError(400, usernameRes.code, usernameRes.message);
    username = usernameRes.value;
    if (deps.store.findUserByUsername(username)) {
      throw new HttpError(409, "USERNAME_IN_USE", "That username is already taken.");
    }
    if (typeof body.email === "string" && body.email.trim().length > 0) {
      const emailRes = validateEmail(body.email);
      if (!emailRes.ok) throw new HttpError(400, emailRes.code, emailRes.message);
      if (deps.store.findUserByEmail(emailRes.value)) {
        throw new HttpError(409, "EMAIL_IN_USE", "An account with that email already exists.");
      }
      email = emailRes.value;
    }
  } else {
    const emailRes = validateEmail(body.email);
    if (!emailRes.ok) throw new HttpError(400, emailRes.code, emailRes.message);
    email = emailRes.value;
    if (deps.store.findUserByEmail(email)) {
      throw new HttpError(409, "EMAIL_IN_USE", "An account with that email already exists.");
    }
  }

  const displayName =
    hasUsername && (typeof body.displayName !== "string" || body.displayName.trim().length === 0)
      ? String(body.username).trim()
      : validateDisplayName(body.displayName);

  const nowIso = new Date(nowMs).toISOString();
  const userId = generateId();
  const passwordHash = await hashPassword(pwRes.value);
  const requireEmailVerification = !hasUsername;

  await deps.store.createUser({
    id: userId,
    ...(username ? { username } : {}),
    displayName,
    email,
    passwordHash,
    emailVerified: !requireEmailVerification,
    retentionPolicy: "90d",
    readReceiptsEnabled: true,
    accountStatus: "active",
    tokenVersion: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  let rawVerifyToken: string | undefined;
  if (requireEmailVerification) {
    rawVerifyToken = generateOpaqueToken(24);
    await deps.store.saveActionToken({
      id: generateId(),
      userId,
      kind: "verify_email",
      tokenHash: sha256Hex(rawVerifyToken),
      expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
      usedAt: null,
      createdAt: nowIso,
    });
  }

  await deps.store.appendAuditLog({
    id: generateId(),
    userId,
    actorDeviceId: null,
    action: "account.registered",
    ipHash: sha256Hex(ip),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  deps.logger.info("account registered", { userId });

  const responseBody: Record<string, unknown> = {
    user: toPublicUser(deps.store.findUserById(userId)!),
    verificationRequired: requireEmailVerification,
  };
  if (requireEmailVerification && deps.config.nodeEnv !== "production" && rawVerifyToken) {
    responseBody.devVerificationToken = rawVerifyToken;
  }
  sendJson(res, 201, responseBody);
}

export async function handleVerifyEmail(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `verify:${ip}`, 10, 60_000, nowMs);

  const body = await readJsonBody(req);
  if (typeof body.token !== "string" || body.token.trim().length < 10) {
    throw new HttpError(400, "INVALID_VERIFICATION_TOKEN", "Verification token is invalid.");
  }

  const record = deps.store.findActionTokenByHash(sha256Hex(body.token.trim()), "verify_email");
  if (!record || record.usedAt !== null || Date.parse(record.expiresAt) <= nowMs) {
    throw new HttpError(
      400,
      "INVALID_OR_EXPIRED_TOKEN",
      "Verification link is invalid or has expired.",
    );
  }

  const user = deps.store.findUserById(record.userId);
  if (!user) {
    throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  }

  const nowIso = new Date(nowMs).toISOString();
  await deps.store.markActionTokenUsed(record.id, nowIso);
  user.emailVerified = true;
  user.updatedAt = nowIso;
  await deps.store.updateUser(user);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: null,
    action: "account.verified",
    ipHash: sha256Hex(ip),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  sendJson(res, 200, { verified: true, user: toPublicUser(user) });
}

export async function handleLogin(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `login:ip:${ip}`, 10, 60_000, nowMs);

  const body = await readJsonBody(req);
  const rawIdentifier =
    typeof body.username === "string" && body.username.trim().length > 0
      ? body.username
      : typeof body.identifier === "string" && body.identifier.trim().length > 0
        ? body.identifier
        : body.email;

  const normalizedId = typeof rawIdentifier === "string" ? rawIdentifier.trim().toLowerCase() : "";
  if (!normalizedId || typeof body.password !== "string") {
    throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid username or password.");
  }

  enforceRateLimit(deps.limiter, res, `login:id:${normalizedId}`, 6, 60_000, nowMs);

  const user = deps.store.findUserByIdentifier(normalizedId);
  const passwordValid = user ? await verifyPassword(body.password, user.passwordHash) : false;

  const nowIso = new Date(nowMs).toISOString();
  if (!user || !passwordValid) {
    if (user) {
      await deps.store.appendAuditLog({
        id: generateId(),
        userId: user.id,
        actorDeviceId: null,
        action: "auth.login_failed",
        ipHash: sha256Hex(ip),
        userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
        metadata: {},
        createdAt: nowIso,
      });
    }
    throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid username or password.");
  }

  if (!user.emailVerified) {
    throw new HttpError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Please verify your email address before signing in.",
    );
  }

  const rawRefresh = generateOpaqueToken(32);
  const familyId = generateId();
  const refreshRecord: StoredRefreshToken = {
    id: generateId(),
    userId: user.id,
    deviceId: null,
    familyId,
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
    { sub: user.id, tv: user.tokenVersion, did: null },
    deps.config.jwtAccessSecret,
    deps.config.jwtAccessTtlSeconds,
    nowMs,
  );

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: null,
    action: "auth.login",
    ipHash: sha256Hex(ip),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  sendJson(res, 200, {
    accessToken,
    refreshToken: rawRefresh,
    expiresInSeconds: deps.config.jwtAccessTtlSeconds,
    user: toPublicUser(user),
  });
}

export async function handleRefresh(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `refresh:${ip}`, 30, 60_000, nowMs);

  const body = await readJsonBody(req);
  if (typeof body.refreshToken !== "string" || body.refreshToken.trim().length < 16) {
    throw new HttpError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid.");
  }

  const existing = deps.store.findRefreshTokenByHash(sha256Hex(body.refreshToken.trim()));
  if (!existing) {
    throw new HttpError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid.");
  }

  const nowIso = new Date(nowMs).toISOString();
  // Reuse detection: if an already-rotated/revoked refresh token is replayed, revoke the family.
  if (existing.revokedAt !== null) {
    await deps.store.revokeRefreshFamily(existing.familyId, nowIso);
    await deps.store.appendAuditLog({
      id: generateId(),
      userId: existing.userId,
      actorDeviceId: existing.deviceId,
      action: "auth.refresh_reuse_detected",
      ipHash: sha256Hex(ip),
      userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
      metadata: { familyId: existing.familyId },
      createdAt: nowIso,
    });
    throw new HttpError(
      401,
      "REFRESH_TOKEN_REUSED",
      "Session invalidated due to token reuse. Please sign in again.",
    );
  }

  if (Date.parse(existing.expiresAt) <= nowMs) {
    throw new HttpError(401, "REFRESH_TOKEN_EXPIRED", "Refresh token has expired.");
  }

  const user = deps.store.findUserById(existing.userId);
  if (!user) {
    throw new HttpError(401, "USER_NOT_FOUND", "Account no longer exists.");
  }

  if (existing.deviceId !== null) {
    const dev = deps.store.findDeviceById(existing.deviceId);
    if (!dev || dev.deviceStatus !== "active" || dev.revokedAt !== null) {
      await deps.store.revokeDeviceRefreshTokens(existing.deviceId, nowIso);
      throw new HttpError(401, "DEVICE_REVOKED", "This device has been revoked.");
    }
  }

  const nextRawRefresh = generateOpaqueToken(32);
  const replacement: StoredRefreshToken = {
    id: generateId(),
    userId: user.id,
    deviceId: existing.deviceId,
    familyId: existing.familyId,
    tokenHash: sha256Hex(nextRawRefresh),
    expiresAt: new Date(
      nowMs + deps.config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    ).toISOString(),
    revokedAt: null,
    replacedById: null,
    createdAt: nowIso,
  };
  await deps.store.rotateRefreshToken(existing.id, replacement, nowIso);

  const accessToken = signAccessJwt(
    { sub: user.id, tv: user.tokenVersion, did: existing.deviceId },
    deps.config.jwtAccessSecret,
    deps.config.jwtAccessTtlSeconds,
    nowMs,
  );

  sendJson(res, 200, {
    accessToken,
    refreshToken: nextRawRefresh,
    expiresInSeconds: deps.config.jwtAccessTtlSeconds,
    user: toPublicUser(user),
  });
}

export async function handleLogout(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const body = await readJsonBody(req);
  if (typeof body.refreshToken === "string" && body.refreshToken.trim().length > 0) {
    const existing = deps.store.findRefreshTokenByHash(sha256Hex(body.refreshToken.trim()));
    if (existing) {
      await deps.store.revokeRefreshFamily(existing.familyId, nowIso);
      await deps.store.appendAuditLog({
        id: generateId(),
        userId: existing.userId,
        actorDeviceId: existing.deviceId,
        action: "auth.logout",
        ipHash: sha256Hex(getClientIp(req)),
        userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
        metadata: {},
        createdAt: nowIso,
      });
    }
  }
  sendJson(res, 200, { loggedOut: true });
}

export async function handleForgotPassword(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `forgot:${ip}`, 5, 60_000, nowMs);

  const body = await readJsonBody(req);
  const emailRes = validateEmail(body.email);
  if (!emailRes.ok) {
    throw new HttpError(400, emailRes.code, emailRes.message);
  }

  const user = deps.store.findUserByEmail(emailRes.value);
  let devResetToken: string | undefined;
  if (user) {
    const nowIso = new Date(nowMs).toISOString();
    const rawReset = generateOpaqueToken(24);
    await deps.store.saveActionToken({
      id: generateId(),
      userId: user.id,
      kind: "reset_password",
      tokenHash: sha256Hex(rawReset),
      expiresAt: new Date(nowMs + 30 * 60 * 1000).toISOString(),
      usedAt: null,
      createdAt: nowIso,
    });
    if (deps.config.nodeEnv !== "production") {
      devResetToken = rawReset;
    }
  }

  // Always return identical status to avoid revealing whether an email exists.
  const out: Record<string, unknown> = {
    sent: true,
    message: "If an account exists for that email, a reset link has been issued.",
  };
  if (devResetToken !== undefined) {
    out.devResetToken = devResetToken;
  }
  sendJson(res, 200, out);
}

export async function handleResetPassword(
  req: IncomingMessage,
  res: ServerResponse,
  deps: AuthRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const ip = getClientIp(req);
  enforceRateLimit(deps.limiter, res, `reset:${ip}`, 10, 60_000, nowMs);

  const body = await readJsonBody(req);
  if (typeof body.token !== "string" || body.token.trim().length < 10) {
    throw new HttpError(400, "INVALID_RESET_TOKEN", "Password reset token is invalid.");
  }
  const pwRes = validatePassword(body.newPassword);
  if (!pwRes.ok) {
    throw new HttpError(400, pwRes.code, pwRes.message);
  }

  const record = deps.store.findActionTokenByHash(sha256Hex(body.token.trim()), "reset_password");
  if (!record || record.usedAt !== null || Date.parse(record.expiresAt) <= nowMs) {
    throw new HttpError(
      400,
      "INVALID_OR_EXPIRED_TOKEN",
      "Password reset token is invalid or expired.",
    );
  }

  const user = deps.store.findUserById(record.userId);
  if (!user) {
    throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  }

  const nowIso = new Date(nowMs).toISOString();
  await deps.store.markActionTokenUsed(record.id, nowIso);
  user.passwordHash = await hashPassword(pwRes.value);
  user.tokenVersion += 1;
  user.updatedAt = nowIso;
  await deps.store.updateUser(user);
  await deps.store.revokeAllUserRefreshTokens(user.id, nowIso);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: null,
    action: "account.password_reset",
    ipHash: sha256Hex(ip),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: {},
    createdAt: nowIso,
  });

  sendJson(res, 200, { reset: true });
}
