import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  AllowedImageMime,
  AttachmentRecord,
  ConversationRecord,
  DeliveryReceiptRecord,
  DevicePlatform,
  DeviceRecord,
  DeviceStatus,
  MessageRecord,
  NotificationHistoryItem,
  NotificationPreferenceRecord,
  PairingSessionSummary,
  PairingStatus,
  RetentionPolicy,
  UserProfile,
} from "../../../../packages/shared/src/index.ts";

export interface StoredUser {
  id: string;
  username?: string;
  displayName: string;
  email: string;
  passwordHash: string;
  emailVerified: boolean;
  retentionPolicy: RetentionPolicy;
  readReceiptsEnabled: boolean;
  accountStatus: "active" | "deleted";
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDevice {
  id: string;
  userId: string;
  deviceName: string;
  platform: DevicePlatform;
  deviceType: string;
  deviceStatus: DeviceStatus;
  pushToken?: string | null;
  lastSeenAt: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface StoredPairingSession {
  id: string;
  createdByUserId: string;
  pairingCodeHash: string;
  claimSecretHash: string | null;
  expiresAt: string;
  requestingDeviceName: string | null;
  requestingPlatform: DevicePlatform | null;
  requestingDeviceType: string | null;
  approvedAt: string | null;
  usedAt: string | null;
  issuedDeviceId: string | null;
  status: PairingStatus;
  createdAt: string;
}

export interface StoredContactInvite {
  id: string;
  inviterUserId: string;
  inviteCodeHash: string;
  expiresAt: string;
  usedAt: string | null;
  usedByUserId: string | null;
  createdAt: string;
}

export interface StoredContactConnection {
  id: string;
  requesterUserId: string;
  recipientUserId: string;
  status: "pending" | "accepted" | "rejected" | "blocked";
  blockedByUserId: string | null;
  nicknamesByUserId: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface StoredConversation extends ConversationRecord {}

export interface StoredMessage extends MessageRecord {}

export interface StoredDeliveryReceipt extends DeliveryReceiptRecord {}

export interface StoredAttachment extends AttachmentRecord {
  storageObjectKey: string;
  declaredMimeType: AllowedImageMime;
}

export interface StoredNotificationPreference extends NotificationPreferenceRecord {}
export interface StoredNotificationHistory extends NotificationHistoryItem {}

export interface StoredActionToken {
  id: string;
  userId: string;
  kind: "verify_email" | "reset_password";
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface StoredRefreshToken {
  id: string;
  userId: string;
  deviceId: string | null;
  familyId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  replacedById: string | null;
  createdAt: string;
}

export interface StoredAuditLog {
  id: string;
  userId: string;
  actorDeviceId: string | null;
  action: string;
  ipHash: string;
  userAgent: string;
  metadata: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface StoredVapidKeys {
  publicKey: string;
  privateKeyPem: string;
}

export interface StoredWebPushSubscription {
  id: string;
  userId: string;
  deviceId: string | null;
  deviceLabel?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
  updatedAt: string;
}

interface PersistedSnapshot {
  schemaVersion: 6 | 7;
  users: StoredUser[];
  devices: StoredDevice[];
  pairingSessions: StoredPairingSession[];
  contactInvites: StoredContactInvite[];
  contacts: StoredContactConnection[];
  conversations: StoredConversation[];
  messages: StoredMessage[];
  deliveryReceipts: StoredDeliveryReceipt[];
  attachments: StoredAttachment[];
  notificationPreferences: StoredNotificationPreference[];
  notificationHistory: StoredNotificationHistory[];
  actionTokens: StoredActionToken[];
  refreshTokens: StoredRefreshToken[];
  auditLogs: StoredAuditLog[];
  vapidKeys?: StoredVapidKeys | null;
  webPushSubscriptions?: StoredWebPushSubscription[];
}

export function toPublicUser(u: StoredUser): UserProfile {
  return {
    id: u.id,
    ...(u.username ? { username: u.username } : {}),
    displayName: u.displayName,
    email: u.email,
    emailVerified: u.emailVerified,
    retentionPolicy: u.retentionPolicy,
    readReceiptsEnabled: u.readReceiptsEnabled,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export function toPublicDevice(d: StoredDevice, isOnline: boolean): DeviceRecord {
  return {
    id: d.id,
    userId: d.userId,
    deviceName: d.deviceName,
    platform: d.platform,
    deviceType: d.deviceType,
    deviceStatus: d.deviceStatus,
    isOnline,
    lastSeenAt: d.lastSeenAt,
    createdAt: d.createdAt,
    revokedAt: d.revokedAt,
  };
}

export function toPublicPairingSummary(p: StoredPairingSession): PairingSessionSummary {
  return {
    id: p.id,
    status: p.status,
    expiresAt: p.expiresAt,
    requestingDeviceName: p.requestingDeviceName,
    requestingPlatform: p.requestingPlatform,
    createdAt: p.createdAt,
  };
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function idempotencyKey(conversationId: string, senderUserId: string, clientMessageId: string): string {
  return `${conversationId}:${senderUserId}:${clientMessageId}`;
}

/**
 * Thread-safe, atomic file-persisted (or pure in-memory) store.
 * Schema v3 adds Contacts, Conversations, Messages (with unique idempotency index),
 * and per-device DeliveryReceipts while migrating v1/v2 snapshots automatically.
 */
export class KiglyStore {
  private users = new Map<string, StoredUser>();
  private emailIndex = new Map<string, string>();
  private usernameIndex = new Map<string, string>();
  private devices = new Map<string, StoredDevice>();
  private pairingSessions = new Map<string, StoredPairingSession>();
  private pairingCodeHashIndex = new Map<string, string>();
  private contactInvites = new Map<string, StoredContactInvite>();
  private contactInviteHashIndex = new Map<string, string>();
  private contacts = new Map<string, StoredContactConnection>();
  private contactPairIndex = new Map<string, string>();
  private conversations = new Map<string, StoredConversation>();
  private messages = new Map<string, StoredMessage>();
  private messageIdempotencyIndex = new Map<string, string>();
  private deliveryReceipts = new Map<string, StoredDeliveryReceipt>();
  private attachments = new Map<string, StoredAttachment>();
  private notificationPreferences = new Map<string, StoredNotificationPreference>();
  private notificationHistory: StoredNotificationHistory[] = [];
  private actionTokens = new Map<string, StoredActionToken>();
  private actionTokenHashIndex = new Map<string, string>();
  private refreshTokens = new Map<string, StoredRefreshToken>();
  private refreshTokenHashIndex = new Map<string, string>();
  private auditLogs: StoredAuditLog[] = [];
  private vapidKeys: StoredVapidKeys | null = null;
  private webPushSubscriptions: StoredWebPushSubscription[] = [];
  private writeChain: Promise<void> = Promise.resolve();
  private readonly filePath: string | null;

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
  }

  async init(): Promise<void> {
    if (!this.filePath) {
      return;
    }
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedSnapshot> & { schemaVersion?: number };
      const version: number | undefined = parsed.schemaVersion;
      if (
        version !== 1 &&
        version !== 2 &&
        version !== 3 &&
        version !== 4 &&
        version !== 5 &&
        version !== 6 &&
        version !== 7
      ) {
        throw new Error(`Unsupported store schemaVersion: ${String(version)}`);
      }
      for (const u of parsed.users ?? []) {
        this.users.set(u.id, u);
        if (u.accountStatus === "active") {
          if (u.email) this.emailIndex.set(u.email.toLowerCase(), u.id);
          if (u.username) this.usernameIndex.set(u.username.toLowerCase(), u.id);
        }
      }
      for (const d of parsed.devices ?? []) this.devices.set(d.id, d);
      for (const p of parsed.pairingSessions ?? []) {
        this.pairingSessions.set(p.id, p);
        this.pairingCodeHashIndex.set(p.pairingCodeHash, p.id);
      }
      for (const ci of parsed.contactInvites ?? []) {
        this.contactInvites.set(ci.id, ci);
        this.contactInviteHashIndex.set(ci.inviteCodeHash, ci.id);
      }
      for (const c of parsed.contacts ?? []) {
        this.contacts.set(c.id, c);
        this.contactPairIndex.set(pairKey(c.requesterUserId, c.recipientUserId), c.id);
      }
      for (const conv of parsed.conversations ?? []) this.conversations.set(conv.id, conv);
      for (const m of parsed.messages ?? []) {
        this.messages.set(m.id, m);
        this.messageIdempotencyIndex.set(
          idempotencyKey(m.conversationId, m.senderUserId, m.clientMessageId),
          m.id,
        );
      }
      for (const dr of parsed.deliveryReceipts ?? []) this.deliveryReceipts.set(dr.id, dr);
      for (const att of parsed.attachments ?? []) this.attachments.set(att.id, att);
      for (const np of parsed.notificationPreferences ?? []) {
        this.notificationPreferences.set(`${np.userId}:${np.deviceId ?? "global"}`, np);
      }
      this.notificationHistory = parsed.notificationHistory ?? [];
      for (const t of parsed.actionTokens ?? []) {
        this.actionTokens.set(t.id, t);
        this.actionTokenHashIndex.set(t.tokenHash, t.id);
      }
      for (const r of parsed.refreshTokens ?? []) {
        this.refreshTokens.set(r.id, r);
        this.refreshTokenHashIndex.set(r.tokenHash, r.id);
      }
      this.auditLogs = parsed.auditLogs ?? [];
      this.vapidKeys = parsed.vapidKeys ?? null;
      this.webPushSubscriptions = parsed.webPushSubscriptions ?? [];
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        throw err;
      }
      await this.flush();
    }
  }

  private flush(): Promise<void> {
    if (!this.filePath) {
      return Promise.resolve();
    }
    const targetPath = this.filePath;
    this.writeChain = this.writeChain.then(async () => {
      const snapshot: PersistedSnapshot = {
        schemaVersion: 7,
        users: Array.from(this.users.values()),
        devices: Array.from(this.devices.values()),
        pairingSessions: Array.from(this.pairingSessions.values()),
        contactInvites: Array.from(this.contactInvites.values()),
        contacts: Array.from(this.contacts.values()),
        conversations: Array.from(this.conversations.values()),
        messages: Array.from(this.messages.values()),
        deliveryReceipts: Array.from(this.deliveryReceipts.values()),
        attachments: Array.from(this.attachments.values()),
        notificationPreferences: Array.from(this.notificationPreferences.values()),
        notificationHistory: this.notificationHistory,
        actionTokens: Array.from(this.actionTokens.values()),
        refreshTokens: Array.from(this.refreshTokens.values()),
        auditLogs: this.auditLogs,
        vapidKeys: this.vapidKeys,
        webPushSubscriptions: this.webPushSubscriptions,
      };
      const tmpPath = `${targetPath}.${process.pid}.tmp`;
      await writeFile(tmpPath, JSON.stringify(snapshot, null, 2), "utf8");
      await rename(tmpPath, targetPath);
    });
    return this.writeChain;
  }

  // --- Users ---
  findUserByEmail(email: string): StoredUser | null {
    if (!email) return null;
    const id = this.emailIndex.get(email.toLowerCase());
    if (!id) return null;
    const user = this.users.get(id);
    return user && user.accountStatus === "active" ? user : null;
  }

  findUserByUsername(username: string): StoredUser | null {
    if (!username) return null;
    const id = this.usernameIndex.get(username.trim().toLowerCase());
    if (!id) return null;
    const user = this.users.get(id);
    return user && user.accountStatus === "active" ? user : null;
  }

  findUserByIdentifier(identifier: string): StoredUser | null {
    return this.findUserByUsername(identifier) ?? this.findUserByEmail(identifier);
  }

  findUserById(userId: string): StoredUser | null {
    const user = this.users.get(userId);
    return user && user.accountStatus === "active" ? user : null;
  }

  async createUser(user: StoredUser): Promise<StoredUser> {
    const emailKey = user.email.trim().toLowerCase();
    const usernameKey = user.username?.trim().toLowerCase() ?? "";
    if (emailKey && this.emailIndex.has(emailKey)) {
      throw new Error("DUPLICATE_EMAIL");
    }
    if (usernameKey && this.usernameIndex.has(usernameKey)) {
      throw new Error("DUPLICATE_USERNAME");
    }
    this.users.set(user.id, user);
    if (emailKey) this.emailIndex.set(emailKey, user.id);
    if (usernameKey) this.usernameIndex.set(usernameKey, user.id);
    await this.flush();
    return user;
  }

  async updateUser(user: StoredUser): Promise<void> {
    this.users.set(user.id, user);
    await this.flush();
  }

  async deleteUserAndData(userId: string): Promise<void> {
    const existing = this.users.get(userId);
    if (existing) {
      if (existing.email) this.emailIndex.delete(existing.email.toLowerCase());
      if (existing.username) this.usernameIndex.delete(existing.username.toLowerCase());
      this.users.delete(userId);
    }
    for (const [id, d] of this.devices) if (d.userId === userId) this.devices.delete(id);
    for (const [id, p] of this.pairingSessions) {
      if (p.createdByUserId === userId) {
        this.pairingCodeHashIndex.delete(p.pairingCodeHash);
        this.pairingSessions.delete(id);
      }
    }
    for (const [id, ci] of this.contactInvites) {
      if (ci.inviterUserId === userId) {
        this.contactInviteHashIndex.delete(ci.inviteCodeHash);
        this.contactInvites.delete(id);
      }
    }
    for (const [id, c] of this.contacts) {
      if (c.requesterUserId === userId || c.recipientUserId === userId) {
        this.contactPairIndex.delete(pairKey(c.requesterUserId, c.recipientUserId));
        this.contacts.delete(id);
      }
    }
    for (const [id, tok] of this.actionTokens) {
      if (tok.userId === userId) {
        this.actionTokenHashIndex.delete(tok.tokenHash);
        this.actionTokens.delete(id);
      }
    }
    for (const [id, rt] of this.refreshTokens) {
      if (rt.userId === userId) {
        this.refreshTokenHashIndex.delete(rt.tokenHash);
        this.refreshTokens.delete(id);
      }
    }
    for (const [id, att] of this.attachments) {
      if (att.ownerUserId === userId) this.attachments.delete(id);
    }
    const deletedConvIds = new Set<string>();
    for (const [cid, conv] of this.conversations) {
      if (conv.participantUserIds.includes(userId)) {
        if (conv.isSelfConversation || conv.participantUserIds.length <= 1) {
          deletedConvIds.add(cid);
          this.conversations.delete(cid);
        }
      }
    }
    for (const [mid, msg] of this.messages) {
      if (deletedConvIds.has(msg.conversationId) || msg.senderUserId === userId) {
        if (deletedConvIds.has(msg.conversationId)) {
          this.messages.delete(mid);
          this.messageIdempotencyIndex.delete(
            idempotencyKey(msg.conversationId, msg.senderUserId, msg.clientMessageId),
          );
        } else {
          msg.textContent = null;
          msg.attachmentId = null;
          msg.deletedAt = new Date().toISOString();
        }
      }
    }
    for (const [rid, receipt] of this.deliveryReceipts) {
      if (deletedConvIds.has(receipt.conversationId) || receipt.recipientUserId === userId) {
        this.deliveryReceipts.delete(rid);
      }
    }
    for (const key of Array.from(this.notificationPreferences.keys())) {
      if (key.startsWith(`${userId}:`)) this.notificationPreferences.delete(key);
    }
    this.notificationHistory = this.notificationHistory.filter((n) => n.userId !== userId);
    this.webPushSubscriptions = this.webPushSubscriptions.filter((s) => s.userId !== userId);
    this.auditLogs = this.auditLogs.filter((l) => l.userId !== userId);
    await this.flush();
  }

  // --- Devices ---
  async createDevice(device: StoredDevice): Promise<StoredDevice> {
    this.devices.set(device.id, device);
    await this.flush();
    return device;
  }

  findDeviceById(deviceId: string): StoredDevice | null {
    return this.devices.get(deviceId) ?? null;
  }

  listUserDevices(userId: string): StoredDevice[] {
    return Array.from(this.devices.values())
      .filter((d) => d.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async updateDevice(device: StoredDevice): Promise<void> {
    this.devices.set(device.id, device);
    await this.flush();
  }

  // --- Pairing Sessions ---
  async createPairingSession(session: StoredPairingSession): Promise<StoredPairingSession> {
    this.pairingSessions.set(session.id, session);
    this.pairingCodeHashIndex.set(session.pairingCodeHash, session.id);
    await this.flush();
    return session;
  }

  findPairingSessionById(id: string): StoredPairingSession | null {
    return this.pairingSessions.get(id) ?? null;
  }

  findPairingSessionByCodeHash(codeHash: string): StoredPairingSession | null {
    const id = this.pairingCodeHashIndex.get(codeHash);
    if (!id) return null;
    return this.pairingSessions.get(id) ?? null;
  }

  listPendingPairingsForUser(userId: string): StoredPairingSession[] {
    return Array.from(this.pairingSessions.values()).filter(
      (p) =>
        p.createdByUserId === userId &&
        (p.status === "pending_redeem" || p.status === "pending_approval"),
    );
  }

  async updatePairingSession(session: StoredPairingSession): Promise<void> {
    this.pairingSessions.set(session.id, session);
    await this.flush();
  }

  // --- Contacts & Invites ---
  async createContactInvite(invite: StoredContactInvite): Promise<StoredContactInvite> {
    this.contactInvites.set(invite.id, invite);
    this.contactInviteHashIndex.set(invite.inviteCodeHash, invite.id);
    await this.flush();
    return invite;
  }

  findContactInviteByHash(codeHash: string): StoredContactInvite | null {
    const id = this.contactInviteHashIndex.get(codeHash);
    if (!id) return null;
    return this.contactInvites.get(id) ?? null;
  }

  async updateContactInvite(invite: StoredContactInvite): Promise<void> {
    this.contactInvites.set(invite.id, invite);
    await this.flush();
  }

  findContactBetween(userA: string, userB: string): StoredContactConnection | null {
    const id = this.contactPairIndex.get(pairKey(userA, userB));
    if (!id) return null;
    return this.contacts.get(id) ?? null;
  }

  findContactById(id: string): StoredContactConnection | null {
    return this.contacts.get(id) ?? null;
  }

  listUserContacts(userId: string): StoredContactConnection[] {
    return Array.from(this.contacts.values())
      .filter((c) => c.requesterUserId === userId || c.recipientUserId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async upsertContactConnection(conn: StoredContactConnection): Promise<void> {
    this.contacts.set(conn.id, conn);
    this.contactPairIndex.set(pairKey(conn.requesterUserId, conn.recipientUserId), conn.id);
    await this.flush();
  }

  async removeContactConnection(id: string): Promise<void> {
    const existing = this.contacts.get(id);
    if (existing) {
      this.contactPairIndex.delete(pairKey(existing.requesterUserId, existing.recipientUserId));
      this.contacts.delete(id);
      await this.flush();
    }
  }

  // --- Conversations & Messages ---
  findConversationById(id: string): StoredConversation | null {
    return this.conversations.get(id) ?? null;
  }

  findConversationByParticipants(userIds: string[]): StoredConversation | null {
    const sorted = [...userIds].sort();
    for (const conv of this.conversations.values()) {
      const convSorted = [...conv.participantUserIds].sort();
      if (
        convSorted.length === sorted.length &&
        convSorted.every((val, idx) => val === sorted[idx])
      ) {
        return conv;
      }
    }
    return null;
  }

  listUserConversations(userId: string): StoredConversation[] {
    return Array.from(this.conversations.values())
      .filter((c) => c.participantUserIds.includes(userId))
      .sort((a, b) => (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt));
  }

  async createConversation(conv: StoredConversation): Promise<StoredConversation> {
    this.conversations.set(conv.id, conv);
    await this.flush();
    return conv;
  }

  async updateConversation(conv: StoredConversation): Promise<void> {
    this.conversations.set(conv.id, conv);
    await this.flush();
  }

  findMessageById(id: string): StoredMessage | null {
    return this.messages.get(id) ?? null;
  }

  findMessageByIdempotency(
    conversationId: string,
    senderUserId: string,
    clientMessageId: string,
  ): StoredMessage | null {
    const id = this.messageIdempotencyIndex.get(
      idempotencyKey(conversationId, senderUserId, clientMessageId),
    );
    if (!id) return null;
    return this.messages.get(id) ?? null;
  }

  async createMessage(msg: StoredMessage): Promise<StoredMessage> {
    const key = idempotencyKey(msg.conversationId, msg.senderUserId, msg.clientMessageId);
    if (this.messageIdempotencyIndex.has(key)) {
      throw new Error("DUPLICATE_CLIENT_MESSAGE");
    }
    this.messages.set(msg.id, msg);
    this.messageIdempotencyIndex.set(key, msg.id);
    await this.flush();
    return msg;
  }

  async updateMessage(msg: StoredMessage): Promise<void> {
    this.messages.set(msg.id, msg);
    await this.flush();
  }

  listConversationMessages(
    conversationId: string,
    opts: { beforeSeq?: number; limit?: number; search?: string } = {},
  ): StoredMessage[] {
    const limit = Math.min(100, Math.max(1, opts.limit ?? 50));
    const q = opts.search?.trim().toLowerCase();
    return Array.from(this.messages.values())
      .filter((m) => {
        if (m.conversationId !== conversationId) return false;
        if (opts.beforeSeq !== undefined && m.seq >= opts.beforeSeq) return false;
        if (q) {
          if (m.deletedAt !== null) return false;
          if (!m.textContent?.toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.seq - b.seq)
      .slice(-limit);
  }

  // --- Delivery Receipts & Offline Queue ---
  async createDeliveryReceipt(receipt: StoredDeliveryReceipt): Promise<void> {
    this.deliveryReceipts.set(receipt.id, receipt);
    await this.flush();
  }

  listReceiptsForMessage(messageId: string): StoredDeliveryReceipt[] {
    return Array.from(this.deliveryReceipts.values()).filter((r) => r.messageId === messageId);
  }

  findReceiptForMessageAndDevice(
    messageId: string,
    deviceId: string,
  ): StoredDeliveryReceipt | null {
    for (const r of this.deliveryReceipts.values()) {
      if (r.messageId === messageId && r.recipientDeviceId === deviceId) {
        return r;
      }
    }
    return null;
  }

  async updateDeliveryReceipt(receipt: StoredDeliveryReceipt): Promise<void> {
    this.deliveryReceipts.set(receipt.id, receipt);
    await this.flush();
  }

  listPendingMessagesForDevice(deviceId: string): StoredMessage[] {
    const pendingMsgIds = new Set<string>();
    for (const r of this.deliveryReceipts.values()) {
      if (r.recipientDeviceId === deviceId && r.deliveryStatus === "sent") {
        pendingMsgIds.add(r.messageId);
      }
    }
    const out: StoredMessage[] = [];
    for (const id of pendingMsgIds) {
      const m = this.messages.get(id);
      if (m && m.deletedAt === null) {
        out.push(m);
      }
    }
    return out.sort((a, b) => a.seq - b.seq);
  }

  /**
   * Purges expired messages and their receipts based on each user's configured retention policy.
   * For multi-party conversations, keeps messages until all participants' policies allow expiry.
   */
  async purgeExpiredMessages(nowMs = Date.now()): Promise<number> {
    const retentionMs = (policy: RetentionPolicy): number | null => {
      if (policy === "30d") return 30 * 24 * 60 * 60 * 1000;
      if (policy === "90d") return 90 * 24 * 60 * 60 * 1000;
      return null;
    };

    let purgedCount = 0;
    for (const [msgId, msg] of Array.from(this.messages.entries())) {
      const conv = this.conversations.get(msg.conversationId);
      if (!conv) continue;
      let shouldPurge = true;
      for (const uid of conv.participantUserIds) {
        const user = this.users.get(uid);
        const policyMs = user ? retentionMs(user.retentionPolicy) : null;
        if (policyMs === null || nowMs - Date.parse(msg.createdAt) < policyMs) {
          shouldPurge = false;
          break;
        }
      }
      if (shouldPurge) {
        this.messages.delete(msgId);
        this.messageIdempotencyIndex.delete(
          idempotencyKey(msg.conversationId, msg.senderUserId, msg.clientMessageId),
        );
        for (const [rid, r] of this.deliveryReceipts) {
          if (r.messageId === msgId) this.deliveryReceipts.delete(rid);
        }
        purgedCount += 1;
      }
    }
    if (purgedCount > 0) {
      await this.flush();
    }
    return purgedCount;
  }

  // --- Attachments ---
  async createAttachment(att: StoredAttachment): Promise<StoredAttachment> {
    this.attachments.set(att.id, att);
    await this.flush();
    return att;
  }

  findAttachmentById(id: string): StoredAttachment | null {
    return this.attachments.get(id) ?? null;
  }

  async updateAttachment(att: StoredAttachment): Promise<void> {
    this.attachments.set(att.id, att);
    await this.flush();
  }

  listOrphanPendingAttachments(olderThanIso: string): StoredAttachment[] {
    return Array.from(this.attachments.values()).filter(
      (a) => a.status === "pending" && a.createdAt < olderThanIso,
    );
  }

  listUserAttachments(userId: string): StoredAttachment[] {
    return Array.from(this.attachments.values()).filter((a) => a.ownerUserId === userId);
  }

  listUserMessages(userId: string): StoredMessage[] {
    const convIds = new Set(this.listUserConversations(userId).map((c) => c.id));
    return Array.from(this.messages.values())
      .filter((m) => convIds.has(m.conversationId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  // --- Notification Preferences & History ---
  getNotificationPreference(
    userId: string,
    deviceId: string | null = null,
  ): StoredNotificationPreference | null {
    return this.notificationPreferences.get(`${userId}:${deviceId ?? "global"}`) ?? null;
  }

  async saveNotificationPreference(pref: StoredNotificationPreference): Promise<void> {
    this.notificationPreferences.set(`${pref.userId}:${pref.deviceId ?? "global"}`, pref);
    await this.flush();
  }

  async appendNotificationHistory(item: StoredNotificationHistory): Promise<void> {
    this.notificationHistory.push(item);
    await this.flush();
  }

  listNotificationHistory(userId: string, limit = 50): StoredNotificationHistory[] {
    return this.notificationHistory
      .filter((n) => n.userId === userId)
      .slice(-limit)
      .reverse();
  }

  async markAllNotificationsRead(userId: string, readAtIso: string): Promise<void> {
    let changed = false;
    for (const n of this.notificationHistory) {
      if (n.userId === userId && n.readAt === null) {
        n.readAt = readAtIso;
        changed = true;
      }
    }
    if (changed) {
      await this.flush();
    }
  }

  // --- Web Push (VAPID) ---
  getVapidKeys(): StoredVapidKeys | null {
    return this.vapidKeys;
  }

  async saveVapidKeys(keys: StoredVapidKeys): Promise<void> {
    this.vapidKeys = keys;
    await this.flush();
  }

  listWebPushSubscriptions(userId: string): StoredWebPushSubscription[] {
    return this.webPushSubscriptions.filter((s) => s.userId === userId);
  }

  async saveWebPushSubscription(sub: StoredWebPushSubscription): Promise<void> {
    this.webPushSubscriptions = [
      ...this.webPushSubscriptions.filter(
        (s) => !(s.userId === sub.userId && s.endpoint === sub.endpoint),
      ),
      sub,
    ];
    await this.flush();
  }

  async removeWebPushSubscription(userId: string, endpoint: string): Promise<void> {
    const next = this.webPushSubscriptions.filter(
      (s) => !(s.userId === userId && s.endpoint === endpoint),
    );
    if (next.length !== this.webPushSubscriptions.length) {
      this.webPushSubscriptions = next;
      await this.flush();
    }
  }

  // --- Action Tokens ---
  async saveActionToken(token: StoredActionToken): Promise<void> {
    this.actionTokens.set(token.id, token);
    this.actionTokenHashIndex.set(token.tokenHash, token.id);
    await this.flush();
  }

  findActionTokenByHash(
    tokenHash: string,
    kind: StoredActionToken["kind"],
  ): StoredActionToken | null {
    const id = this.actionTokenHashIndex.get(tokenHash);
    if (!id) return null;
    const tok = this.actionTokens.get(id);
    return tok && tok.kind === kind ? tok : null;
  }

  async markActionTokenUsed(tokenId: string, usedAt: string): Promise<void> {
    const tok = this.actionTokens.get(tokenId);
    if (tok) {
      tok.usedAt = usedAt;
      await this.flush();
    }
  }

  // --- Refresh Tokens ---
  async saveRefreshToken(token: StoredRefreshToken): Promise<void> {
    this.refreshTokens.set(token.id, token);
    this.refreshTokenHashIndex.set(token.tokenHash, token.id);
    await this.flush();
  }

  findRefreshTokenByHash(tokenHash: string): StoredRefreshToken | null {
    const id = this.refreshTokenHashIndex.get(tokenHash);
    if (!id) return null;
    return this.refreshTokens.get(id) ?? null;
  }

  async rotateRefreshToken(
    oldTokenId: string,
    replacement: StoredRefreshToken,
    nowIso: string,
  ): Promise<void> {
    const old = this.refreshTokens.get(oldTokenId);
    if (old) {
      old.revokedAt = nowIso;
      old.replacedById = replacement.id;
    }
    this.refreshTokens.set(replacement.id, replacement);
    this.refreshTokenHashIndex.set(replacement.tokenHash, replacement.id);
    await this.flush();
  }

  async revokeRefreshFamily(familyId: string, nowIso: string): Promise<void> {
    for (const rt of this.refreshTokens.values()) {
      if (rt.familyId === familyId && rt.revokedAt === null) {
        rt.revokedAt = nowIso;
      }
    }
    await this.flush();
  }

  async revokeDeviceRefreshTokens(deviceId: string, nowIso: string): Promise<void> {
    for (const rt of this.refreshTokens.values()) {
      if (rt.deviceId === deviceId && rt.revokedAt === null) {
        rt.revokedAt = nowIso;
      }
    }
    await this.flush();
  }

  async revokeAllUserRefreshTokens(userId: string, nowIso: string): Promise<void> {
    for (const rt of this.refreshTokens.values()) {
      if (rt.userId === userId && rt.revokedAt === null) {
        rt.revokedAt = nowIso;
      }
    }
    await this.flush();
  }

  // --- Audit Logs ---
  async appendAuditLog(entry: StoredAuditLog): Promise<void> {
    this.auditLogs.push(entry);
    await this.flush();
  }

  listUserAuditLogs(userId: string, limit = 50): StoredAuditLog[] {
    return this.auditLogs
      .filter((l) => l.userId === userId)
      .slice(-limit)
      .reverse();
  }
}
