import { createHash } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { SOCKET_EVENTS } from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import type { Logger } from "../lib/logger.ts";
import { verifyTokenContext } from "../middleware/auth.ts";
import type { KiglyStore } from "../store/store.ts";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_WS_FRAME_BYTES = 64 * 1024;

interface WsClient {
  socket: Duplex;
  userId: string;
  deviceId: string | null;
  buffer: Buffer;
  authenticated: boolean;
  authTimer: NodeJS.Timeout | null;
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function tryDecodeWsFrame(
  buf: Buffer,
): { opcode: number; payload: Buffer; bytesConsumed: number } | null {
  if (buf.length < 2) return null;
  const first = buf[0]!;
  const second = buf[1]!;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let payloadLen = second & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buf.length < 4) return null;
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return null;
    const bigLen = buf.readBigUInt64BE(2);
    if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
      throw new Error("FRAME_TOO_LARGE");
    }
    payloadLen = Number(bigLen);
    offset = 10;
  }

  if (payloadLen > MAX_WS_FRAME_BYTES) {
    throw new Error("FRAME_TOO_LARGE");
  }

  const maskLen = masked ? 4 : 0;
  const totalLen = offset + maskLen + payloadLen;
  if (buf.length < totalLen) return null;

  let payload = Buffer.from(buf.subarray(offset + maskLen, totalLen));
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = payload[i]! ^ mask[i % 4]!;
    }
  }

  return { opcode, payload, bytesConsumed: totalLen };
}

/**
 * Lightweight, zero-dependency RFC 6455 WebSocket hub for real-time presence,
 * pairing approvals, message delivery, and immediate device revocation eviction.
 */
export class RealtimeHub {
  private readonly config: ApiConfig;
  private readonly store: KiglyStore;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly clients = new Set<WsClient>();
  private readonly userSockets = new Map<string, Set<WsClient>>();
  private readonly deviceSockets = new Map<string, Set<WsClient>>();

  constructor(
    config: ApiConfig,
    store: KiglyStore,
    logger: Logger,
    now: () => number = Date.now,
  ) {
    this.config = config;
    this.store = store;
    this.logger = logger;
    this.now = now;
  }

  attach(server: Server): void {
    server.on("upgrade", (req, socket) => {
      this.handleUpgrade(req, socket);
    });
  }

  isDeviceOnline(deviceId: string): boolean {
    const set = this.deviceSockets.get(deviceId);
    return set !== undefined && set.size > 0;
  }

  emitToUser(userId: string, event: string, data: unknown): void {
    const set = this.userSockets.get(userId);
    if (!set) return;
    const frame = encodeWsFrame(0x1, Buffer.from(JSON.stringify({ event, data }), "utf8"));
    for (const client of set) {
      if (!client.socket.destroyed) {
        client.socket.write(frame);
      }
    }
  }

  emitToDevice(deviceId: string, event: string, data: unknown): void {
    const set = this.deviceSockets.get(deviceId);
    if (!set) return;
    const frame = encodeWsFrame(0x1, Buffer.from(JSON.stringify({ event, data }), "utf8"));
    for (const client of set) {
      if (!client.socket.destroyed) {
        client.socket.write(frame);
      }
    }
  }

  emitToWebSessions(userId: string, event: string, data: unknown): void {
    const set = this.userSockets.get(userId);
    if (!set) return;
    const frame = encodeWsFrame(0x1, Buffer.from(JSON.stringify({ event, data }), "utf8"));
    for (const client of set) {
      if (client.deviceId === null && !client.socket.destroyed) {
        client.socket.write(frame);
      }
    }
  }

  disconnectDevice(deviceId: string, code = 4001, reason = "DEVICE_REVOKED"): void {
    const set = this.deviceSockets.get(deviceId);
    if (!set) return;
    this.emitToDevice(deviceId, SOCKET_EVENTS.deviceRevoked, { deviceId, reason });
    for (const client of Array.from(set)) {
      this.closeClient(client, code, reason);
    }
  }

  disconnectUser(userId: string, code = 4002, reason = "SESSION_REVOKED"): void {
    const set = this.userSockets.get(userId);
    if (!set) return;
    for (const client of Array.from(set)) {
      this.closeClient(client, code, reason);
    }
  }

