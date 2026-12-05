import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../../api/src/app.ts";
import { loadConfig } from "../../api/src/config.ts";
import { createLogger } from "../../api/src/lib/logger.ts";
import { KiglyStore } from "../../api/src/store/store.ts";
import { ApiClientError, KiglyApiClient } from "../src/lib/api.ts";

test("KiglyApiClient invokes fetch unbound so browsers never throw Illegal invocation", async () => {
  const strictWindowFetch: typeof fetch = function (this: unknown) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    return Promise.resolve(
      new Response(JSON.stringify({ status: "ready", service: "kigly-api" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  };
  const client = new KiglyApiClient("", strictWindowFetch);
  const health = await client.getHealth();
  assert.equal(health.status, "ready");
});

test("KiglyApiClient end-to-end: register, verify, login, auto-refresh on 401, logoutAll", async () => {
  const config = loadConfig({ NODE_ENV: "test" });
  const store = new KiglyStore(null);
  await store.init();
  const server = createApp({ config, store, logger: createLogger("error", true) });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const api = new KiglyApiClient(`http://127.0.0.1:${port}`);

  try {
    const health = await api.getHealth();
    assert.equal(health.status, "ready");

    const reg = await api.register({
      displayName: "Nora",
      email: "nora@example.com",
      password: "nora-strong-password-1",
    });
    assert.ok(reg.devVerificationToken);

    await api.verifyEmail(reg.devVerificationToken);
    const session = await api.login({
      email: "nora@example.com",
      password: "nora-strong-password-1",
    });
    assert.equal(session.user.email, "nora@example.com");

    // Simulate expired/corrupted accessToken while refreshToken is valid -> single-flight auto refresh
    api.setSession({ ...session, accessToken: "corrupt.jwt.token" });
    const me = await api.getMe();
    assert.equal(me.user.displayName, "Nora");
    assert.notEqual(api.getSession()?.accessToken, "corrupt.jwt.token");

    await api.logoutAll();
    assert.equal(api.getSession(), null);

    await assert.rejects(
      () => api.getMe(),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );

    // Slice 2 client pairing flow end-to-end
    const ownerSession = await api.login({
      email: "nora@example.com",
      password: "nora-strong-password-1",
    });
    const created = await api.createPairingCode();
    const deviceClient = new KiglyApiClient(`http://127.0.0.1:${port}`);
    const redeemed = await deviceClient.redeemPairingCode({
      code: created.pairingCode,
      deviceName: "Nora Browser 2",
      platform: "web",
    });

    await api.approvePairing(redeemed.pairingSessionId);
    const claimed = await deviceClient.claimPairing(
      redeemed.pairingSessionId,
      redeemed.claimSecret,
    );
    assert.equal(claimed.status, "used");
    if (claimed.status === "used") {
      const devices = await api.listDevices();
      assert.equal(devices.devices.length, 1);

      // Slice 3 client messaging & offline sync end-to-end
      const conv = await api.createConversation();
      const sent = await api.sendMessage({
        conversationId: conv.conversation.id,
        clientMessageId: "web-client-msg-1",
        textContent: "Hello from web client test!",
      });
      assert.equal(sent.message.deliveryState, "sent");

      const pending = await deviceClient.listPendingMessages();
      assert.equal(pending.messages.length, 1);
      await deviceClient.ackDelivered(pending.messages[0]!.id);

      const history = await api.listMessages(conv.conversation.id);
      assert.equal(history.messages[0]?.deliveryState, "delivered");

      // Slice 4 client private image upload + authorized download end-to-end
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const upAuth = await api.requestUploadAuthorisation({
        conversationId: conv.conversation.id,
        fileName: "flower.png",
        mimeType: "image/png",
        fileSize: pngBytes.byteLength,
      });
      await api.uploadAttachmentBytes(upAuth.uploadUrl, pngBytes, "image/png");
      const completed = await api.completeAttachmentUpload({
        attachmentId: upAuth.attachmentId,
        clientMessageId: "web-client-img-1",
        caption: "Flower",
      });
      assert.equal(completed.attachment.status, "active");

      const dl = await deviceClient.getAttachmentDownloadUrl(upAuth.attachmentId);
      const dlFetch = await fetch(dl.downloadUrl);
      assert.equal(dlFetch.status, 200);
      assert.deepEqual(new Uint8Array(await dlFetch.arrayBuffer()), pngBytes);

      // Slice 6 notification settings, account preferences, and export end-to-end
      const notifUpdated = await api.updateNotificationSettings({
        showPreview: false,
        quietHours: { enabled: true, startLocalTime: "22:00", endLocalTime: "07:00" },
      });
      assert.equal(notifUpdated.settings.showPreview, false);
      const prefUpdated = await api.updateAccountPreferences({
        retentionPolicy: "30d",
        readReceiptsEnabled: false,
      });
      assert.equal(prefUpdated.user.retentionPolicy, "30d");
      const exported = await api.exportAccountData();
      assert.ok(Array.isArray(exported.export.messages));

      await api.revokeDevice(claimed.device!.id);
      await assert.rejects(
        () => deviceClient.getMe(),
        (err: unknown) => err instanceof ApiClientError && err.status === 401,
      );
    }
    api.setSession(ownerSession);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
