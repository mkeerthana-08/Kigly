import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createVerify, hkdfSync, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createAppWithHub } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/lib/logger.ts";
import { createVapidAuthHeader, encryptWebPushPayload, generateVapidKeys } from "../src/lib/web-push.ts";
import { PrivateObjectStorage } from "../src/storage/object-storage.ts";
import { KiglyStore } from "../src/store/store.ts";

async function startTestServer(initialNowMs = Date.UTC(2026, 11, 5, 23, 30, 0)) {
  const config = loadConfig({ NODE_ENV: "test", API_PORT: "4000" });
  const store = new KiglyStore(null);
  await store.init();
  const objectStorage = new PrivateObjectStorage(null);
  const logger = createLogger("error", true);
  let fakeNow = initialNowMs;
  const { server } = createAppWithHub({
    config,
    store,
    objectStorage,
    logger,
    now: () => fakeNow,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    config,
    store,
    objectStorage,
    setNow: (ms: number) => {
      fakeNow = ms;
    },
    close: () =>
      new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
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
    password: "kigly-notif-test-pass-1",
  });
  await reqJson(baseUrl, "POST", "/api/auth/verify-email", {
    token: reg.json.devVerificationToken,
  });
  const login = await reqJson(baseUrl, "POST", "/api/auth/login", {
    email,
    password: "kigly-notif-test-pass-1",
  });
  return {
    id: login.json.user.id as string,
    token: login.json.accessToken as string,
    refreshToken: login.json.refreshToken as string,
  };
}

test("notification preferences, quiet hours suppression, preview hiding, and history read-all", async () => {
  // 23:30 UTC
  const srv = await startTestServer(Date.UTC(2026, 11, 5, 23, 30, 0));
  try {
    const alice = await createUser(srv.baseUrl, "alice-n@example.com", "Alice");
    const bob = await createUser(srv.baseUrl, "bob-n@example.com", "Bob");

    // Connect Alice & Bob
    const inv = await reqJson(srv.baseUrl, "POST", "/api/contacts/invite", {}, alice.token);
    const redeemed = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/contacts/redeem",
      { inviteCode: inv.json.inviteCode },
      bob.token,
    );
    await reqJson(
      srv.baseUrl,
      "POST",
      `/api/contacts/${redeemed.json.contact.id}/accept`,
      {},
      alice.token,
    );
    const conv = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/conversations",
      { recipientUserId: bob.id },
      alice.token,
    );
    const convId = conv.json.conversation.id as string;

    // Invalid quiet hours or timezone rejected
    const badTime = await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/settings/notifications",
      { quietHours: { startLocalTime: "25:99" } },
      bob.token,
    );
    assert.equal(badTime.status, 400);

    const badTz = await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/settings/notifications",
      { quietHours: { timezone: "Mars/Olympus" } },
      bob.token,
    );
    assert.equal(badTz.status, 400);

    // Bob enables overnight quiet hours (22:00-07:00 UTC) and hides previews
    const updated = await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/settings/notifications",
      {
        showPreview: false,
        quietHours: {
          enabled: true,
          startLocalTime: "22:00",
          endLocalTime: "07:00",
          timezone: "UTC",
        },
      },
      bob.token,
    );
    assert.equal(updated.status, 200);

    // Alice sends a message at 23:30 UTC -> stored in conversation, notification suppressed quietly
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "quiet-msg-1",
        textContent: "Secret late night note",
      },
      alice.token,
    );

    const hist = await reqJson(srv.baseUrl, "GET", "/api/notifications/history", undefined, bob.token);
    assert.equal(hist.status, 200);
    assert.equal(hist.json.notifications.length, 1);
    assert.equal(hist.json.notifications[0].suppressedByPolicy, true);
    assert.equal(hist.json.notifications[0].body, "New message");

    // Advance to 12:00 UTC (outside quiet hours) & refresh tokens -> not suppressed
    srv.setNow(Date.UTC(2026, 11, 6, 12, 0, 0));
    const aliceRef = await reqJson(srv.baseUrl, "POST", "/api/auth/refresh", {
      refreshToken: alice.refreshToken,
    });
    const bobRef = await reqJson(srv.baseUrl, "POST", "/api/auth/refresh", {
      refreshToken: bob.refreshToken,
    });
    alice.token = aliceRef.json.accessToken;
    bob.token = bobRef.json.accessToken;

    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "day-msg-2",
        textContent: "Good afternoon!",
      },
      alice.token,
    );
    const hist2 = await reqJson(srv.baseUrl, "GET", "/api/notifications/history", undefined, bob.token);
    assert.equal(hist2.status, 200);
    assert.equal(hist2.json.notifications.length, 2);
    assert.equal(hist2.json.notifications[0].suppressedByPolicy, false);

    // Mark all notifications read
    const markRead = await reqJson(srv.baseUrl, "POST", "/api/notifications/read-all", {}, bob.token);
    assert.equal(markRead.status, 200);
    const hist3 = await reqJson(srv.baseUrl, "GET", "/api/notifications/history", undefined, bob.token);
    assert.ok(hist3.json.notifications.every((n: any) => n.readAt !== null));
  } finally {
    await srv.close();
  }
});

