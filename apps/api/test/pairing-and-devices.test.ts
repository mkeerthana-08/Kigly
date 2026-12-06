import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createAppWithHub } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/lib/logger.ts";
import { KiglyStore } from "../src/store/store.ts";

async function startTestServer() {
  const config = loadConfig({ NODE_ENV: "test", API_PORT: "4000" });
  const store = new KiglyStore(null);
  await store.init();
  const logger = createLogger("error", true);
  let fakeNow = Date.now();
  const { server, hub } = createAppWithHub({ config, store, logger, now: () => fakeNow });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  return {
    baseUrl,
    wsUrl,
    hub,
    advanceTime: (ms: number) => {
      fakeNow += ms;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function reqJson(
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: res.status,
    headers: res.headers,
    json: (await res.json()) as Record<string, any>,
  };
}

async function registerAndLogin(baseUrl: string, email: string, displayName: string) {
  const reg = await reqJson(baseUrl, "POST", "/api/auth/register", {
    displayName,
    email,
    password: "strong-kigly-pass-2026",
  });
  await reqJson(baseUrl, "POST", "/api/auth/verify-email", {
    token: reg.json.devVerificationToken,
  });
  const login = await reqJson(baseUrl, "POST", "/api/auth/login", {
    email,
    password: "strong-kigly-pass-2026",
  });
  return {
    userId: login.json.user.id as string,
    accessToken: login.json.accessToken as string,
    refreshToken: login.json.refreshToken as string,
  };
}

function connectWs(wsUrl: string, token: string): Promise<{
  ws: WebSocket;
  events: Array<{ event: string; data: any }>;
  closed: Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const events: Array<{ event: string; data: any }> = [];
    let resolved = false;

    const closed = new Promise<{ code: number; reason: string }>((resolveClose) => {
      ws.addEventListener("close", (ev) => {
        resolveClose({ code: ev.code, reason: ev.reason });
      });
    });

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ event: "auth", token }));
    });
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { event: string; data: any };
      if (msg.event === "auth:ok" && !resolved) {
        resolved = true;
        resolve({ ws, events, closed });
      } else {
        events.push(msg);
      }
    });
    ws.addEventListener("error", () => {
      if (!resolved) reject(new Error("WebSocket failed to connect"));
    });
  });
}

