import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, isAbsolute, relative, resolve } from "node:path";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

async function sendStaticFile(
  res: ServerResponse,
  filePath: string,
  method: string,
  isAsset: boolean,
): Promise<boolean> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    const body = await readFile(filePath);

    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(body.byteLength));
    if (ext === ".html") {
      res.setHeader("Cache-Control", "no-cache");
    } else if (isAsset) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    } else {
      res.setHeader("Cache-Control", "public, max-age=3600");
    }
    res.end(method === "HEAD" ? undefined : body);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely serves built frontend assets from `distDir` for GET/HEAD requests,
 * with path-traversal protection and SPA index.html fallback.
 */
export async function tryServeStaticWeb(
  distDir: string,
  pathname: string,
  method: string,
  res: ServerResponse,
): Promise<boolean> {
  if (method !== "GET" && method !== "HEAD") return false;
  if (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/health/") ||
    pathname === "/ws"
  ) {
    return false;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes("\0")) return false;

  const root = resolve(distDir);
  const relPath = decoded.replace(/^\/+/, "");
  if (relPath === "") {
    return sendStaticFile(res, resolve(root, "index.html"), method, false);
  }

  const candidate = resolve(root, relPath);
  if (!isInsideRoot(root, candidate)) return false;

  const isAsset = relPath.startsWith("assets/");
  if (await sendStaticFile(res, candidate, method, isAsset)) {
    return true;
  }

  // Missing asset or file with extension should 404 rather than return HTML
  if (extname(relPath) !== "") return false;
  return sendStaticFile(res, resolve(root, "index.html"), method, false);
}
