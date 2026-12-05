import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS } from "../../../packages/shared/src/index.ts";
import { createAppWithHub } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/lib/logger.ts";
import { purgeOrphanPendingAttachments } from "../src/routes/attachments.ts";
import { PrivateObjectStorage } from "../src/storage/object-storage.ts";
import { KiglyStore } from "../src/store/store.ts";

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

async function startTestServer() {
  const config = loadConfig({ NODE_ENV: "test", API_PORT: "4000" });
  const store = new KiglyStore(null);
  await store.init();
  const objectStorage = new PrivateObjectStorage(null);
  const logger = createLogger("error", true);
  let fakeNow = Date.now();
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
    store,
    objectStorage,
    advanceTime: (ms: number) => {
      fakeNow += ms;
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

async function createVerifiedUser(baseUrl: string, email: string, displayName: string) {
  const reg = await reqJson(baseUrl, "POST", "/api/auth/register", {
    displayName,
    email,
    password: "kigly-img-test-password-1",
  });
  await reqJson(baseUrl, "POST", "/api/auth/verify-email", {
    token: reg.json.devVerificationToken,
  });
  const login = await reqJson(baseUrl, "POST", "/api/auth/login", {
    email,
    password: "kigly-img-test-password-1",
  });
  return {
    id: login.json.user.id as string,
    token: login.json.accessToken as string,
  };
}

test("image upload, magic-byte validation, authorized signed download, IDOR, and deletion", async () => {
  const srv = await startTestServer();
  try {
    const alice = await createVerifiedUser(srv.baseUrl, "alice-img@example.com", "Alice");
    const bob = await createVerifiedUser(srv.baseUrl, "bob-img@example.com", "Bob");
    const eve = await createVerifiedUser(srv.baseUrl, "eve-img@example.com", "Eve");

    // Connect Alice & Bob via contact invite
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
    const convRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/conversations",
      { recipientUserId: bob.id },
      alice.token,
    );
    const convId = convRes.json.conversation.id as string;

    // 1. Upload authorisation
    const authRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: convId,
        fileName: "../../evil-path/sunset.png",
        mimeType: "image/png",
        fileSize: VALID_PNG.byteLength,
      },
      alice.token,
    );
    assert.equal(authRes.status, 201);
    const attachmentId = authRes.json.attachmentId as string;

    // 2. Upload binary bytes
    const putRes = await fetch(`${srv.baseUrl}${authRes.json.uploadUrl}`, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: VALID_PNG,
    });
    assert.equal(putRes.status, 200);

    // 3. Complete upload + attach to message
    const compRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/complete",
      {
        attachmentId,
        clientMessageId: "img-msg-001",
        caption: "Look at this!",
      },
      alice.token,
    );
    assert.equal(compRes.status, 200);
    assert.equal(compRes.json.attachment.status, "active");
    assert.equal(compRes.json.attachment.originalFileName, "sunset.png");
    assert.equal(compRes.json.message.messageType, "image");

    // 4. Bob requests signed download URL and downloads bytes
    const dlAuth = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/attachments/${attachmentId}/download-authorisation`,
      undefined,
      bob.token,
    );
    assert.equal(dlAuth.status, 200);

    const dlRes = await fetch(`${srv.baseUrl}${dlAuth.json.downloadUrl}`);
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get("content-type"), "image/png");
    assert.equal(dlRes.headers.get("x-content-type-options"), "nosniff");
    const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
    assert.deepEqual(dlBytes, VALID_PNG);

    // 5. Tampered or expired signed download URL fails
    const tamperedRes = await fetch(`${srv.baseUrl}${dlAuth.json.downloadUrl}x`);
    assert.equal(tamperedRes.status, 401);

    srv.advanceTime(125_000);
    const expiredRes = await fetch(`${srv.baseUrl}${dlAuth.json.downloadUrl}`);
    assert.equal(expiredRes.status, 401);

    // 6. Eve (outsider) cannot get download authorisation (IDOR)
    const eveAuth = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/attachments/${attachmentId}/download-authorisation`,
      undefined,
      eve.token,
    );
    assert.equal(eveAuth.status, 404);

    // Bob cannot delete Alice's attachment; Alice can
    const bobDel = await reqJson(
      srv.baseUrl,
      "DELETE",
      `/api/attachments/${attachmentId}`,
      undefined,
      bob.token,
    );
    assert.equal(bobDel.status, 404);

    const aliceDel = await reqJson(
      srv.baseUrl,
      "DELETE",
      `/api/attachments/${attachmentId}`,
      undefined,
      alice.token,
    );
    assert.equal(aliceDel.status, 200);

    // Subsequent download auth fails after deletion
    const afterDel = await reqJson(
      srv.baseUrl,
      "GET",
      `/api/attachments/${attachmentId}/download-authorisation`,
      undefined,
      bob.token,
    );
    assert.equal(afterDel.status, 404);
  } finally {
    await srv.close();
  }
});