test("account retention/read-receipt preferences, safe JSON export, and deletion purges blobs", async () => {
  const srv = await startTestServer();
  try {
    const owner = await createUser(srv.baseUrl, "privacy@example.com", "PrivacyUser");

    const prefs = await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/account/preferences",
      { retentionPolicy: "30d", readReceiptsEnabled: false },
      owner.token,
    );
    assert.equal(prefs.status, 200);
    assert.equal(prefs.json.user.retentionPolicy, "30d");
    assert.equal(prefs.json.user.readReceiptsEnabled, false);

    // Upload a PNG attachment to verify account deletion removes the blob from storage
    const conv = await reqJson(srv.baseUrl, "POST", "/api/conversations", {}, owner.token);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const upAuth = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: conv.json.conversation.id,
        fileName: "priv.png",
        mimeType: "image/png",
        fileSize: pngBytes.byteLength,
      },
      owner.token,
    );
    await fetch(`${srv.baseUrl}${upAuth.json.uploadUrl}`, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: pngBytes,
    });
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/complete",
      { attachmentId: upAuth.json.attachmentId, clientMessageId: "priv-img-1" },
      owner.token,
    );

    const att = srv.store.findAttachmentById(upAuth.json.attachmentId)!;
    assert.ok(await srv.objectStorage.statObject(att.storageObjectKey));

    // Export data contains user & messages, never passwordHash
    const exp = await reqJson(srv.baseUrl, "GET", "/api/account/export", undefined, owner.token);
    assert.equal(exp.status, 200);
    assert.equal(exp.json.export.user.email, "privacy@example.com");
    assert.equal(exp.json.export.user.passwordHash, undefined);
    assert.equal(exp.json.export.messages.length, 1);

    // Delete account -> deletes user, self-conversation, messages, and stored object blob
    const convId = conv.json.conversation.id as string;
    const del = await reqJson(
      srv.baseUrl,
      "DELETE",
      "/api/account",
      { password: "kigly-notif-test-pass-1" },
      owner.token,
    );
    assert.equal(del.status, 200);
    assert.equal(await srv.objectStorage.statObject(att.storageObjectKey), null);
    assert.equal(srv.store.findConversationById(convId), null);
    assert.equal(srv.store.listConversationMessages(convId).length, 0);
  } finally {
    await srv.close();
  }
});

