import type { IncomingMessage } from "node:http";
import type { ApiConfig } from "../config.ts";
import { verifyAccessJwt } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";
import type { KiglyStore, StoredDevice, StoredUser } from "../store/store.ts";

export interface AuthenticatedContext {
  user: StoredUser;
  deviceId: string | null;
  device: StoredDevice | null;
}

/**
 * Verifies a Bearer JWT string and checks live user, tokenVersion, and device revocation state.
 * Fails closed immediately if a device has been revoked (zero stale-JWT window for paired devices).
 */
export function verifyTokenContext(
  token: string,
  config: ApiConfig,
  store: KiglyStore,
  nowMs = Date.now(),
): AuthenticatedContext {
  const claims = verifyAccessJwt(token, config.jwtAccessSecret, nowMs);
  if (!claims) {
    throw new HttpError(401, "INVALID_TOKEN", "Access token is invalid or expired.");
  }
  const user = store.findUserById(claims.sub);
  if (!user || user.tokenVersion !== claims.tv) {
    throw new HttpError(401, "SESSION_REVOKED", "Session is no longer valid.");
  }

  let device: StoredDevice | null = null;
  if (claims.did !== null) {
    device = store.findDeviceById(claims.did);
    if (
      !device ||
      device.userId !== user.id ||
      device.deviceStatus !== "active" ||
      device.revokedAt !== null
    ) {
      throw new HttpError(401, "DEVICE_REVOKED", "This device has been revoked.");
    }
  }

  return { user, deviceId: claims.did, device };
}

export function requireAuth(
  req: IncomingMessage,
  config: ApiConfig,
  store: KiglyStore,
  nowMs = Date.now(),
): AuthenticatedContext {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw new HttpError(401, "UNAUTHORIZED", "Authentication required.");
  }
  const token = header.slice("Bearer ".length).trim();
  return verifyTokenContext(token, config, store, nowMs);
}
