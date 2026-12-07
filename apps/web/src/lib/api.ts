import type {
  ApiErrorBody,
  AttachmentRecord,
  ContactRecord,
  ConversationRecord,
  DevicePlatform,
  DeviceRecord,
  MessageRecord,
  NotificationHistoryItem,
  NotificationPreferenceRecord,
  PairingSessionSummary,
  RetentionPolicy,
  UserProfile,
} from "../../../../packages/shared/src/index.ts";

export interface ConversationWithTitle extends ConversationRecord {
  displayTitle: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: UserProfile;
  device?: DeviceRecord;
}

export interface AuditActivityItem {
  id: string;
  action: string;
  actorDeviceId: string | null;
  userAgent: string;
  createdAt: string;
}

export interface RealtimeEventMessage {
  event: string;
  data: Record<string, unknown>;
}

export class ApiClientError extends Error {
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

export interface NotificationTargetsResponse {
  devices: Array<{
    key: string;
    kind: "device";
    id: string;
    label: string;
    platform: DevicePlatform;
    isOnline: boolean;
    isSelfDevice: boolean;
  }>;
  pushTargets: Array<{
    key: string;
    kind: "push";
    id: string;
    label: string;
    endpoint: string;
  }>;
  contacts: Array<{
    key: string;
    kind: "contact";
    id: string;
    label: string;
  }>;
}

export class KiglyApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly tabId: string;
  private localPushEndpoint: string | null = null;
  private readonly recentlySentMessageIds = new Set<string>();
  private readonly recentlySentClientIds = new Set<string>();
  private readonly recentlySentNotificationIds = new Set<string>();
  private session: AuthSession | null = null;
  private refreshInFlight: Promise<AuthSession> | null = null;

  constructor(baseUrl: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.tabId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    // Wrap fetchImpl so calling this.fetchImpl(...) never binds `this` to KiglyApiClient (avoids browser Illegal invocation).
    this.fetchImpl = (input, init) => fetchImpl(input, init);
  }

  getTabId(): string {
    return this.tabId;
  }

  setLocalPushEndpoint(endpoint: string | null): void {
    this.localPushEndpoint = endpoint;
  }

  getLocalPushEndpoint(): string | null {
    return this.localPushEndpoint;
  }

  private rememberSentMessage(messageId: string | undefined): void {
    if (!messageId) return;
    this.recentlySentMessageIds.add(messageId);
    if (this.recentlySentMessageIds.size > 200) {
      const oldest = this.recentlySentMessageIds.values().next().value;
      if (oldest) this.recentlySentMessageIds.delete(oldest);
    }
  }

  private rememberSentClientId(clientMessageId: string | undefined): void {
    if (!clientMessageId) return;
    this.recentlySentClientIds.add(clientMessageId);
    if (this.recentlySentClientIds.size > 200) {
      const oldest = this.recentlySentClientIds.values().next().value;
      if (oldest) this.recentlySentClientIds.delete(oldest);
    }
  }

  private rememberSentNotification(notificationId: string | undefined): void {
    if (!notificationId) return;
    this.recentlySentNotificationIds.add(notificationId);
    if (this.recentlySentNotificationIds.size > 200) {
      const oldest = this.recentlySentNotificationIds.values().next().value;
      if (oldest) this.recentlySentNotificationIds.delete(oldest);
    }
  }

  wasRecentlySentByTab(
    messageId: string | null | undefined,
    clientMessageId?: string | null,
    notificationId?: string | null,
  ): boolean {
    return Boolean(
      (messageId && this.recentlySentMessageIds.has(messageId)) ||
        (clientMessageId && this.recentlySentClientIds.has(clientMessageId)) ||
        (notificationId && this.recentlySentNotificationIds.has(notificationId)),
    );
  }

  getSession(): AuthSession | null {
    return this.session;
  }

  setSession(session: AuthSession | null): void {
    this.session = session;
  }

