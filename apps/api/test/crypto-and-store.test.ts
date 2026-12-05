import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import {
  hashPassword,
  signAccessJwt,
  verifyAccessJwt,
  verifyPassword,
} from "../src/lib/crypto.ts";
import { SlidingWindowRateLimiter } from "../src/lib/rate-limiter.ts";
import { KiglyStore } from "../src/store/store.ts";

test("loadConfig rejects weak or placeholder secrets in production", () => {
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "short",
      }),
    /at least 32 characters/,
  );
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: "kigly-dev-access-secret-change-in-production-32bytes",
      }),
    /placeholder/,
  );
});

test("scrypt password hashing verifies valid passwords and rejects wrong ones", async () => {
  const hash = await hashPassword("MySuperSafePass!2026");
  assert.ok(hash.startsWith("scrypt$"));
  assert.equal(await verifyPassword("MySuperSafePass!2026", hash), true);
  assert.equal(await verifyPassword("WrongPassword!2026", hash), false);
});

test("JWT sign/verify rejects tampered signatures and expired tokens", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const now = 1_700_000_000_000;
  const token = signAccessJwt({ sub: "u1", tv: 1, did: null }, secret, 60, now);

  assert.ok(verifyAccessJwt(token, secret, now + 10_000));
  assert.equal(verifyAccessJwt(token, secret, now + 61_000), null);

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifyAccessJwt(tampered, secret, now + 10_000), null);
});

test("SlidingWindowRateLimiter blocks over-limit requests and resets after window", () => {
  const limiter = new SlidingWindowRateLimiter();
  const base = 100_000;
  assert.equal(limiter.check("login:1.2.3.4", 2, 10_000, base).allowed, true);
  assert.equal(limiter.check("login:1.2.3.4", 2, 10_000, base + 100).allowed, true);

  const blocked = limiter.check("login:1.2.3.4", 2, 10_000, base + 200);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  assert.equal(limiter.check("login:1.2.3.4", 2, 10_000, base + 10_001).allowed, true);
});

test("KiglyStore persists users atomically across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kigly-store-"));
  const filePath = join(dir, "db.json");
  try {
    const store1 = new KiglyStore(filePath);
    await store1.init();
    await store1.createUser({
      id: "u-1",
      displayName: "Alex",
      email: "alex@example.com",
      passwordHash: "hash",
      emailVerified: true,
      retentionPolicy: "90d",
      readReceiptsEnabled: true,
      accountStatus: "active",
      tokenVersion: 1,
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });

    const store2 = new KiglyStore(filePath);
    await store2.init();
    const reloaded = store2.findUserByEmail("alex@example.com");
    assert.ok(reloaded);
    assert.equal(reloaded.displayName, "Alex");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
