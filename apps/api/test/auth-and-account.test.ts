import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/lib/logger.ts";
import { KiglyStore } from "../src/store/store.ts";

async function startTestServer() {
  const config = loadConfig({ NODE_ENV: "test", API_PORT: "4000" });
  const store = new KiglyStore(null);
  await store.init();
  const logger = createLogger("error", true);
  let fakeNow = 1_765_000_000_000;
  const server = createApp({ config, store, logger, now: () => fakeNow });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    advanceTime: (ms: number) => {
      fakeNow += ms;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function apiPost(baseUrl: string, path: string, body: unknown, token?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: (await res.json()) as Record<string, any> };
}

async function apiGet(baseUrl: string, path: string, token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

test("full account lifecycle: register, verify, login, activity, refresh rotation, logout", async () => {
  const srv = await startTestServer();
  try {
    const live = await apiGet(srv.baseUrl, "/health/live");
    assert.equal(live.status, 200);
    assert.equal(live.json.status, "live");

    const reg = await apiPost(srv.baseUrl, "/api/auth/register", {
      displayName: "Maya",
      email: "maya@example.com",
      password: "warm-lavender-password",
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.verificationRequired, true);
    assert.ok(typeof reg.json.devVerificationToken === "string");

    // Cannot login before verifying email
    const unverifiedLogin = await apiPost(srv.baseUrl, "/api/auth/login", {
      email: "maya@example.com",
      password: "warm-lavender-password",
    });
    assert.equal(unverifiedLogin.status, 403);
    assert.equal(unverifiedLogin.json.error.code, "EMAIL_NOT_VERIFIED");

    // Duplicate registration fails
    const dup = await apiPost(srv.baseUrl, "/api/auth/register", {
      displayName: "Maya 2",
      email: "maya@example.com",
      password: "warm-lavender-password",
    });
    assert.equal(dup.status, 409);

    // Verify email (single-use)
    const verify = await apiPost(srv.baseUrl, "/api/auth/verify-email", {
      token: reg.json.devVerificationToken,
    });
    assert.equal(verify.status, 200);
    assert.equal(verify.json.verified, true);

    const reuseVerify = await apiPost(srv.baseUrl, "/api/auth/verify-email", {
      token: reg.json.devVerificationToken,
    });
    assert.equal(reuseVerify.status, 400);

    // Login succeeds
    const login = await apiPost(srv.baseUrl, "/api/auth/login", {
      email: "maya@example.com",
      password: "warm-lavender-password",
    });
    assert.equal(login.status, 200);
    assert.ok(login.json.accessToken);
    assert.ok(login.json.refreshToken);

    // Authenticated /me and /activity
    const me = await apiGet(srv.baseUrl, "/api/account/me", login.json.accessToken);
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, "maya@example.com");

    const activity = await apiGet(srv.baseUrl, "/api/account/activity", login.json.accessToken);
    assert.equal(activity.status, 200);
    assert.ok(activity.json.activity.length >= 3);

    // Refresh rotates token
    const refreshed = await apiPost(srv.baseUrl, "/api/auth/refresh", {
      refreshToken: login.json.refreshToken,
    });
    assert.equal(refreshed.status, 200);
    assert.notEqual(refreshed.json.refreshToken, login.json.refreshToken);

    // Replaying old refresh token revokes the entire token family!
    const replay = await apiPost(srv.baseUrl, "/api/auth/refresh", {
      refreshToken: login.json.refreshToken,
    });
    assert.equal(replay.status, 401);
    assert.equal(replay.json.error.code, "REFRESH_TOKEN_REUSED");

    const poisonedNext = await apiPost(srv.baseUrl, "/api/auth/refresh", {
      refreshToken: refreshed.json.refreshToken,
    });
    assert.equal(poisonedNext.status, 401);
  } finally {
    await srv.close();
  }
});

test("rate limiting returns 429 + Retry-After on repeated login failures", async () => {
  const srv = await startTestServer();
  try {
    const reg = await apiPost(srv.baseUrl, "/api/auth/register", {
      displayName: "Leo",
      email: "leo@example.com",
      password: "secure-kigly-pass-1",
    });
    await apiPost(srv.baseUrl, "/api/auth/verify-email", {
      token: reg.json.devVerificationToken,
    });

    for (let i = 0; i < 6; i += 1) {
      const attempt = await apiPost(srv.baseUrl, "/api/auth/login", {
        email: "leo@example.com",
        password: "wrong-password-attempt",
      });
      assert.equal(attempt.status, 401);
    }

    const blocked = await apiPost(srv.baseUrl, "/api/auth/login", {
      email: "leo@example.com",
      password: "wrong-password-attempt",
    });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
  } finally {
    await srv.close();
  }
});

test("logout-all, password reset, and account deletion invalidate sessions", async () => {
  const srv = await startTestServer();
  try {
    const reg = await apiPost(srv.baseUrl, "/api/auth/register", {
      displayName: "Sam",
      email: "sam@example.com",
      password: "initial-password-123",
    });
    await apiPost(srv.baseUrl, "/api/auth/verify-email", {
      token: reg.json.devVerificationToken,
    });
    const login = await apiPost(srv.baseUrl, "/api/auth/login", {
      email: "sam@example.com",
      password: "initial-password-123",
    });
    const token = login.json.accessToken as string;

    // Logout all invalidates existing access token via tokenVersion
    const logoutAll = await apiPost(srv.baseUrl, "/api/account/logout-all", {}, token);
    assert.equal(logoutAll.status, 200);
    const staleMe = await apiGet(srv.baseUrl, "/api/account/me", token);
    assert.equal(staleMe.status, 401);

    // Forgot password hides whether unknown email exists
    const unknownForgot = await apiPost(srv.baseUrl, "/api/auth/forgot-password", {
      email: "nobody@example.com",
    });
    assert.equal(unknownForgot.status, 200);

    const forgot = await apiPost(srv.baseUrl, "/api/auth/forgot-password", {
      email: "sam@example.com",
    });
    assert.equal(forgot.status, 200);
    assert.ok(forgot.json.devResetToken);

    const reset = await apiPost(srv.baseUrl, "/api/auth/reset-password", {
      token: forgot.json.devResetToken,
      newPassword: "brand-new-password-456",
    });
    assert.equal(reset.status, 200);

    const login2 = await apiPost(srv.baseUrl, "/api/auth/login", {
      email: "sam@example.com",
      password: "brand-new-password-456",
    });
    assert.equal(login2.status, 200);

    // Account deletion removes user and rejects old token
    const delRes = await fetch(`${srv.baseUrl}/api/account`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${login2.json.accessToken}`,
      },
      body: JSON.stringify({ password: "brand-new-password-456" }),
    });
    assert.equal(delRes.status, 200);

    const afterDelete = await apiGet(
      srv.baseUrl,
      "/api/account/me",
      login2.json.accessToken as string,
    );
    assert.equal(afterDelete.status, 401);
  } finally {
    await srv.close();
  }
});

test("username + password signup persists without email verification and logs in directly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kigly-user-auth-"));
  const dbPath = join(dir, "db.json");
  const config = loadConfig({ NODE_ENV: "production", JWT_ACCESS_SECRET: "prod-secret-min-32-chars-for-testing-ok" });

  const store1 = new KiglyStore(dbPath);
  await store1.init();
  const server1 = createApp({ config, store: store1, logger: createLogger("error", true) });
  await new Promise<void>((resolve) => server1.listen(0, "127.0.0.1", resolve));
  const url1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

  try {
    const reg = await apiPost(url1, "/api/auth/register", {
      username: "Pixie_08",
      password: "warm-lavender-password",
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.verificationRequired, false);
    assert.equal(reg.json.user.username, "pixie_08");
    assert.equal(reg.json.user.emailVerified, true);

    const dup = await apiPost(url1, "/api/auth/register", {
      username: "pixie_08",
      password: "another-long-password",
    });
    assert.equal(dup.status, 409);
  } finally {
    await new Promise<void>((resolve) => server1.close(() => resolve()));
  }

  // Reload from db.json to confirm username + password hash survive restart
  const store2 = new KiglyStore(dbPath);
  await store2.init();
  const server2 = createApp({ config, store: store2, logger: createLogger("error", true) });
  await new Promise<void>((resolve) => server2.listen(0, "127.0.0.1", resolve));
  const url2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;

  try {
    const badPw = await apiPost(url2, "/api/auth/login", {
      username: "pixie_08",
      password: "wrong-password-123",
    });
    assert.equal(badPw.status, 401);

    const okLogin = await apiPost(url2, "/api/auth/login", {
      username: "Pixie_08",
      password: "warm-lavender-password",
    });
    assert.equal(okLogin.status, 200);
    assert.ok(okLogin.json.accessToken);
    assert.equal(okLogin.json.user.username, "pixie_08");
  } finally {
    await new Promise<void>((resolve) => server2.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
