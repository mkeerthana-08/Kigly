import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

export interface ObjectStoragePort {
  putBytes(key: string, bytes: Uint8Array): Promise<void>;
  readBytes(key: string): Promise<Uint8Array | null>;
  statObject(key: string): Promise<{ size: number } | null>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Private object storage backed by local filesystem (for dev/single-node) or memory (for tests).
 * Strictly enforces root containment on every key to prevent path traversal.
 */
export class PrivateObjectStorage implements ObjectStoragePort {
  private readonly rootDir: string | null;
  private readonly memoryObjects = new Map<string, Uint8Array>();

  constructor(rootDir: string | null = null) {
    this.rootDir = rootDir ? resolve(rootDir) : null;
  }

  private resolveSafePath(key: string): string {
    if (!this.rootDir) {
      throw new Error("resolveSafePath called in memory mode");
    }
    const cleaned = key.replace(/^[/\\]+/, "");
    const target = resolve(this.rootDir, cleaned);
    if (!target.startsWith(this.rootDir + sep)) {
      throw new Error("PATH_TRAVERSAL_BLOCKED");
    }
    return target;
  }

  async putBytes(key: string, bytes: Uint8Array): Promise<void> {
    if (!this.rootDir) {
      this.memoryObjects.set(key, Buffer.from(bytes));
      return;
    }
    const target = this.resolveSafePath(key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }

  async readBytes(key: string): Promise<Uint8Array | null> {
    if (!this.rootDir) {
      return this.memoryObjects.get(key) ?? null;
    }
    const target = this.resolveSafePath(key);
    try {
      return await readFile(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async statObject(key: string): Promise<{ size: number } | null> {
    if (!this.rootDir) {
      const buf = this.memoryObjects.get(key);
      return buf ? { size: buf.byteLength } : null;
    }
    const target = this.resolveSafePath(key);
    try {
      const info = await stat(target);
      return { size: info.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.rootDir) {
      this.memoryObjects.delete(key);
      return;
    }
    const target = this.resolveSafePath(key);
    await rm(target, { force: true });
  }
}

export interface SignedBlobTokenClaims {
  aid: string; // attachmentId
  op: "upload" | "download";
  uid: string; // authorized userId
  exp: number; // unix epoch seconds
}

export function signBlobToken(
  claims: SignedBlobTokenClaims,
  secret: string,
): string {
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(`blob:${payload}`).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyBlobToken(
  token: string,
  expectedOp: SignedBlobTokenClaims["op"],
  secret: string,
  nowMs = Date.now(),
): SignedBlobTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = createHmac("sha256", secret).update(`blob:${payload}`).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as SignedBlobTokenClaims;
    const nowSec = Math.floor(nowMs / 1000);
    if (
      claims.op !== expectedOp ||
      typeof claims.aid !== "string" ||
      typeof claims.uid !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp <= nowSec
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
