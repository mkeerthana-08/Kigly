import type { IncomingMessage, ServerResponse } from "node:http";
import {
  SOCKET_EVENTS,
  type ContactRecord,
} from "../../../../packages/shared/src/index.ts";
import type { ApiConfig } from "../config.ts";
import { generateId, generateOpaqueToken, sha256Hex } from "../lib/crypto.ts";
import { HttpError, getClientIp, readJsonBody, sendJson } from "../lib/http.ts";
import type { SlidingWindowRateLimiter } from "../lib/rate-limiter.ts";
import { requireAuth } from "../middleware/auth.ts";
import type { RealtimeHub } from "../realtime/ws-hub.ts";
import type { KiglyStore, StoredContactConnection } from "../store/store.ts";

export interface ContactRouteDeps {
  config: ApiConfig;
  store: KiglyStore;
  limiter: SlidingWindowRateLimiter;
  hub: RealtimeHub;
  now?: () => number;
}

function toContactRecord(
  conn: StoredContactConnection,
  viewerUserId: string,
  store: KiglyStore,
): ContactRecord {
  const isOutgoing = conn.requesterUserId === viewerUserId;
  const peerUserId = isOutgoing ? conn.recipientUserId : conn.requesterUserId;
  const peer = store.findUserById(peerUserId);
  return {
    id: conn.id,
    peerUserId,
    peerDisplayName: peer?.displayName ?? "Former User",
    peerEmail: peer?.email ?? "",
    nickname: conn.nicknamesByUserId[viewerUserId] ?? null,
    status: conn.status,
    direction: isOutgoing ? "outgoing" : "incoming",
    createdAt: conn.createdAt,
    updatedAt: conn.updatedAt,
  };
}

export async function handleCreateContactInvite(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const verdict = deps.limiter.check(`contact:invite:${user.id}`, 10, 60_000, nowMs);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    throw new HttpError(429, "RATE_LIMITED", "Too many contact invites.", true);
  }

  const inviteCode = `KIGLY-${generateOpaqueToken(6).toUpperCase()}`;
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

  const invite = await deps.store.createContactInvite({
    id: generateId(),
    inviterUserId: user.id,
    inviteCodeHash: sha256Hex(inviteCode),
    expiresAt,
    usedAt: null,
    usedByUserId: null,
    createdAt: nowIso,
  });

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "contact.invite_created",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { inviteId: invite.id },
    createdAt: nowIso,
  });

  sendJson(res, 201, {
    inviteId: invite.id,
    inviteCode,
    expiresAt,
  });
}

export async function handleRedeemContactInvite(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const verdict = deps.limiter.check(`contact:redeem:${user.id}`, 10, 60_000, nowMs);
  if (!verdict.allowed) {
    res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
    throw new HttpError(429, "RATE_LIMITED", "Too many invite attempts.", true);
  }

  const body = await readJsonBody(req);
  if (typeof body.inviteCode !== "string" || body.inviteCode.trim().length < 6) {
    throw new HttpError(400, "INVALID_INVITE_CODE", "Valid inviteCode is required.");
  }

  const normalizedCode = body.inviteCode.trim().toUpperCase();
  if (/^\d{6}$/.test(normalizedCode)) {
    throw new HttpError(
      400,
      "PAIRING_CODE_IN_CONTACTS",
      "That is a 6-digit device pairing code. Open Sign In → 'Connect a device' on your phone/other device instead, or enter a KIGLY-... contact invite code here.",
    );
  }

  const invite = deps.store.findContactInviteByHash(sha256Hex(normalizedCode));
  if (!invite) {
    throw new HttpError(404, "INVITE_NOT_FOUND", "Invitation code is invalid.");
  }
  if (invite.usedAt !== null) {
    throw new HttpError(409, "INVITE_ALREADY_USED", "Invitation code has already been used.");
  }
  if (Date.parse(invite.expiresAt) <= nowMs) {
    throw new HttpError(410, "INVITE_EXPIRED", "Invitation code has expired.");
  }
  if (invite.inviterUserId === user.id) {
    throw new HttpError(400, "CANNOT_INVITE_SELF", "You cannot add yourself as a contact.");
  }

  const existing = deps.store.findContactBetween(user.id, invite.inviterUserId);
  if (existing?.status === "blocked") {
    throw new HttpError(403, "CONTACT_BLOCKED", "This connection is blocked.");
  }

  const nowIso = new Date(nowMs).toISOString();
  invite.usedAt = nowIso;
  invite.usedByUserId = user.id;
  await deps.store.updateContactInvite(invite);

  const conn: StoredContactConnection = existing
    ? {
        ...existing,
        requesterUserId: user.id,
        recipientUserId: invite.inviterUserId,
        status: existing.status === "accepted" ? "accepted" : "pending",
        updatedAt: nowIso,
      }
    : {
        id: generateId(),
        requesterUserId: user.id,
        recipientUserId: invite.inviterUserId,
        status: "pending",
        blockedByUserId: null,
        nicknamesByUserId: {},
        createdAt: nowIso,
        updatedAt: nowIso,
      };
  await deps.store.upsertContactConnection(conn);

  if (conn.status === "pending") {
    deps.hub.emitToUser(invite.inviterUserId, SOCKET_EVENTS.contactRequested, {
      contact: toContactRecord(conn, invite.inviterUserId, deps.store),
    });
  }

  sendJson(res, 200, {
    contact: toContactRecord(conn, user.id, deps.store),
  });
}

