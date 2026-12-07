import {
  createCipheriv,
  createECDH,
  createSign,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { Logger } from "./logger.ts";
import type { KiglyStore, StoredVapidKeys, StoredWebPushSubscription } from "../store/store.ts";

export interface WebPushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export function generateVapidKeys(): StoredVapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return {
    publicKey: rawPub.toString("base64url"),
    privateKeyPem,
  };
}

export function createVapidAuthHeader(
  endpoint: string,
  vapid: StoredVapidKeys,
  subject = "mailto:notifications@kigly.app",
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const audience = new URL(endpoint).origin;
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8").toString(
    "base64url",
  );
  const claims = Buffer.from(
    JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: subject }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${header}.${claims}`;

  const signer = createSign("SHA256");
  signer.update(signingInput, "utf8");
  signer.end();
  const sig = signer
    .sign({ key: vapid.privateKeyPem, dsaEncoding: "ieee-p1363" })
    .toString("base64url");

  return `vapid t=${signingInput}.${sig}, k=${vapid.publicKey}`;
}

/**
 * Encrypts a notification payload according to RFC 8291 (aes128gcm).
 */
export function encryptWebPushPayload(
  p256dhBase64Url: string,
  authBase64Url: string,
  payload: WebPushPayload,
): Buffer {
  const userPublicKey = Buffer.from(p256dhBase64Url, "base64url");
  const userAuth = Buffer.from(authBase64Url, "base64url");
  if (userPublicKey.length !== 65 || userAuth.length !== 16) {
    throw new Error("Invalid Web Push subscription key material.");
  }

  const localEcdh = createECDH("prime256v1");
  localEcdh.generateKeys();
  const serverPublicKey = localEcdh.getPublicKey();
  const sharedSecret = localEcdh.computeSecret(userPublicKey);
  const salt = randomBytes(16);

  const authInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    userPublicKey,
    serverPublicKey,
  ]);
  const ikm = Buffer.from(hkdfSync("sha256", sharedSecret, userAuth, authInfo, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12),
  );

  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);
  const idLenBuf = Buffer.from([serverPublicKey.length]);
  return Buffer.concat([salt, rsBuf, idLenBuf, serverPublicKey, ciphertext]);
}

export async function ensureVapidKeys(store: KiglyStore): Promise<StoredVapidKeys> {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY_PEM?.trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKeyPem: envPriv };
  }
  const existing = store.getVapidKeys();
  if (existing) return existing;
  const created = generateVapidKeys();
  await store.saveVapidKeys(created);
  return created;
}

export async function dispatchWebPushToSubscription(
  sub: StoredWebPushSubscription,
  vapid: StoredVapidKeys,
  payload: WebPushPayload,
): Promise<"sent" | "expired" | "failed"> {
  try {
    const body = encryptWebPushPayload(sub.p256dh, sub.auth, payload);
    const authHeader = createVapidAuthHeader(sub.endpoint, vapid);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "high",
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404 || res.status === 410) {
      return "expired";
    }
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

export interface WebPushTargetFilter {
  excludeEndpoint?: string | undefined;
  targetDeviceId?: string | undefined;
  targetSubscriptionId?: string | undefined;
}

export async function sendWebPushToUser(
  store: KiglyStore,
  userId: string,
  payload: WebPushPayload,
  logger?: Logger,
  filter?: WebPushTargetFilter,
): Promise<number> {
  let subs = store.listWebPushSubscriptions(userId);
  if (filter?.excludeEndpoint) {
    subs = subs.filter((s) => s.endpoint !== filter.excludeEndpoint);
  }
  if (filter?.targetSubscriptionId) {
    subs = subs.filter((s) => s.id === filter.targetSubscriptionId);
  } else if (filter?.targetDeviceId) {
    subs = subs.filter((s) => s.deviceId === filter.targetDeviceId);
  }
  if (subs.length === 0) return 0;

  const vapid = await ensureVapidKeys(store);
  let sentCount = 0;

  await Promise.all(
    subs.map(async (sub) => {
      const outcome = await dispatchWebPushToSubscription(sub, vapid, payload);
      if (outcome === "sent") {
        sentCount += 1;
      } else if (outcome === "expired") {
        await store.removeWebPushSubscription(userId, sub.endpoint);
      } else {
        logger?.warn("web push delivery failed", { userId, endpointOrigin: new URL(sub.endpoint).origin });
      }
    }),
  );

  return sentCount;
}