  closeAll(): void {
    for (const client of Array.from(this.clients)) {
      this.closeClient(client, 1001, "SERVER_SHUTDOWN");
    }
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex): void {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const wsKey = req.headers["sec-websocket-key"];
    if (typeof wsKey !== "string" || wsKey.trim() === "") {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    // Check optional Authorization header (non-browser clients); browsers send an auth frame after upgrade.
    let initialAuth: { userId: string; deviceId: string | null } | null = null;
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string") {
      if (!authHeader.startsWith("Bearer ")) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      try {
        const ctx = verifyTokenContext(
          authHeader.slice("Bearer ".length).trim(),
          this.config,
          this.store,
          this.now(),
        );
        initialAuth = { userId: ctx.user.id, deviceId: ctx.deviceId };
      } catch {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    const acceptKey = createHash("sha1")
      .update(wsKey.trim() + WS_MAGIC_GUID, "utf8")
      .digest("base64");

    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${acceptKey}`,
        "\r\n",
      ].join("\r\n"),
    );

    const client: WsClient = {
      socket,
      userId: initialAuth?.userId ?? "",
      deviceId: initialAuth?.deviceId ?? null,
      buffer: Buffer.alloc(0),
      authenticated: initialAuth !== null,
      authTimer: null,
    };
    this.clients.add(client);

    if (client.authenticated) {
      this.registerAuthenticatedClient(client);
    } else {
      client.authTimer = setTimeout(() => {
        if (!client.authenticated) {
          this.closeClient(client, 4003, "AUTH_TIMEOUT");
        }
      }, 5000);
      client.authTimer.unref();
    }

    socket.on("data", (chunk: Buffer) => this.onData(client, chunk));
    socket.on("close", () => this.cleanupClient(client));
    socket.on("error", () => this.cleanupClient(client));
  }

  private registerAuthenticatedClient(client: WsClient): void {
    let uSet = this.userSockets.get(client.userId);
    if (!uSet) {
      uSet = new Set();
      this.userSockets.set(client.userId, uSet);
    }
    uSet.add(client);

    if (client.deviceId) {
      const wasOnline = this.isDeviceOnline(client.deviceId);
      let dSet = this.deviceSockets.get(client.deviceId);
      if (!dSet) {
        dSet = new Set();
        this.deviceSockets.set(client.deviceId, dSet);
      }
      dSet.add(client);

      const dev = this.store.findDeviceById(client.deviceId);
      if (dev) {
        dev.lastSeenAt = new Date(this.now()).toISOString();
        void this.store.updateDevice(dev).catch((err) => {
          this.logger.warn("failed updating device lastSeenAt", {
            deviceId: dev.id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }

      if (!wasOnline) {
        this.emitToUser(client.userId, SOCKET_EVENTS.deviceOnline, {
          deviceId: client.deviceId,
          lastSeenAt: new Date(this.now()).toISOString(),
        });
      }
    }
  }

  private onData(client: WsClient, chunk: Buffer): void {
    if (client.buffer.length + chunk.length > MAX_WS_FRAME_BYTES * 2) {
      this.closeClient(client, 1009, "FRAME_TOO_LARGE");
      return;
    }
    client.buffer = Buffer.concat([client.buffer, chunk]);

    while (true) {
      let frame: ReturnType<typeof tryDecodeWsFrame>;
      try {
        frame = tryDecodeWsFrame(client.buffer);
      } catch {
        this.closeClient(client, 1009, "FRAME_TOO_LARGE");
        return;
      }
      if (!frame) break;
      client.buffer = client.buffer.subarray(frame.bytesConsumed);

      if (frame.opcode === 0x8) {
        this.closeClient(client, 1000, "NORMAL_CLOSE");
        return;
      }
      if (frame.opcode === 0x9) {
        client.socket.write(encodeWsFrame(0xA, frame.payload));
        continue;
      }
      if (frame.opcode === 0x1) {
        this.handleTextFrame(client, frame.payload.toString("utf8"));
      }
    }
  }

  private handleTextFrame(client: WsClient, raw: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (!client.authenticated) {
      if (parsed.event === "auth" && typeof parsed.token === "string") {
        try {
          const ctx = verifyTokenContext(parsed.token, this.config, this.store, this.now());
          client.userId = ctx.user.id;
          client.deviceId = ctx.deviceId;
          client.authenticated = true;
          if (client.authTimer) {
            clearTimeout(client.authTimer);
            client.authTimer = null;
          }
          this.registerAuthenticatedClient(client);
          client.socket.write(
            encodeWsFrame(
              0x1,
              Buffer.from(
                JSON.stringify({ event: "auth:ok", data: { deviceId: client.deviceId } }),
                "utf8",
              ),
            ),
          );
        } catch {
          this.closeClient(client, 4001, "UNAUTHORIZED");
        }
      } else {
        this.closeClient(client, 4001, "AUTH_REQUIRED");
      }
      return;
    }

    if (parsed.event === "ping") {
      if (client.deviceId) {
        const dev = this.store.findDeviceById(client.deviceId);
        if (dev && dev.deviceStatus === "active") {
          dev.lastSeenAt = new Date(this.now()).toISOString();
          void this.store.updateDevice(dev).catch((err) => {
            this.logger.warn("failed updating device ping lastSeenAt", {
              deviceId: dev.id,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        }
      }
      client.socket.write(
        encodeWsFrame(0x1, Buffer.from(JSON.stringify({ event: "pong", data: {} }), "utf8")),
      );
    }
  }

  private closeClient(client: WsClient, code: number, reason: string): void {
    if (!client.socket.destroyed) {
      const reasonBuf = Buffer.from(reason, "utf8").subarray(0, 60);
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      try {
        client.socket.write(encodeWsFrame(0x8, payload));
      } catch {
        // socket already closing
      }
      client.socket.end();
    }
    this.cleanupClient(client);
  }

  private cleanupClient(client: WsClient): void {
    if (!this.clients.has(client)) return;
    this.clients.delete(client);
    if (client.authTimer) {
      clearTimeout(client.authTimer);
      client.authTimer = null;
    }
    if (!client.authenticated) return;

    const uSet = this.userSockets.get(client.userId);
    if (uSet) {
      uSet.delete(client);
      if (uSet.size === 0) this.userSockets.delete(client.userId);
    }

    if (client.deviceId) {
      const dSet = this.deviceSockets.get(client.deviceId);
      if (dSet) {
        dSet.delete(client);
        if (dSet.size === 0) {
          this.deviceSockets.delete(client.deviceId);
          const nowIso = new Date(this.now()).toISOString();
          const dev = this.store.findDeviceById(client.deviceId);
          if (dev) {
            dev.lastSeenAt = nowIso;
            void this.store.updateDevice(dev).catch((err) => {
              this.logger.warn("failed updating device offline lastSeenAt", {
                deviceId: dev.id,
                error: err instanceof Error ? err.message : String(err),
              });
            });
          }
          this.emitToUser(client.userId, SOCKET_EVENTS.deviceOffline, {
            deviceId: client.deviceId,
            lastSeenAt: nowIso,
          });
        }
      }
    }
  }
}