async function waitForEvent(
  events: Array<{ event: string; data: any }>,
  eventName: string,
  timeoutMs = 1500,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find((e) => e.event === eventName);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for WS event "${eventName}"`);
}

test("full pairing, live presence, rename, and instant device revocation", async () => {
  const srv = await startTestServer();
  try {
    const owner = await registerAndLogin(srv.baseUrl, "owner@example.com", "Owner");
    const ownerWs = await connectWs(srv.wsUrl, owner.accessToken);

    // 1. Owner creates a 2-minute pairing code
    const created = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, owner.accessToken);
    assert.equal(created.status, 201);
    assert.match(created.json.pairingCode, /^\d{6}$/);

    // 2. New Windows device redeems the code
    const redeemed = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: created.json.pairingCode,
      deviceName: "Home Windows Laptop",
      platform: "windows-agent",
      deviceType: "laptop",
    });
    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.json.status, "pending_approval");
    assert.ok(redeemed.json.claimSecret);

    // Owner gets real-time pairing:requested event
    const reqEvent = await waitForEvent(ownerWs.events, "pairing:requested");
    assert.equal(reqEvent.data.pairingSession.requestingDeviceName, "Home Windows Laptop");

    // Before approval, claim returns 202 pending_approval
    const beforeApprove = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeemed.json.pairingSessionId,
      claimSecret: redeemed.json.claimSecret,
    });
    assert.equal(beforeApprove.status, 202);

    // Wrong claimSecret is rejected
    const badClaim = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeemed.json.pairingSessionId,
      claimSecret: "wrong-secret",
    });
    assert.equal(badClaim.status, 403);

    // 3. Owner approves the device
    const approved = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/pairing/approve",
      { pairingSessionId: redeemed.json.pairingSessionId },
      owner.accessToken,
    );
    assert.equal(approved.status, 200);
    assert.equal(approved.json.approved, true);

    // 4. New device claims its device-scoped credentials (single-use!)
    const claimed = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeemed.json.pairingSessionId,
      claimSecret: redeemed.json.claimSecret,
    });
    assert.equal(claimed.status, 200);
    assert.ok(claimed.json.accessToken);
    assert.ok(claimed.json.refreshToken);
    const deviceId = claimed.json.device.id as string;

    // Second claim attempt fails (single-use)
    const reclaim = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeemed.json.pairingSessionId,
      claimSecret: redeemed.json.claimSecret,
    });
    assert.equal(reclaim.status, 409);

    // Second redeem of same 6-digit code fails
    const reredeem = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: created.json.pairingCode,
      deviceName: "Rogue Laptop",
      platform: "web",
    });
    assert.equal(reredeem.status, 409);

    // 5. Device connects over WebSocket and shows online in GET /api/devices
    const deviceWs = await connectWs(srv.wsUrl, claimed.json.accessToken);
    await waitForEvent(ownerWs.events, "device:online");

    const listOnline = await reqJson(srv.baseUrl, "GET", "/api/devices", undefined, owner.accessToken);
    assert.equal(listOnline.status, 200);
    assert.equal(listOnline.json.devices[0].isOnline, true);

    // Rename device
    const renamed = await reqJson(
      srv.baseUrl,
      "PATCH",
      `/api/devices/${deviceId}`,
      { deviceName: "Desk Laptop" },
      owner.accessToken,
    );
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.device.deviceName, "Desk Laptop");

    // 6. Revoke device -> immediate WebSocket disconnect + REST/refresh rejection!
    const revoked = await reqJson(
      srv.baseUrl,
      "DELETE",
      `/api/devices/${deviceId}`,
      undefined,
      owner.accessToken,
    );
    assert.equal(revoked.status, 200);
    assert.equal(revoked.json.device.deviceStatus, "revoked");

    await waitForEvent(deviceWs.events, "device:revoked");
    const closeInfo = await deviceWs.closed;
    assert.equal(closeInfo.code, 4001);

    // Revoked device's existing JWT is rejected immediately
    const revokedApi = await reqJson(
      srv.baseUrl,
      "GET",
      "/api/account/me",
      undefined,
      claimed.json.accessToken,
    );
    assert.equal(revokedApi.status, 401);
    assert.equal(revokedApi.json.error.code, "DEVICE_REVOKED");

    // Revoked device's refresh token is also rejected
    const revokedRefresh = await reqJson(srv.baseUrl, "POST", "/api/auth/refresh", {
      refreshToken: claimed.json.refreshToken,
    });
    assert.equal(revokedRefresh.status, 401);

    ownerWs.ws.close();
  } finally {
    await srv.close();
  }
});

test("pairing expiry, rejection, rate limiting, and IDOR isolation", async () => {
  const srv = await startTestServer();
  try {
    const userA = await registerAndLogin(srv.baseUrl, "usera@example.com", "User A");
    const userB = await registerAndLogin(srv.baseUrl, "userb@example.com", "User B");

    // Expired pairing code is rejected
    const expCreate = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, userA.accessToken);
    srv.advanceTime(121_000);
    const expRedeem = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: expCreate.json.pairingCode,
      deviceName: "Late Phone",
      platform: "android",
    });
    assert.equal(expRedeem.status, 410);

    // Fresh pairing session -> User B cannot approve User A's session (IDOR)
    const create2 = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, userA.accessToken);
    const redeem2 = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: create2.json.pairingCode,
      deviceName: "Pixel 9",
      platform: "android",
    });
    assert.equal(redeem2.status, 200);

    const idorApprove = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/pairing/approve",
      { pairingSessionId: redeem2.json.pairingSessionId },
      userB.accessToken,
    );
    assert.equal(idorApprove.status, 404);

    // User A rejects -> claim returns 403 PAIRING_REJECTED
    const reject = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/pairing/reject",
      { pairingSessionId: redeem2.json.pairingSessionId },
      userA.accessToken,
    );
    assert.equal(reject.status, 200);
    const rejectedClaim = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeem2.json.pairingSessionId,
      claimSecret: redeem2.json.claimSecret,
    });
    assert.equal(rejectedClaim.status, 403);

    // Rate limiting on /api/pairing/redeem (limit 5/min)
    for (let i = 0; i < 3; i += 1) {
      await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
        code: "000000",
        deviceName: "Guess",
        platform: "web",
      });
    }
    const rateLimited = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: "000000",
      deviceName: "Guess",
      platform: "web",
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  } finally {
    await srv.close();
  }
});

test("paired device sending in My Devices delivers message:new and notification:alert to laptop web session", async () => {
  const srv = await startTestServer();
  try {
    const laptop = await registerAndLogin(srv.baseUrl, "laptop_sync@example.com", "Laptop");
    const laptopEvents: Array<{ event: string; data: Record<string, any> }> = [];
    const laptopWs = new WebSocket(srv.wsUrl);
    await new Promise<void>((resolve, reject) => {
      laptopWs.addEventListener("open", () => {
        laptopWs.send(JSON.stringify({ event: "auth", token: laptop.accessToken }));
        resolve();
      });
      laptopWs.addEventListener("error", () => reject(new Error("WS failed")));
    });
    laptopWs.addEventListener("message", (ev) => {
      laptopEvents.push(JSON.parse(String(ev.data)) as { event: string; data: Record<string, any> });
    });

    // Pair phone via Connect a device flow
    const created = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, laptop.accessToken);
    const redeemed = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
      code: created.json.pairingCode,
      deviceName: "My Phone",
      platform: "web",
    });
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/pairing/approve",
      { pairingSessionId: redeemed.json.pairingSessionId },
      laptop.accessToken,
    );
    const claimed = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
      pairingSessionId: redeemed.json.pairingSessionId,
      claimSecret: redeemed.json.claimSecret,
    });
    assert.equal(claimed.status, 200);
    const phoneToken = claimed.json.accessToken as string;

    // Phone opens My Devices conversation and sends a message to Laptop
    const convRes = await reqJson(srv.baseUrl, "POST", "/api/conversations", {}, phoneToken);
    assert.equal(convRes.status, 201);
    const sendRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convRes.json.conversation.id,
        clientMessageId: "phone-to-laptop-1",
        textContent: "Hello from phone!",
      },
      phoneToken,
    );
    assert.equal(sendRes.status, 201);

    await new Promise((r) => setTimeout(r, 150));

    // Verify Laptop web session (deviceId === null) received BOTH message:new and notification:alert
    const msgEv = laptopEvents.find((e) => e.event === "message:new");
    assert.ok(msgEv, "Laptop web session must receive message:new");
    assert.equal(msgEv.data.message.textContent, "Hello from phone!");

    const alertEv = laptopEvents.find((e) => e.event === "notification:alert");
    assert.ok(alertEv, "Laptop web session must receive notification:alert");
    assert.equal(alertEv.data.notification.body, "Hello from phone!");

    // Laptop can also fetch the message via HTTP listMessages
    const listRes = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/conversations/${convRes.json.conversation.id}/messages`,
      undefined,
      laptop.accessToken,
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.messages.length, 1);
    assert.equal(listRes.json.messages[0].textContent, "Hello from phone!");

    laptopWs.close();
  } finally {
    await srv.close();
  }
});
