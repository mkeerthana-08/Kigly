/**
 * Single-server launcher for KIGLY: serves both the built Web Dashboard
 * (`apps/web/dist`) and the REST + WebSocket API from one Node.js process and port.
 */
import { existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";

const rootDir = resolve(import.meta.dirname, "..");
const webDir = resolve(rootDir, "apps/web");
const webDistDir = resolve(webDir, "dist");
const indexHtml = resolve(webDistDir, "index.html");
const apiEntry = resolve(rootDir, "apps/api/src/server.ts");

if (!existsSync(indexHtml)) {
  const viteBin = resolve(rootDir, "node_modules/vite/bin/vite.js");
  const build = spawnSync(process.execPath, [viteBin, "build"], {
    cwd: webDir,
    stdio: "inherit",
  });
  if (build.status !== 0) {
    process.exit(build.status ?? 1);
  }
}

const serverProc = spawn(process.execPath, [apiEntry], {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    WEB_DIST_DIR: process.env.WEB_DIST_DIR ?? webDistDir,
  },
});

const forwardSignal = (signal) => {
  if (!serverProc.killed) serverProc.kill(signal);
};

process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

serverProc.on("exit", (code) => {
  process.exit(code ?? 0);
});
