import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createAppWithHub } from "../../api/src/app.ts";
import { loadConfig } from "../../api/src/config.ts";
import { createLogger } from "../../api/src/lib/logger.ts";
import { RecordingPushDispatcher } from "../../api/src/lib/push-dispatcher.ts";
import { KiglyStore } from "../../api/src/store/store.ts";
import {
  AndroidApiError,
  KiglyAndroidClient,
  parsePairingQrOrCode,
  type FcmWakeNotification,
} from "../src/lib/androidClient.ts";
import { InMemoryTokenStorage } from "../src/storage/secureStorage.ts";

async function startTestServer() {
  const config = loadConfig({ NODE_ENV: "test", API_PORT: "4000" });
  const store = new KiglyStore(null);
  await store.init();
  const pushDispatcher = new RecordingPushDispatcher();
  const logger = createLogger("error", true);
  const { server } = createAppWithHub({ config, store, pushDispatcher, logger });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    pushDispatcher,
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

test("parsePairingQrOrCode accepts 6-digit codes and kigly:// QR URIs", () => {
  assert.equal(parsePairingQrOrCode("729481"), "729481");
  assert.equal(parsePairingQrOrCode("kigly://pair?code=729481"), "729481");
  assert.equal(parsePairingQrOrCode("kigly://pair?code=bad"), null);
  assert.equal(parsePairingQrOrCode("123"), null);
});

test("Android client end-to-end: QR pair, FCM push wake (minimal payload), ack, and revocation wipe", async () => {
  const srv = await startTestServer();
  try {
    // 1. Register & login owner
    const reg = await reqJson(srv.baseUrl, "POST", "/api/auth/register", {
      displayName: "MobileOwner",
      email: "mobile@example.com",
      password: "kigly-android-test-pass-1",
    });
    await reqJson(srv.baseUrl, "POST", "/api/auth/verify-email", {
      token: reg.json.devVerificationToken,
    });
    const login = await reqJson(srv.baseUrl, "POST", "/api/auth/login", {
      email: "mobile@example.com",
      password: "kigly-android-test-pass-1",
    });
    const ownerToken = login.json.accessToken as string;

    // 2. Pair Android phone using QR URI
    const created = await reqJson(srv.baseUrl, "POST", "/api/pairing/create", {}, ownerToken);
    const storage = new InMemoryTokenStorage();
    const android = new KiglyAndroidClient(srv.baseUrl, storage);

    const redeemed = await android.redeemPairing(
      `kigly://pair?code=${created.json.pairingCode}`,
      "Pixel 9",
    );
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/pairing/approve",
      { pairingSessionId: redeemed.pairingSessionId },
      ownerToken,
    );
    const claimed = await android.claimPairing(redeemed.pairingSessionId, redeemed.claimSecret);
    assert.equal(claimed.status, "used");
    const androidDeviceId = (await storage.loadSession())!.device!.id;

    // 3. Register FCM push token
    const pushReg = await android.registerPushToken("fcm-token-sample-1234567890");
    assert.equal(pushReg.registered, true);

    // 4. Owner sends sensitive message while Android is offline -> minimal-payload FCM wake dispatched
    const conv = await reqJson(srv.baseUrl, "POST", "/api/conversations", {}, ownerToken);
    const convId = conv.json.conversation.id as string;
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "fcm-msg-1",
        textContent: "Sensitive private text must not enter FCM!",
      },
      ownerToken,
    );

    assert.equal(srv.pushDispatcher.sent.length, 1);
    const pushed = srv.pushDispatcher.sent[0]!;
    assert.equal(pushed.deviceId, androidDeviceId);
    assert.equal(pushed.payload.type, "kigly_wake");
    assert.equal(JSON.stringify(pushed.payload).includes("Sensitive private text"), false);

    // 5. Android handles FCM wake -> fetches securely, ACKs delivered, notifies
    const shown: FcmWakeNotification[] = [];
    const fetched = await android.handleFcmWakeEvent(
      pushed.payload as unknown as Record<string, unknown>,
      (n) => shown.push(n),
    );
    assert.equal(fetched.length, 1);
    assert.equal(shown.length, 1);
    assert.equal(shown[0]!.body, "Sensitive private text must not enter FCM!");

    // Server marks message delivered
    const msgs = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/conversations/${convId}/messages`,
      undefined,
      ownerToken,
    );
    assert.equal(msgs.json.messages[0].deliveryState, "delivered");

    // 6. Revoke Android device -> clears push token & wipes Android local storage on 401
    await reqJson(
      srv.baseUrl,
      "DELETE",
      `/api/devices/${androidDeviceId}`,
      undefined,
      ownerToken,
    );
    await assert.rejects(
      () => android.getMe(),
      (err: unknown) => err instanceof AndroidApiError && err.code === "DEVICE_REVOKED",
    );
    assert.equal(await storage.loadSession(), null);

    // Subsequent message does NOT dispatch push to revoked device
    await reqJson(
      srv.baseUrl,
      "POST",
      "/api/messages",
      {
        conversationId: convId,
        clientMessageId: "fcm-msg-2",
        textContent: "After revoke",
      },
      ownerToken,
    );
    assert.equal(srv.pushDispatcher.sent.length, 1);
  } finally {
    await srv.close();
  }
});