export async function handleListContacts(
  req: IncomingMessage,
  res: ServerResponse,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const contacts = deps.store
    .listUserContacts(user.id)
    .map((c) => toContactRecord(c, user.id, deps.store));
  sendJson(res, 200, { contacts });
}

export async function handleAcceptContact(
  req: IncomingMessage,
  res: ServerResponse,
  contactId: string,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user, deviceId } = requireAuth(req, deps.config, deps.store, nowMs);
  const conn = deps.store.findContactById(contactId);
  if (!conn || (conn.requesterUserId !== user.id && conn.recipientUserId !== user.id)) {
    throw new HttpError(404, "CONTACT_NOT_FOUND", "Contact request not found.");
  }
  if (conn.recipientUserId !== user.id) {
    throw new HttpError(403, "FORBIDDEN", "Only the recipient can accept this request.");
  }
  if (conn.status === "blocked") {
    throw new HttpError(403, "CONTACT_BLOCKED", "Blocked contact cannot be accepted.");
  }

  const nowIso = new Date(nowMs).toISOString();
  conn.status = "accepted";
  conn.updatedAt = nowIso;
  await deps.store.upsertContactConnection(conn);

  await deps.store.appendAuditLog({
    id: generateId(),
    userId: user.id,
    actorDeviceId: deviceId,
    action: "contact.accepted",
    ipHash: sha256Hex(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "unknown").slice(0, 120),
    metadata: { contactId: conn.id },
    createdAt: nowIso,
  });

  sendJson(res, 200, { contact: toContactRecord(conn, user.id, deps.store) });
}

export async function handleRejectContact(
  req: IncomingMessage,
  res: ServerResponse,
  contactId: string,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conn = deps.store.findContactById(contactId);
  if (!conn || conn.recipientUserId !== user.id) {
    throw new HttpError(404, "CONTACT_NOT_FOUND", "Contact request not found.");
  }
  conn.status = "rejected";
  conn.updatedAt = new Date(nowMs).toISOString();
  await deps.store.upsertContactConnection(conn);
  sendJson(res, 200, { contact: toContactRecord(conn, user.id, deps.store) });
}

export async function handleBlockContact(
  req: IncomingMessage,
  res: ServerResponse,
  contactId: string,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conn = deps.store.findContactById(contactId);
  if (!conn || (conn.requesterUserId !== user.id && conn.recipientUserId !== user.id)) {
    throw new HttpError(404, "CONTACT_NOT_FOUND", "Contact not found.");
  }
  conn.status = "blocked";
  conn.blockedByUserId = user.id;
  conn.updatedAt = new Date(nowMs).toISOString();
  await deps.store.upsertContactConnection(conn);
  sendJson(res, 200, { contact: toContactRecord(conn, user.id, deps.store) });
}

export async function handleUpdateContactNickname(
  req: IncomingMessage,
  res: ServerResponse,
  contactId: string,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conn = deps.store.findContactById(contactId);
  if (!conn || (conn.requesterUserId !== user.id && conn.recipientUserId !== user.id)) {
    throw new HttpError(404, "CONTACT_NOT_FOUND", "Contact not found.");
  }
  const body = await readJsonBody(req);
  if (typeof body.nickname !== "string" || body.nickname.trim().length > 64) {
    throw new HttpError(400, "INVALID_NICKNAME", "Nickname must be a string up to 64 characters.");
  }
  const clean = body.nickname.trim();
  if (clean) {
    conn.nicknamesByUserId[user.id] = clean;
  } else {
    delete conn.nicknamesByUserId[user.id];
  }
  conn.updatedAt = new Date(nowMs).toISOString();
  await deps.store.upsertContactConnection(conn);
  sendJson(res, 200, { contact: toContactRecord(conn, user.id, deps.store) });
}

export async function handleRemoveContact(
  req: IncomingMessage,
  res: ServerResponse,
  contactId: string,
  deps: ContactRouteDeps,
): Promise<void> {
  const nowMs = (deps.now ?? Date.now)();
  const { user } = requireAuth(req, deps.config, deps.store, nowMs);
  const conn = deps.store.findContactById(contactId);
  if (!conn || (conn.requesterUserId !== user.id && conn.recipientUserId !== user.id)) {
    throw new HttpError(404, "CONTACT_NOT_FOUND", "Contact not found.");
  }
  await deps.store.removeContactConnection(conn.id);
  sendJson(res, 200, { removed: true });
}
