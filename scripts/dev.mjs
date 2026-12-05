/**
 * Single-command local launcher for KIGLY: starts both the Node API (port 4000)
 * and the Vite Web Dashboard (port 5173), forwarding signals cleanly.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const rootDir = resolve(import.meta.dirname, "..");
const apiEntry = resolve(rootDir, "apps/api/src/server.ts");
const viteEntry = resolve(rootDir, "node_modules/vite/bin/vite.js");
const webDir = resolve(rootDir, "apps/web");

const apiProc = spawn(process.execPath, [apiEntry], {
  cwd: rootDir,
  stdio: "inherit",
});

const webProc = spawn(process.execPath, [viteEntry], {
  cwd: webDir,
  stdio: "inherit",
});

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!apiProc.killed) apiProc.kill(signal);
  if (!webProc.killed) webProc.kill(signal);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

apiProc.on("exit", (code) => {
  if (!shuttingDown) {
    shutdown("SIGTERM");
    process.exit(code ?? 1);
  }
});

webProc.on("exit", (code) => {
  if (!shuttingDown) {
    shutdown("SIGTERM");
    process.exit(code ?? 1);
  }
});