test("real-time notification:alert fires across devices unless suppressed by DND/quiet hours", async () => {
  const srv = await startTestServer(Date.UTC(2026, 11, 5, 14, 0, 0));
  const wsUrl = srv.baseUrl.replace(/^http/, "ws") + "/ws";

  try {
    const owner = await createUser(srv.baseUrl, "alice_popup@example.com", "Alice");
    const peer = await createUser(srv.baseUrl, "bob_popup@example.com", "Bob");

    const inv = await reqJson(srv.baseUrl, "POST", "/api/contacts/invite", {}, owner.token);
    const redeemed = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/contacts/redeem",
      { inviteCode: inv.json.inviteCode },
      peer.token,
    );
    await reqJson(
      srv.baseUrl,
      "POST",
      `/api/contacts/${redeemed.json.contact.id}/accept`,
      {},
      owner.token,
    );
    const conv = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/conversations",
      { recipientUserId: peer.id },
      owner.token,
    );

    const events: Array<{ event: string; data: Record<string, any> }> = [];
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ event: "auth", token: owner.token }));
        resolve();
      });
      ws.addEventListener("error", () => reject(new Error("WS failed")));
    });
    ws.addEventListener("message", (ev) => {
      events.push(JSON.parse(String(ev.data)) as { event: string; data: Record<string, any> });
    });
    await new Promise((r) => setTimeout(r, 80));

    // Incoming message while notifications enabled -> emits notification:alert
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: conv.json.conversation.id,
        clientMessageId: "popup-msg-1",
        textContent: "Hey, did you get this?",
      },
      peer.token,
    );
    await new Promise((r) => setTimeout(r, 120));

    const alertEv = events.find((e) => e.event === "notification:alert");
    assert.ok(alertEv, "expected notification:alert event on recipient socket");
    assert.equal(alertEv.data.notification.title, "Bob");
    assert.equal(alertEv.data.notification.body, "Hey, did you get this?");
    assert.equal(alertEv.data.notification.suppressedByPolicy, false);
    assert.equal(alertEv.data.soundEnabled, true);

    // Enable DND (Quiet Hours 13:00-15:00 UTC when fake time is 14:00 UTC)
    await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/settings/notifications",
      {
        quietHours: { enabled: true, startLocalTime: "13:00", endLocalTime: "15:00", timezone: "UTC" },
      },
      owner.token,
    );

    const countBeforeDnd = events.filter((e) => e.event === "notification:alert").length;
    const testDuringDnd = await reqJson(srv.baseUrl, "POST", "/api/notifications/test", {}, owner.token);
    assert.equal(testDuringDnd.status, 200);
    assert.equal(testDuringDnd.json.sent, false);
    assert.equal(testDuringDnd.json.suppressedByPolicy, true);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(
      events.filter((e) => e.event === "notification:alert").length,
      countBeforeDnd,
      "DND must suppress notification:alert broadcast",
    );

    // Disable DND -> test popup broadcasts cleanly
    await reqJson(
      srv.baseUrl,
      "PATCH",
      "/api/settings/notifications",
      { quietHours: { enabled: false } },
      owner.token,
    );
    const testLive = await reqJson(srv.baseUrl, "POST", "/api/notifications/test", {}, owner.token);
    assert.equal(testLive.status, 200);
    assert.equal(testLive.json.sent, true);

    await new Promise((r) => setTimeout(r, 120));
    const testEv = events.find((e) => e.event === "notification:alert" && e.data.isTest === true);
    assert.ok(testEv, "expected test notification:alert broadcast");

    ws.close();
  } finally {
    await srv.close();
  }
});

