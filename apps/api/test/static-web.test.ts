import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createLogger } from "../src/lib/logger.ts";
import { KiglyStore } from "../src/store/store.ts";

test("single-server mode serves built SPA assets, health check, and blocks traversal", async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), "kigly-static-"));
  const distDir = join(tempRoot, "dist");
  const assetsDir = join(distDir, "assets");
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(distDir, "index.html"), "<!doctype html><html><body>KIGLY</body></html>");
  writeFileSync(join(distDir, "manifest.webmanifest"), JSON.stringify({ name: "KIGLY" }));
  writeFileSync(join(assetsDir, "app.js"), "console.log('kigly');");
  writeFileSync(join(tempRoot, "secret.txt"), "top-secret");

  const config = {
    ...loadConfig({ NODE_ENV: "test" }),
    webDistDir: distDir,
  };
  const store = new KiglyStore(null);
  await store.init();
  const server = createApp({ config, store, logger: createLogger("error") });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await homeRes.text(), /KIGLY/);

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.match(manifestRes.headers.get("content-type") ?? "", /application\/manifest\+json/);

    const assetRes = await fetch(`${baseUrl}/assets/app.js`);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.headers.get("content-type") ?? "", /javascript/);
    assert.match(assetRes.headers.get("cache-control") ?? "", /immutable/);

    const spaRes = await fetch(`${baseUrl}/chats`);
    assert.equal(spaRes.status, 200);
    assert.match(await spaRes.text(), /KIGLY/);

    const missingAssetRes = await fetch(`${baseUrl}/assets/missing.js`);
    assert.equal(missingAssetRes.status, 404);

    const traversalRes = await fetch(`${baseUrl}/%2e%2e/secret.txt`);
    assert.equal(traversalRes.status, 404);

    const readyRes = await fetch(`${baseUrl}/health/ready`);
    assert.equal(readyRes.status, 200);
    assert.deepEqual(await readyRes.json(), { status: "ready", service: "kigly-api" });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