test("rejects spoofed executable, unsupported MIME, and oversized uploads, and purges orphans", async () => {
  const srv = await startTestServer();
  try {
    const owner = await createVerifiedUser(srv.baseUrl, "sec-img@example.com", "Sec");
    const convRes = await reqJson(srv.baseUrl, "POST", "/api/conversations", {}, owner.token);
    const convId = convRes.json.conversation.id as string;

    // Unsupported MIME type (SVG XSS risk) rejected
    const svgRes = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: convId,
        fileName: "icon.svg",
        mimeType: "image/svg+xml",
        fileSize: 200,
      },
      owner.token,
    );
    assert.equal(svgRes.status, 400);

    // Oversized declared fileSize (>10 MiB) rejected
    const bigDecl = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: convId,
        fileName: "huge.jpg",
        mimeType: "image/jpeg",
        fileSize: LIMITS.maxImageBytes + 1,
      },
      owner.token,
    );
    assert.equal(bigDecl.status, 413);

    // Spoofed executable disguised as JPEG is rejected & deleted on /complete
    const spoofAuth = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: convId,
        fileName: "innocent.jpg",
        mimeType: "image/jpeg",
        fileSize: 16,
      },
      owner.token,
    );
    const fakeExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    await fetch(`${srv.baseUrl}${spoofAuth.json.uploadUrl}`, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: fakeExe,
    });
    const spoofComplete = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/complete",
      { attachmentId: spoofAuth.json.attachmentId },
      owner.token,
    );
    assert.equal(spoofComplete.status, 400);
    assert.equal(spoofComplete.json.error.code, "UNSUPPORTED_IMAGE_CONTENT");

    const att = srv.store.findAttachmentById(spoofAuth.json.attachmentId)!;
    assert.equal(att.status, "rejected");
    assert.equal(await srv.objectStorage.statObject(att.storageObjectKey), null);

    // Orphan pending upload cleanup removes stale pending blobs
    const orphanAuth = await reqJson(
      srv.baseUrl,
      "POST",
      "/api/attachments/upload-authorisation",
      {
        conversationId: convId,
        fileName: "abandoned.jpg",
        mimeType: "image/jpeg",
        fileSize: VALID_JPEG.byteLength,
      },
      owner.token,
    );
    await fetch(`${srv.baseUrl}${orphanAuth.json.uploadUrl}`, {
      method: "PUT",
      body: VALID_JPEG,
    });

    const purged = await purgeOrphanPendingAttachments(
      srv.store,
      srv.objectStorage,
      Date.now() + 20 * 60 * 1000,
    );
    assert.equal(purged, 1);
  } finally {
    await srv.close();
  }
});

test("PrivateObjectStorage blocks path traversal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kigly-blobs-"));
  try {
    const storage = new PrivateObjectStorage(dir);
    await assert.rejects(
      () => storage.putBytes("../../outside.txt", new Uint8Array([1, 2, 3])),
      /PATH_TRAVERSAL_BLOCKED/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