test("Web Push RFC 8291 encryption, VAPID auth, /api/push/subscribe, and /api/notifications/send work end-to-end", async () => {
  // 1. Verify RFC 8291 aes128gcm round-trip decryption & ES256 VAPID signature
  const vapid = generateVapidKeys();
  const uaEcdh = createECDH("prime256v1");
  uaEcdh.generateKeys();
  const uaPub = uaEcdh.getPublicKey();
  const authSecret = randomBytes(16);

  const encrypted = encryptWebPushPayload(
    uaPub.toString("base64url"),
    authSecret.toString("base64url"),
    { title: "KIGLY", body: "Check your phone!", tag: "t1", url: "/" },
  );
  const salt = encrypted.subarray(0, 16);
  const idlen = encrypted[20]!;
  const asPub = encrypted.subarray(21, 21 + idlen);
  const cipherAndTag = encrypted.subarray(21 + idlen);
  const ciphertext = cipherAndTag.subarray(0, cipherAndTag.length - 16);
  const tag = cipherAndTag.subarray(cipherAndTag.length - 16);

  const shared = uaEcdh.computeSecret(asPub);
  const ikm = Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      authSecret,
      Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), uaPub, asPub]),
      32,
    ),
  );
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12),
  );
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  assert.equal(padded[padded.length - 1], 0x02);
  const decoded = JSON.parse(padded.subarray(0, padded.length - 1).toString("utf8"));
  assert.equal(decoded.title, "KIGLY");
  assert.equal(decoded.body, "Check your phone!");

  const headerStr = createVapidAuthHeader("https://fcm.googleapis.com/fcm/send/abc", vapid);
  const match = headerStr.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(match);
  const [hPart, pPart, sigPart] = match[1]!.split(".");
  const verifier = createVerify("SHA256");
  verifier.update(`${hPart}.${pPart}`);
  assert.equal(
    verifier.verify(
      {
        key: {
          kty: "EC",
          crv: "P-256",
          x: Buffer.from(vapid.publicKey, "base64url").subarray(1, 33).toString("base64url"),
          y: Buffer.from(vapid.publicKey, "base64url").subarray(33, 65).toString("base64url"),
        },
        format: "jwk",
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(sigPart!, "base64url"),
    ),
    true,
  );

  // 2. Verify /api/push/vapid-public-key, subscribe, unsubscribe, and /api/notifications/send
  const srv = await startTestServer(Date.UTC(2026, 11, 5, 14, 0, 0));
  try {
    const owner = await createUser(srv.baseUrl, "push_owner@example.com", "Push Owner");
    const stranger = await createUser(srv.baseUrl, "push_stranger@example.com", "Stranger");

    const vRes = await reqJson(srv.baseUrl, "GET", "/api/push/vapid-public-key", undefined, owner.token);
    assert.equal(vRes.status, 200);
    assert.ok(typeof vRes.json.publicKey === "string" && vRes.json.publicKey.length > 20);
    assert.equal(vRes.json.subscriptionCount, 0);

    const subRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/push/subscribe",
      {
        endpoint: "https://fcm.googleapis.com/fcm/send/sample-sub-1",
        keys: { p256dh: uaPub.toString("base64url"), auth: authSecret.toString("base64url") },
      },
      owner.token,
    );
    assert.equal(subRes.status, 200);
    assert.equal(subRes.json.subscriptionCount, 1);

    const unsubRes = await reqJson(
      srv.baseUrl,
      "DELETE",
      "/api/push/subscribe",
      { endpoint: "https://fcm.googleapis.com/fcm/send/sample-sub-1" },
      owner.token,
    );
    assert.equal(unsubRes.status, 200);
    assert.equal(unsubRes.json.subscriptionCount, 0);

    // Self custom notification works
    const selfSend = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/notifications/send",
      { title: "Laptop Alert", message: "Dinner is ready!" },
      owner.token,
    );
    assert.equal(selfSend.status, 200);
    assert.equal(selfSend.json.sent, true);
    assert.equal(selfSend.json.notification.body, "Dinner is ready!");

    // Sending notification to non-contact is rejected with 403 CONTACT_REQUIRED
    const blocked = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/notifications/send",
      { recipientUserId: stranger.id, message: "Unsolicited" },
      owner.token,
    );
    assert.equal(blocked.status, 403);
  } finally {
    await srv.close();
  }
});

