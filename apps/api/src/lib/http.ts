import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiErrorBody } from "../../../../packages/shared/src/index.ts";

const MAX_JSON_BYTES = 64 * 1024; // 64 KiB cap prevents memory DoS on JSON routes

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export function applySecurityHeaders(res: ServerResponse, webOrigin: string, reqOrigin?: string): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");

  const allowedOrigins = new Set([webOrigin]);
  if (webOrigin === "http://localhost:5173") {
    allowedOrigins.add("http://127.0.0.1:5173");
  }
  if (reqOrigin && allowedOrigins.has(reqOrigin)) {
    res.setHeader("Access-Control-Allow-Origin", reqOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  }
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    total += buf.length;
    if (total > MAX_JSON_BYTES) {
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds 64 KiB limit.");
    }
    chunks.push(buf);
  }

  if (total === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(400, "INVALID_JSON_OBJECT", "Request body must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "INVALID_JSON", "Malformed JSON request body.");
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(payload);
}

export function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  requestId: string,
  retryable = false,
): void {
  const body: ApiErrorBody = {
    error: { code, message, retryable, requestId },
  };
  sendJson(res, status, body);
}

export function getClientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? "unknown";
}