  private async rawRequest<T>(
    path: string,
    init: RequestInit = {},
    allowRefresh = true,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (this.session?.accessToken && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${this.session.accessToken}`);
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(10_000),
    });

    if (res.status === 401 && allowRefresh && this.session?.refreshToken) {
      await this.refreshSession();
      const retryHeaders = new Headers(init.headers);
      if (init.body !== undefined && !retryHeaders.has("Content-Type")) {
        retryHeaders.set("Content-Type", "application/json");
      }
      if (this.session?.accessToken) {
        retryHeaders.set("Authorization", `Bearer ${this.session.accessToken}`);
      }
      const retryRes = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: retryHeaders,
        signal: AbortSignal.timeout(10_000),
      });
      return this.parseResponse<T>(retryRes);
    }

    return this.parseResponse<T>(res);
  }

  private async parseResponse<T>(res: Response): Promise<T> {
    const data = (await res.json()) as T | ApiErrorBody;
    if (!res.ok) {
      const errBody = (data as ApiErrorBody).error;
      throw new ApiClientError(
        res.status,
        errBody?.code ?? "HTTP_ERROR",
        errBody?.message ?? `Request failed (${res.status})`,
        errBody?.retryable ?? false,
      );
    }
    return data as T;
  }

  async refreshSession(): Promise<AuthSession> {
    if (!this.session?.refreshToken) {
      throw new ApiClientError(401, "NO_REFRESH_TOKEN", "No refresh token available.");
    }
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    const refreshToken = this.session.refreshToken;
    this.refreshInFlight = (async () => {
      try {
        const next = await this.rawRequest<AuthSession>(
          "/api/auth/refresh",
          {
            method: "POST",
            body: JSON.stringify({ refreshToken }),
          },
          false,
        );
        this.session = next;
        return next;
      } catch (err) {
        this.session = null;
        throw err;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  getHealth(): Promise<{ status: string; service: string }> {
    return this.rawRequest("/health/ready", { method: "GET" }, false);
  }

  register(input: {
    username?: string;
    displayName?: string;
    email?: string;
    password: string;
  }): Promise<{
    user: UserProfile;
    verificationRequired: boolean;
    devVerificationToken?: string;
  }> {
    return this.rawRequest(
      "/api/auth/register",
      { method: "POST", body: JSON.stringify(input) },
      false,
    );
  }

  verifyEmail(token: string): Promise<{ verified: boolean; user: UserProfile }> {
    return this.rawRequest(
      "/api/auth/verify-email",
      { method: "POST", body: JSON.stringify({ token }) },
      false,
    );
  }

  async login(input: { username?: string; email?: string; password: string }): Promise<AuthSession> {
    const session = await this.rawRequest<AuthSession>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify(input) },
      false,
    );
    this.session = session;
    return session;
  }

  async logout(): Promise<void> {
    const refreshToken = this.session?.refreshToken;
    this.session = null;
    if (refreshToken) {
      await this.rawRequest(
        "/api/auth/logout",
        { method: "POST", body: JSON.stringify({ refreshToken }) },
        false,
      );
    }
  }

  forgotPassword(email: string): Promise<{
    sent: boolean;
    message: string;
    devResetToken?: string;
  }> {
    return this.rawRequest(
      "/api/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ email }) },
      false,
    );
  }

  resetPassword(token: string, newPassword: string): Promise<{ reset: boolean }> {
    return this.rawRequest(
      "/api/auth/reset-password",
      { method: "POST", body: JSON.stringify({ token, newPassword }) },
      false,
    );
  }

  getMe(): Promise<{ user: UserProfile }> {
    return this.rawRequest("/api/account/me", { method: "GET" });
  }

  changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ updated: boolean; reauthRequired: boolean }> {
    return this.rawRequest("/api/account/password", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  async logoutAll(): Promise<void> {
    await this.rawRequest("/api/account/logout-all", { method: "POST", body: "{}" });
    this.session = null;
  }

  getActivity(): Promise<{ activity: AuditActivityItem[] }> {
    return this.rawRequest("/api/account/activity", { method: "GET" });
  }

  async deleteAccount(password: string): Promise<void> {
    await this.rawRequest("/api/account", {
      method: "DELETE",
      body: JSON.stringify({ password }),
    });
    this.session = null;
  }

  // --- Pairing & Devices ---
  createPairingCode(): Promise<{
    pairingSessionId: string;
    pairingCode: string;
    expiresAt: string;
    ttlSeconds: number;
  }> {
    return this.rawRequest("/api/pairing/create", { method: "POST", body: "{}" });
  }

  listPendingPairings(): Promise<{ pending: PairingSessionSummary[] }> {
    return this.rawRequest("/api/pairing/pending", { method: "GET" });
  }

  redeemPairingCode(input: {
    code: string;
    deviceName: string;
    platform: DevicePlatform;
    deviceType?: string;
  }): Promise<{
    pairingSessionId: string;
    claimSecret: string;
    status: string;
    expiresAt: string;
  }> {
    return this.rawRequest(
      "/api/pairing/redeem",
      { method: "POST", body: JSON.stringify(input) },
      false,
    );
  }

  approvePairing(pairingSessionId: string): Promise<{
    approved: boolean;
    device: DeviceRecord;
  }> {
    return this.rawRequest("/api/pairing/approve", {
      method: "POST",
      body: JSON.stringify({ pairingSessionId }),
    });
  }

  rejectPairing(pairingSessionId: string): Promise<{ rejected: boolean }> {
    return this.rawRequest("/api/pairing/reject", {
      method: "POST",
      body: JSON.stringify({ pairingSessionId }),
    });
  }

  async claimPairing(
    pairingSessionId: string,
    claimSecret: string,
  ): Promise<{ status: "pending_approval" } | (AuthSession & { status: "used" })> {
    const res = await this.rawRequest<
      { status: "pending_approval" } | (AuthSession & { status: "used" })
    >(
      "/api/pairing/claim",
      {
        method: "POST",
        body: JSON.stringify({ pairingSessionId, claimSecret }),
      },
      false,
    );
    if (res.status === "used") {
      this.session = res;
    }
    return res;
  }

  listDevices(): Promise<{ devices: DeviceRecord[] }> {
    return this.rawRequest("/api/devices", { method: "GET" });
  }

  renameDevice(deviceId: string, deviceName: string): Promise<{ device: DeviceRecord }> {
    return this.rawRequest(`/api/devices/${encodeURIComponent(deviceId)}`, {
      method: "PATCH",
      body: JSON.stringify({ deviceName }),
    });
  }

  revokeDevice(deviceId: string): Promise<{ revoked: boolean; device: DeviceRecord }> {
    return this.rawRequest(`/api/devices/${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
    });
  }

