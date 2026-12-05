import {
  validatePairingCode,
  type ApiErrorBody,
  type ContactRecord,
  type ConversationRecord,
  type DeviceRecord,
  type MessageRecord,
  type NotificationPreferenceRecord,
  type UserProfile,
} from "../../../../packages/shared/src/index.ts";
import type { SecureTokenStorage, StoredAndroidSession } from "../storage/secureStorage.ts";

export class AndroidApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface FcmWakeNotification {
  messageId: string;
  title: string;
  body: string;
  soundEnabled: boolean;
}

/**
 * Accepts either a plain 6-digit code ("729481") or a QR URI ("kigly://pair?code=729481").
 */
export function parsePairingQrOrCode(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.toLowerCase().startsWith("kigly://")) {
    try {
      const url = new URL(trimmed);
      const codeParam = url.searchParams.get("code") ?? "";
      const checked = validatePairingCode(codeParam);
      return checked.ok ? checked.value : null;
    } catch {
      return null;
    }
  }
  const checked = validatePairingCode(trimmed);
  return checked.ok ? checked.value : null;
}

export class KiglyAndroidClient {
  private readonly baseUrl: string;
  private readonly storage: SecureTokenStorage;
  private readonly fetchImpl: typeof fetch;
  private refreshInFlight: Promise<StoredAndroidSession> | null = null;

