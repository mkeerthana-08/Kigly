import {
  createHmac,
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize("NFC"),
      salt,
      KEY_LEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

/**
 * Hashes a user password with memory-hard scrypt (unique 16-byte random salt).
 * Format: scrypt$N$r$p$saltB64$hashB64
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }
  const saltB64 = parts[4];
  const expectedB64 = parts[5];
  if (!saltB64 || !expectedB64) {
    return false;
  }
  const salt = Buffer.from(saltB64, "base64url");
  const expected = Buffer.from(expectedB64, "base64url");
  const actual = await scryptAsync(password, salt);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function generateId(): string {
  return randomUUID();
}

export interface AccessJwtClaims {
  sub: string;
  tv: number; // tokenVersion — invalidated on password change / logout-all
  did: string | null; // optional deviceId
  iat: number;
  exp: number;
  jti: string;
}

function base64UrlJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

/**
 * Signs a compact HS256 JWT access token with short expiry.
 */
export function signAccessJwt(
  claims: Omit<AccessJwtClaims, "iat" | "exp" | "jti">,
  secret: string,
  ttlSeconds: number,
  nowMs = Date.now(),
): string {
  const iat = Math.floor(nowMs / 1000);
  const payload: AccessJwtClaims = {
    ...claims,
    iat,
    exp: iat + ttlSeconds,
    jti: randomUUID(),
  };
  const headerPart = base64UrlJson({ alg: "HS256", typ: "JWT" });
  const payloadPart = base64UrlJson(payload);
  const signingInput = `${headerPart}.${payloadPart}`;
  const sig = createHmac("sha256", secret).update(signingInput).digest("base64url");
  return `${signingInput}.${sig}`;
}

export function verifyAccessJwt(
  token: string,
  secret: string,
  nowMs = Date.now(),
): AccessJwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) {
    return null;
  }
  const signingInput = `${headerPart}.${payloadPart}`;
  const expectedSig = createHmac("sha256", secret).update(signingInput).digest("base64url");
  const actualBuf = Buffer.from(sigPart, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }
  try {
    const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== "HS256" || header.typ !== "JWT") {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString("utf8"),
    ) as AccessJwtClaims;
    const nowSec = Math.floor(nowMs / 1000);
    if (
      typeof payload.sub !== "string" ||
      typeof payload.tv !== "number" ||
      typeof payload.exp !== "number" ||
      payload.exp <= nowSec
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