  /**
   * Opens a WebSocket connection using first-frame auth so JWTs never appear in URLs.
   */
  openRealtimeSocket(
    onEvent: (msg: RealtimeEventMessage) => void,
    onClose?: (code: number, reason: string) => void,
  ): WebSocket | null {
    if (!this.session?.accessToken || typeof WebSocket === "undefined") {
      return null;
    }
    const origin =
      this.baseUrl || (typeof window !== "undefined" ? window.location.origin : "");
    const wsUrl = origin.replace(/^http/, "ws") + "/ws";
    const ws = new WebSocket(wsUrl);
    const token = this.session.accessToken;

    let pingTimer: ReturnType<typeof setInterval> | null = null;

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ event: "auth", token }));
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: "ping" }));
        }
      }, 20_000);
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as RealtimeEventMessage;
        onEvent(msg);
      } catch {
        // ignore malformed server frame
      }
    });
    ws.addEventListener("close", (ev) => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      onClose?.(ev.code, ev.reason);
    });
    return ws;
  }

  // --- Contacts & Invites ---
  createContactInvite(): Promise<{ inviteId: string; inviteCode: string; expiresAt: string }> {
    return this.rawRequest("/api/contacts/invite", { method: "POST", body: "{}" });
  }

  redeemContactInvite(inviteCode: string): Promise<{ contact: ContactRecord }> {
    return this.rawRequest("/api/contacts/redeem", {
      method: "POST",
      body: JSON.stringify({ inviteCode }),
    });
  }

  listContacts(): Promise<{ contacts: ContactRecord[] }> {
    return this.rawRequest("/api/contacts", { method: "GET" });
  }

  acceptContact(contactId: string): Promise<{ contact: ContactRecord }> {
    return this.rawRequest(`/api/contacts/${encodeURIComponent(contactId)}/accept`, {
      method: "POST",
      body: "{}",
    });
  }

  rejectContact(contactId: string): Promise<{ contact: ContactRecord }> {
    return this.rawRequest(`/api/contacts/${encodeURIComponent(contactId)}/reject`, {
      method: "POST",
      body: "{}",
    });
  }

  blockContact(contactId: string): Promise<{ contact: ContactRecord }> {
    return this.rawRequest(`/api/contacts/${encodeURIComponent(contactId)}/block`, {
      method: "POST",
      body: "{}",
    });
  }

  // --- Conversations & Messaging ---
  listConversations(): Promise<{ conversations: ConversationWithTitle[] }> {
    return this.rawRequest("/api/conversations", { method: "GET" });
  }

  createConversation(recipientUserId?: string): Promise<{ conversation: ConversationRecord }> {
    return this.rawRequest("/api/conversations", {
      method: "POST",
      body: JSON.stringify(recipientUserId ? { recipientUserId } : {}),
    });
  }

  listMessages(
    conversationId: string,
    opts?: { search?: string; limit?: number },
  ): Promise<{ messages: MessageRecord[] }> {
    const params = new URLSearchParams();
    if (opts?.search) params.set("q", opts.search);
    if (opts?.limit) params.set("limit", String(opts.limit));
    const qs = params.toString();
    return this.rawRequest(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ""}`,
      { method: "GET" },
    );
  }

  async sendMessage(input: {
    conversationId: string;
    clientMessageId: string;
    textContent: string;
    replyToMessageId?: string;
    targetDeviceId?: string;
    targetSubscriptionId?: string;
  }): Promise<{ message: MessageRecord; duplicate: boolean }> {
    this.rememberSentClientId(input.clientMessageId);
    const res = await this.rawRequest<{ message: MessageRecord; duplicate: boolean }>("/api/messages", {
      method: "POST",
      body: JSON.stringify({
        ...input,
        senderTabId: this.tabId,
        ...(this.localPushEndpoint ? { excludeEndpoint: this.localPushEndpoint } : {}),
      }),
    });
    this.rememberSentMessage(res.message?.id);
    return res;
  }

  listPendingMessages(): Promise<{ messages: MessageRecord[] }> {
    return this.rawRequest("/api/messages/pending", { method: "GET" });
  }

  ackDelivered(messageId: string): Promise<{ message: MessageRecord }> {
    return this.rawRequest(`/api/messages/${encodeURIComponent(messageId)}/ack-delivered`, {
      method: "POST",
      body: "{}",
    });
  }

  markRead(messageId: string): Promise<{ message: MessageRecord; readReceiptPublished: boolean }> {
    return this.rawRequest(`/api/messages/${encodeURIComponent(messageId)}/read`, {
      method: "PATCH",
      body: "{}",
    });
  }

  deleteMessage(messageId: string): Promise<{ deleted: boolean; message: MessageRecord }> {
    return this.rawRequest(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
    });
  }

  // --- Private Image Sharing ---
  requestUploadAuthorisation(input: {
    conversationId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  }): Promise<{
    attachmentId: string;
    uploadUrl: string;
    expiresAt: string;
    maxBytes: number;
  }> {
    return this.rawRequest("/api/attachments/upload-authorisation", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async uploadAttachmentBytes(
    uploadUrl: string,
    bytes: Uint8Array | Blob,
    mimeType: string,
    signal?: AbortSignal,
  ): Promise<{ uploaded: boolean; attachmentId: string; bytesReceived: number }> {
    const resolvedUrl = uploadUrl.startsWith("http") ? uploadUrl : `${this.baseUrl}${uploadUrl}`;
    const res = await this.fetchImpl(resolvedUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: bytes as BodyInit,
      signal: signal ?? AbortSignal.timeout(30_000),
    });
    return this.parseResponse(res);
  }

  async completeAttachmentUpload(input: {
    attachmentId: string;
    clientMessageId?: string;
    caption?: string;
    targetDeviceId?: string;
    targetSubscriptionId?: string;
  }): Promise<{ attachment: AttachmentRecord; message: MessageRecord | null }> {
    this.rememberSentClientId(input.clientMessageId);
    const res = await this.rawRequest<{ attachment: AttachmentRecord; message: MessageRecord | null }>(
      "/api/attachments/complete",
      {
        method: "POST",
        body: JSON.stringify({
          ...input,
          senderTabId: this.tabId,
          ...(this.localPushEndpoint ? { excludeEndpoint: this.localPushEndpoint } : {}),
        }),
      },
    );
    this.rememberSentMessage(res.message?.id);
    return res;
  }

  async getAttachmentDownloadUrl(attachmentId: string): Promise<{
    downloadUrl: string;
    expiresAt: string;
    mimeType: string;
    fileSize: number;
    originalFileName: string;
  }> {
    const res = await this.rawRequest<{
      downloadUrl: string;
      expiresAt: string;
      mimeType: string;
      fileSize: number;
      originalFileName: string;
    }>(`/api/attachments/${encodeURIComponent(attachmentId)}/download-authorisation`, {
      method: "GET",
    });
    return {
      ...res,
      downloadUrl: res.downloadUrl.startsWith("http")
        ? res.downloadUrl
        : `${this.baseUrl}${res.downloadUrl}`,
    };
  }

  deleteAttachment(attachmentId: string): Promise<{ deleted: boolean; attachmentId: string }> {
    return this.rawRequest(`/api/attachments/${encodeURIComponent(attachmentId)}`, {
      method: "DELETE",
    });
  }

  // --- Notifications, Retention & Privacy ---
  getNotificationSettings(deviceId?: string): Promise<{ settings: NotificationPreferenceRecord }> {
    const qs = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : "";
    return this.rawRequest(`/api/settings/notifications${qs}`, { method: "GET" });
  }

  updateNotificationSettings(
    patch: Partial<
      Pick<
        NotificationPreferenceRecord,
        | "deviceId"
        | "enabled"
        | "showPreview"
        | "soundEnabled"
        | "messageAlertsEnabled"
        | "imageAlertsEnabled"
        | "mutedContactUserIds"
      >
    > & { quietHours?: Partial<NotificationPreferenceRecord["quietHours"]> },
  ): Promise<{ settings: NotificationPreferenceRecord }> {
    return this.rawRequest("/api/settings/notifications", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  listNotificationHistory(): Promise<{ notifications: NotificationHistoryItem[] }> {
    return this.rawRequest("/api/notifications/history", { method: "GET" });
  }

  markAllNotificationsRead(): Promise<{ markedReadAt: string }> {
    return this.rawRequest("/api/notifications/read-all", { method: "POST", body: "{}" });
  }

  sendTestNotification(): Promise<{
    sent: boolean;
    suppressedByPolicy: boolean;
    webPushCount?: number;
    notification: NotificationHistoryItem;
  }> {
    return this.rawRequest("/api/notifications/test", { method: "POST", body: "{}" });
  }

  async sendCustomNotification(input: {
    recipientUserId?: string;
    targetDeviceId?: string;
    targetSubscriptionId?: string;
    title?: string;
    message: string;
  }): Promise<{
    sent: boolean;
    suppressedByPolicy: boolean;
    webPushCount?: number;
    notification: NotificationHistoryItem;
  }> {
    const res = await this.rawRequest<{
      sent: boolean;
      suppressedByPolicy: boolean;
      webPushCount?: number;
      notification: NotificationHistoryItem;
    }>("/api/notifications/send", {
      method: "POST",
      body: JSON.stringify({
        ...input,
        senderTabId: this.tabId,
        ...(this.localPushEndpoint ? { excludeEndpoint: this.localPushEndpoint } : {}),
      }),
    });
    this.rememberSentNotification(res.notification?.id);
    return res;
  }

  listNotificationTargets(): Promise<NotificationTargetsResponse> {
    return this.rawRequest("/api/notifications/targets", { method: "GET" });
  }

  getVapidPublicKey(): Promise<{ publicKey: string; subscriptionCount: number }> {
    return this.rawRequest("/api/push/vapid-public-key", { method: "GET" });
  }

  subscribeWebPush(sub: {
    endpoint: string;
    deviceLabel?: string;
    keys: { p256dh: string; auth: string };
  }): Promise<{ subscribed: boolean; subscriptionCount: number }> {
    return this.rawRequest("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(sub),
    });
  }

  unsubscribeWebPush(endpoint: string): Promise<{ subscribed: boolean; subscriptionCount: number }> {
    return this.rawRequest("/api/push/subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    });
  }

  updateAccountPreferences(patch: {
    retentionPolicy?: RetentionPolicy;
    readReceiptsEnabled?: boolean;
  }): Promise<{ user: UserProfile }> {
    return this.rawRequest("/api/account/preferences", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  exportAccountData(): Promise<{ export: Record<string, unknown> }> {
    return this.rawRequest("/api/account/export", { method: "GET" });
  }
}
