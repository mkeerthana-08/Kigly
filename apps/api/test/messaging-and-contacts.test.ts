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
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    store,
    advanceTime: (ms: number) => {
      fakeNow += ms;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        hub.closeAll();
        server.closeAllConnections?.();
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
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

async function createUser(baseUrl: string, email: string, displayName: string) {
  const reg = await reqJson(baseUrl, "POST", "/api/auth/register", {
    displayName,
    email,
    password: "kigly-msg-test-password-1",
  });
  await reqJson(baseUrl, "POST", "/api/auth/verify-email", {
    token: reg.json.devVerificationToken,
  });
  const login = await reqJson(baseUrl, "POST", "/api/auth/login", {
    email,
    password: "kigly-msg-test-password-1",
  });
  return {
    id: login.json.user.id as string,
    token: login.json.accessToken as string,
  };
}

async function pairDevice(
  baseUrl: string,
  ownerToken: string,
  deviceName: string,
  platform: "web" | "windows-agent" | "android",
) {
  const created = await reqJson(baseUrl, "POST", "/api/pairing/create", {}, ownerToken);
  const redeemed = await reqJson(baseUrl, "POST", "/api/pairing/redeem", {
    code: created.json.pairingCode,
    deviceName,
    platform,
  });
  await reqJson(
    baseUrl,
    "POST",
    "/api/pairing/approve",
    { pairingSessionId: redeemed.json.pairingSessionId },
    ownerToken,
  );
  const claimed = await reqJson(baseUrl, "POST", "/api/pairing/claim", {
    pairingSessionId: redeemed.json.pairingSessionId,
    claimSecret: redeemed.json.claimSecret,
  });
  return {
    deviceId: claimed.json.device.id as string,
    token: claimed.json.accessToken as string,
  };
}

function connectWs(wsUrl: string, token: string): Promise<{
  ws: WebSocket;
  events: Array<{ event: string; data: any }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const events: Array<{ event: string; data: any }> = [];
    let settled = false;
    ws.addEventListener("open", () => ws.send(JSON.stringify({ event: "auth", token })));
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { event: string; data: any };
      if (msg.event === "auth:ok" && !settled) {
        settled = true;
        resolve({ ws, events });
      } else {
        events.push(msg);
      }
    });
    ws.addEventListener("error", () => {
      if (!settled) reject(new Error("WS failed"));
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
  throw new Error(`Timed out waiting for "${eventName}"`);
}

test("contacts approval gate, idempotent messaging, live receipts, and IDOR isolation", async () => {
  const srv = await startTestServer();
  try {
    const alice = await createUser(srv.baseUrl, "alice@example.com", "Alice");
    const bob = await createUser(srv.baseUrl, "bob@example.com", "Bob");
    const eve = await createUser(srv.baseUrl, "eve@example.com", "Eve");

    const alicePhone = await pairDevice(srv.baseUrl, alice.token, "Alice Phone", "android");
    const bobLaptop = await pairDevice(srv.baseUrl, bob.token, "Bob Laptop", "windows-agent");

    // Cannot message Bob before contact connection is approved
    const unapprovedConv = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/conversations",
      { recipientUserId: bob.id },
      alicePhone.token,
    );
    assert.equal(unapprovedConv.status, 403);
    assert.equal(unapprovedConv.json.error.code, "CONTACT_REQUIRED");

    // Alice creates invite -> Bob redeems -> Alice accepts + sets nickname
    const inv = await reqJson(srv.baseUrl, "POST", "/api/contacts/invite", {}, alice.token);
    assert.equal(inv.status, 201);

    const redeemed = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/contacts/redeem",
      { inviteCode: inv.json.inviteCode },
      bob.token,
    );
    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.json.contact.status, "pending");

    const contactId = redeemed.json.contact.id as string;
    const accepted = await reqJson(
      srv.baseUrl,
      "POST",
      `/api/contacts/${contactId}/accept`,
      {},
      alice.token,
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.json.contact.status, "accepted");

    await reqJson(
      srv.baseUrl,
      "PATCH",
      `/api/contacts/${contactId}`,
      { nickname: "Bobby" },
      alice.token,
    );

    // Connect both devices to WebSocket
    const aliceWs = await connectWs(srv.wsUrl, alicePhone.token);
    const bobWs = await connectWs(srv.wsUrl, bobLaptop.token);

    // Create conversation and send message with idempotency key
    const convRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/conversations",
      { recipientUserId: bob.id },
      alicePhone.token,
    );
    assert.equal(convRes.status, 201);
    const convId = convRes.json.conversation.id as string;

    const send1 = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "client-msg-001",
        textContent: "Thinking of you!",
      },
      alicePhone.token,
    );
    assert.equal(send1.status, 201);
    assert.equal(send1.json.duplicate, false);
    assert.equal(send1.json.message.deliveryState, "sent");

    // Duplicate send with same clientMessageId returns existing message without duplicating
    const sendDup = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "client-msg-001",
        textContent: "Thinking of you!",
      },
      alicePhone.token,
    );
    assert.equal(sendDup.status, 200);
    assert.equal(sendDup.json.duplicate, true);
    assert.equal(sendDup.json.message.id, send1.json.message.id);

    const msgId = send1.json.message.id as string;
    // Sender cannot falsely ACK or mark-read their own message in a 1:1 chat
    const selfAck = await reqJson(
      srv.baseUrl,
      "POST",
      `/api/messages/${msgId}/ack-delivered`,
      {},
      alicePhone.token,
    );
    assert.equal(selfAck.status, 400);
    assert.equal(selfAck.json.error.code, "CANNOT_ACK_OWN_MESSAGE");

    // Bob receives real-time message:new and ACKs delivered
    const bobMsgEv = await waitForEvent(bobWs.events, "message:new");
    assert.equal(bobMsgEv.data.message.textContent, "Thinking of you!");

    const ack = await reqJson(
      srv.baseUrl,
      "POST",
      `/api/messages/${msgId}/ack-delivered`,
      {},
      bobLaptop.token,
    );
    assert.equal(ack.status, 200);
    assert.equal(ack.json.message.deliveryState, "delivered");
    await waitForEvent(aliceWs.events, "message:delivered");

    // Bob marks read -> Alice receives message:read
    const read = await reqJson(
      srv.baseUrl,
      "PATCH",
      `/api/messages/${msgId}/read`,
      {},
      bobLaptop.token,
    );
    assert.equal(read.status, 200);
    assert.equal(read.json.message.deliveryState, "read");
    await waitForEvent(aliceWs.events, "message:read");

    // Search works
    const search = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/conversations/${convId}/messages?q=thinking`,
      undefined,
      bobLaptop.token,
    );
    assert.equal(search.status, 200);
    assert.equal(search.json.messages.length, 1);

    // Eve (outsider) cannot read or delete (IDOR)
    const eveRead = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/conversations/${convId}/messages`,
      undefined,
      eve.token,
    );
    assert.equal(eveRead.status, 404);

    // Alice deletes message -> soft delete clears text & excludes from search
    const del = await reqJson(
      srv.baseUrl,
      "DELETE",
      `/api/messages/${msgId}`,
      undefined,
      alicePhone.token,
    );
    assert.equal(del.status, 200);
    assert.equal(del.json.message.textContent, null);

    const searchAfterDel = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/conversations/${convId}/messages?q=thinking`,
      undefined,
      bobLaptop.token,
    );
    assert.equal(searchAfterDel.json.messages.length, 0);

    aliceWs.ws.close();
    bobWs.ws.close();
  } finally {
    await srv.close();
  }
});

test("offline queue delivers pending messages on reconnect without duplicates, and retention purge works", async () => {
  const srv = await startTestServer();
  try {
    const owner = await createUser(srv.baseUrl, "self@example.com", "Self");
    const phone = await pairDevice(srv.baseUrl, owner.token, "My Phone", "android");
    const laptop = await pairDevice(srv.baseUrl, owner.token, "My Laptop", "windows-agent");

    // Create self-conversation ("My Devices")
    const convRes = await reqJson(srv.baseUrl, "POST", "/api/conversations", {}, phone.token);
    assert.equal(convRes.status, 201);
    const convId = convRes.json.conversation.id as string;

    // Laptop is OFFLINE; phone sends 3 messages
    for (let i = 1; i <= 3; i += 1) {
      const s = await reqJson(
        srv.baseUrl,
        "POST",
        "/api/messages",
        {
          conversationId: convId,
          clientMessageId: `offline-msg-${i}`,
          textContent: `Queued note ${i}`,
        },
        phone.token,
      );
      assert.equal(s.status, 201);
      assert.equal(s.json.message.deliveryState, "sent");
    }

    // Laptop comes online and fetches pending queue
    const pending = await reqJson(srv.baseUrl, "GET", "/api/messages/pending", undefined, laptop.token);
    assert.equal(pending.status, 200);
    assert.equal(pending.json.messages.length, 3);
    assert.deepEqual(
      pending.json.messages.map((m: any) => m.textContent),
      ["Queued note 1", "Queued note 2", "Queued note 3"],
    );

    // Laptop ACKs each pending message
    for (const m of pending.json.messages) {
      await reqJson(
        srv.baseUrl,
        "POST",
        `/api/messages/${m.id}/ack-delivered`,
        {},
        laptop.token,
      );
    }

    // Re-fetching pending returns empty (no duplicate re-delivery)
    const pending2 = await reqJson(
      srv.baseUrl,
      "GET",
      "/api/messages/pending",
      undefined,
      laptop.token,
    );
    assert.equal(pending2.json.messages.length, 0);

    // Verify retention purge respects user's 30d policy
    const storedUser = srv.store.findUserById(owner.id)!;
    storedUser.retentionPolicy = "30d";
    await srv.store.updateUser(storedUser);

    const purgedNow = await srv.store.purgeExpiredMessages(Date.now());
    assert.equal(purgedNow, 0);

    const purgedAfter31Days = await srv.store.purgeExpiredMessages(
      Date.now() + 31 * 24 * 60 * 60 * 1000,
    );
    assert.equal(purgedAfter31Days, 3);
  } finally {
    await srv.close();
  }
});

test("redeeming a 6-digit device pairing code in contacts gives actionable guidance", async () => {
  const srv = await startTestServer();
  try {
    const owner = await createUser(srv.baseUrl, "guide@example.com", "Guide");
    const badRedeem = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/contacts/redeem",
      { inviteCode: "123456" },
      owner.token,
    );
    assert.equal(badRedeem.status, 400);
    assert.equal(badRedeem.json.error.code, "PAIRING_CODE_IN_CONTACTS");
  } finally {
    await srv.close();
  }
});