  constructor(
    baseUrl: string,
    storage: SecureTokenStorage,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.storage = storage;
    // Wrap fetchImpl so calling this.fetchImpl(...) never binds `this` to KiglyAndroidClient.
    this.fetchImpl = (input, init) => fetchImpl(input, init);
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    allowRefresh = true,
  ): Promise<T> {
    const session = await this.storage.loadSession();
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (session?.accessToken && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${session.accessToken}`);
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(12_000),
    });

    if (res.status === 401 && allowRefresh && session?.refreshToken) {
      const errData = (await res.json()) as ApiErrorBody;
      if (errData.error?.code === "DEVICE_REVOKED") {
        await this.storage.clearSession();
        throw new AndroidApiError(401, "DEVICE_REVOKED", errData.error.message);
      }
      await this.refreshSession();
      const nextSession = await this.storage.loadSession();
      const retryHeaders = new Headers(init.headers);
      if (init.body !== undefined && !retryHeaders.has("Content-Type")) {
        retryHeaders.set("Content-Type", "application/json");
      }
      if (nextSession?.accessToken) {
        retryHeaders.set("Authorization", `Bearer ${nextSession.accessToken}`);
      }
      const retryRes = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: retryHeaders,
        signal: AbortSignal.timeout(12_000),
      });
      return this.parseJson<T>(retryRes);
    }

    return this.parseJson<T>(res);
  }

  private async parseJson<T>(res: Response): Promise<T> {
    const body = (await res.json()) as T | ApiErrorBody;
    if (!res.ok) {
      const err = (body as ApiErrorBody).error;
      if (res.status === 401 && err?.code === "DEVICE_REVOKED") {
        await this.storage.clearSession();
      }
      throw new AndroidApiError(
        res.status,
        err?.code ?? "HTTP_ERROR",
        err?.message ?? `Request failed (${res.status})`,
      );
    }
    return body as T;
  }

  async refreshSession(): Promise<StoredAndroidSession> {
    const current = await this.storage.loadSession();
    if (!current?.refreshToken) {
      throw new AndroidApiError(401, "NO_REFRESH_TOKEN", "Not signed in.");
    }
    if (this.refreshInFlight) return this.refreshInFlight;

    this.refreshInFlight = (async () => {
      try {
        const next = await this.request<StoredAndroidSession>(
          "/api/auth/refresh",
          { method: "POST", body: JSON.stringify({ refreshToken: current.refreshToken }) },
          false,
        );
        const merged: StoredAndroidSession = {
          ...next,
          ...(current.device ? { device: current.device } : {}),
        };
        await this.storage.saveSession(merged);
        return merged;
      } catch (err) {
        await this.storage.clearSession();
        throw err;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async login(email: string, password: string): Promise<StoredAndroidSession> {
    const session = await this.request<StoredAndroidSession>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false,
    );
    await this.storage.saveSession(session);
    return session;
  }

  async redeemPairing(rawCodeOrQr: string, deviceName: string) {
    const code = parsePairingQrOrCode(rawCodeOrQr);
    if (!code) {
      throw new AndroidApiError(400, "INVALID_PAIRING_CODE", "Invalid 6-digit code or QR payload.");
    }
    return this.request<{
      pairingSessionId: string;
      claimSecret: string;
      status: string;
      expiresAt: string;
    }>(
      "/api/pairing/redeem",
      {
        method: "POST",
        body: JSON.stringify({
          code,
          deviceName,
          platform: "android",
          deviceType: "phone",
        }),
      },
      false,
    );
  }

  async claimPairing(pairingSessionId: string, claimSecret: string) {
    const res = await this.request<
      { status: "pending_approval" } | (StoredAndroidSession & { status: "used" })
    >(
      "/api/pairing/claim",
      {
        method: "POST",
        body: JSON.stringify({ pairingSessionId, claimSecret }),
      },
      false,
    );
    if (res.status === "used") {
      await this.storage.saveSession(res);
    }
    return res;
  }

  registerPushToken(pushToken: string): Promise<{ registered: boolean; deviceId: string }> {
    return this.request("/api/devices/push-token", {
      method: "POST",
      body: JSON.stringify({ pushToken }),
    });
  }

  listDevices(): Promise<{ devices: DeviceRecord[] }> {
    return this.request("/api/devices", { method: "GET" });
  }

  listContacts(): Promise<{ contacts: ContactRecord[] }> {
    return this.request("/api/contacts", { method: "GET" });
  }

  listConversations(): Promise<{ conversations: ConversationRecord[] }> {
    return this.request("/api/conversations", { method: "GET" });
  }

  sendMessage(conversationId: string, clientMessageId: string, textContent: string) {
    return this.request<{ message: MessageRecord; duplicate: boolean }>("/api/messages", {
      method: "POST",
      body: JSON.stringify({ conversationId, clientMessageId, textContent }),
    });
  }

  listPendingMessages(): Promise<{ messages: MessageRecord[] }> {
    return this.request("/api/messages/pending", { method: "GET" });
  }

  ackDelivered(messageId: string): Promise<{ message: MessageRecord }> {
    return this.request(`/api/messages/${encodeURIComponent(messageId)}/ack-delivered`, {
      method: "POST",
      body: "{}",
    });
  }

  getNotificationSettings(): Promise<{ settings: NotificationPreferenceRecord }> {
    return this.request("/api/settings/notifications", { method: "GET" });
  }

  getMe(): Promise<{ user: UserProfile }> {
    return this.request("/api/account/me", { method: "GET" });
  }

  /**
   * Handles a minimal-payload FCM wake ping: authenticates, fetches pending items,
   * ACKs delivery, and returns notifications respecting user preferences (without
   * ever placing message text inside FCM push payloads).
   */
  async handleFcmWakeEvent(
    _wakeData: Record<string, unknown>,
    onNotify: (item: FcmWakeNotification) => void,
  ): Promise<MessageRecord[]> {
    const session = await this.storage.loadSession();
    if (!session) return [];

    const [{ settings }, { messages }] = await Promise.all([
      this.getNotificationSettings(),
      this.listPendingMessages(),
    ]);

    for (const msg of messages) {
      await this.ackDelivered(msg.id);
      const allowedByCategory =
        msg.messageType === "image"
          ? settings.imageAlertsEnabled
          : settings.messageAlertsEnabled;
      const muted = settings.mutedContactUserIds.includes(msg.senderUserId);

      if (settings.enabled && allowedByCategory && !muted) {
        const body = !settings.showPreview
          ? "New message"
          : msg.messageType === "image"
            ? msg.textContent
              ? `Photo: ${msg.textContent}`
              : "Sent you a private image"
            : (msg.textContent ?? "New message");
        onNotify({
          messageId: msg.id,
          title: "KIGLY",
          body: body.slice(0, 160),
          soundEnabled: settings.soundEnabled,
        });
      }
    }
    return messages;
  }
}