test("device-targeted notification only alerts target device and settings tolerate stale device JWT", async () => {
  const srv = await startTestServer(Date.UTC(2026, 11, 5, 14, 0, 0));
  const wsUrl = srv.baseUrl.replace(/^http/, "ws") + "/ws";
  let phoneWs: WebSocket | null = null;
  let laptopWs: WebSocket | null = null;
  try {
    const owner = await createUser(srv.baseUrl, "targeted@example.com", "TargetUser");

    async function pairDevice(deviceName: string, platform: string, deviceType: string) {
      const code = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, owner.token);
      assert.equal(code.status, 201);
      const redeemed = await reqJson(srv.baseUrl, "POST", "/api/pairing/redeem", {
        code: code.json.pairingCode,
        deviceName,
        platform,
        deviceType,
      });
      assert.equal(redeemed.status, 200);
      const approved = await reqJson(
        srv.baseUrl,
        "POST",
        "/api/pairing/approve",
        { pairingSessionId: redeemed.json.pairingSessionId },
        owner.token,
      );
      assert.equal(approved.status, 200);
      const claimed = await reqJson(srv.baseUrl, "POST", "/api/pairing/claim", {
        pairingSessionId: redeemed.json.pairingSessionId,
        claimSecret: redeemed.json.claimSecret,
      });
      assert.equal(claimed.status, 200);
      return claimed.json as { accessToken: string; device: { id: string } };
    }

    const phoneAuth = await pairDevice("Pixel Phone", "android", "phone");
    const laptopAuth = await pairDevice("Study Laptop", "windows-agent", "laptop");

    const targetsRes = await reqJson(
      srv.baseUrl,
      "GET",
      "/api/notifications/targets",
      undefined,
      laptopAuth.accessToken,
    );
    assert.equal(targetsRes.status, 200);
    const phoneTarget = targetsRes.json.devices.find((d: { label: string }) => d.label === "Pixel Phone");
    const laptopTarget = targetsRes.json.devices.find((d: { label: string }) => d.label === "Study Laptop");
    assert.ok(phoneTarget);
    assert.equal(phoneTarget.isSelfDevice, false);
    assert.equal(laptopTarget.isSelfDevice, true);

    const phoneEvents: Array<{ event: string; data: Record<string, any> }> = [];
    const laptopEvents: Array<{ event: string; data: Record<string, any> }> = [];

    const connectWs = async (
      token: string,
      bucket: Array<{ event: string; data: Record<string, any> }>,
    ) => {
      const ws = new WebSocket(wsUrl);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => {
          ws.send(JSON.stringify({ event: "auth", token }));
          resolve();
        });
        ws.addEventListener("error", () => reject(new Error("WS failed")));
      });
      ws.addEventListener("message", (ev) => {
        bucket.push(JSON.parse(String(ev.data)) as { event: string; data: Record<string, any> });
      });
      return ws;
    };

    phoneWs = await connectWs(phoneAuth.accessToken, phoneEvents);
    laptopWs = await connectWs(laptopAuth.accessToken, laptopEvents);
    await new Promise((r) => setTimeout(r, 80));

    const sendTargeted = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/notifications/send",
      {
        title: "Call",
        message: "Only Pixel Phone should ring",
        targetDeviceId: phoneTarget.id,
        senderTabId: "laptop-tab-1",
      },
      laptopAuth.accessToken,
    );
    assert.equal(sendTargeted.status, 200);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(
      phoneEvents.some(
        (e) =>
          e.event === "notification:alert" &&
          e.data.notification?.body === "Only Pixel Phone should ring",
      ),
      true,
    );
    assert.equal(
      laptopEvents.some((e) => e.event === "notification:alert"),
      false,
    );

    // Implicit deviceId on paired-device token resolves device preferences cleanly (200),
    // while explicit ?deviceId=missing still rejects with 404.
    const pairedSettings = await reqJson(
      srv.baseUrl,
      "GET",
      "/api/settings/notifications",
      undefined,
      laptopAuth.accessToken,
    );
    assert.equal(pairedSettings.status, 200);

    const explicitMissing = await reqJson(
      srv.baseUrl,
      "GET",
      "/api/settings/notifications?deviceId=stale-missing-device",
      undefined,
      owner.token,
    );
    assert.equal(explicitMissing.status, 404);
  } finally {
    phoneWs?.close();
    laptopWs?.close();
    await srv.close();
  }
});
