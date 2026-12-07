import React, { useCallback, useEffect, useState } from "react";
import type { ContactRecord, MessageRecord } from "../../../../packages/shared/src/index.ts";
import {
  ApiClientError,
  type ConversationWithTitle,
  type KiglyApiClient,
  type NotificationTargetsResponse,
} from "../lib/api.ts";

export interface ChatsPanelProps {
  api: KiglyApiClient;
  currentUserId: string;
  realtimeTick: number;
}

function formatTargetDeviceLabel(label: string, platform: string, isOnline: boolean): string {
  const kind = platform === "android" ? "Phone" : platform === "windows" ? "Laptop / PC" : "Web";
  return `${label} (${kind}${isOnline ? " · Online" : ""})`;
}

export function ChatsPanel({
  api,
  currentUserId,
  realtimeTick,
}: ChatsPanelProps): React.ReactElement {
  const [conversations, setConversations] = useState<ConversationWithTitle[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [targets, setTargets] = useState<NotificationTargetsResponse>({
    devices: [],
    pushTargets: [],
    contacts: [],
  });
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messageTargetValue, setMessageTargetValue] = useState("");
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<MessageRecord | null>(null);
  const [search, setSearch] = useState("");
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [redeemCode, setRedeemCode] = useState("");
  const [notifTargetValue, setNotifTargetValue] = useState("");
  const [notifTitle, setNotifTitle] = useState("KIGLY");
  const [notifMessage, setNotifMessage] = useState("");
  const [notifStatus, setNotifStatus] = useState<string | null>(null);
  const [sendingNotif, setSendingNotif] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const [convRes, contactRes, targetsRes] = await Promise.all([
        api.listConversations(),
        api.listContacts(),
        api.listNotificationTargets().catch(() => ({ devices: [], pushTargets: [], contacts: [] })),
      ]);
      setConversations(convRes.conversations);
      setContacts(contactRes.contacts);
      setTargets(targetsRes);
      if (!activeConvId && convRes.conversations[0]) {
        setActiveConvId(convRes.conversations[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load chats.");
    }
  }, [api, activeConvId]);

  const loadMessages = useCallback(async () => {
    if (!activeConvId) return;
    try {
      const res = await api.listMessages(activeConvId, search ? { search } : undefined);
      setMessages(res.messages);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load messages.");
    }
  }, [api, activeConvId, search]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, realtimeTick]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages, realtimeTick]);

  // Lightweight fallback sync every 3.5s while visible so Render/mobile proxy drops never stall chat updates.
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void loadOverview();
        void loadMessages();
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [loadOverview, loadMessages]);

  async function handleOpenSelfChat(): Promise<void> {
    setError(null);
    try {
      const res = await api.createConversation();
      setActiveConvId(res.conversation.id);
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not open My Devices chat.");
    }
  }

  async function handleStartContactChat(peerUserId: string): Promise<void> {
    setError(null);
    try {
      const res = await api.createConversation(peerUserId);
      setActiveConvId(res.conversation.id);
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not start conversation.");
    }
  }

  function parseDeviceOrPushSelection(value: string): {
    targetDeviceId?: string;
    targetSubscriptionId?: string;
  } {
    if (value.startsWith("device:")) {
      return { targetDeviceId: value.slice("device:".length) };
    }
    if (value.startsWith("push:")) {
      return { targetSubscriptionId: value.slice("push:".length) };
    }
    return {};
  }

  async function handleSend(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!activeConvId || !draft.trim()) return;
    setError(null);
    const clientMessageId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    const targetOpts = activeConv?.isSelfConversation
      ? parseDeviceOrPushSelection(messageTargetValue)
      : {};
    try {
      await api.sendMessage({
        conversationId: activeConvId,
        clientMessageId,
        textContent: draft,
        ...(replyTo ? { replyToMessageId: replyTo.id } : {}),
        ...targetOpts,
      });
      setDraft("");
      setReplyTo(null);
      await loadMessages();
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Message failed to send.");
    }
  }

  async function handleSendCustomNotification(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!notifTargetValue || !notifMessage.trim()) return;
    setError(null);
    setNotifStatus(null);
    setSendingNotif(true);
    try {
      const payload: {
        recipientUserId?: string;
        targetDeviceId?: string;
        targetSubscriptionId?: string;
        title?: string;
        message: string;
      } = {
        title: notifTitle.trim() || "KIGLY",
        message: notifMessage.trim(),
      };
      if (notifTargetValue.startsWith("contact:")) {
        payload.recipientUserId = notifTargetValue.slice("contact:".length);
      } else if (notifTargetValue !== "all") {
        Object.assign(payload, parseDeviceOrPushSelection(notifTargetValue));
      }
      await api.sendCustomNotification(payload);
      setNotifMessage("");
      setNotifStatus("Notification sent only to the selected recipient.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not send notification.");
    } finally {
      setSendingNotif(false);
    }
  }

  async function handleCreateInvite(): Promise<void> {
    setError(null);
    try {
      const res = await api.createContactInvite();
      setGeneratedInvite(res.inviteCode);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Invite generation failed.");
    }
  }

  async function handleRedeemInvite(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    try {
      await api.redeemContactInvite(redeemCode);
      setRedeemCode("");
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not redeem invite.");
    }
  }

  const localEndpoint = api.getLocalPushEndpoint();
  const otherDevices = targets.devices.filter((d) => !d.isSelfDevice);
  const otherPushTargets = targets.pushTargets.filter((p) => p.endpoint !== localEndpoint);
  const activeConv = conversations.find((c) => c.id === activeConvId) ?? null;

  return (
    <div className="kigly-chats-grid">
      <div>
        <div className="kigly-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Conversations</h2>
            <button type="button" className="kigly-btn kigly-btn-secondary" onClick={handleOpenSelfChat}>
              My Devices
            </button>
          </div>

          <ul style={{ listStyle: "none", padding: 0, marginTop: 12 }}>
            {conversations.map((c) => (
              <li key={c.id} style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  className="kigly-nav-btn"
                  style={{ width: "100%" }}
                  aria-current={activeConvId === c.id ? "page" : undefined}
                  onClick={() => setActiveConvId(c.id)}
                >
                  <div>{c.displayTitle}</div>
                  {c.lastMessagePreview && (
                    <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                      {c.lastMessagePreview}
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="kigly-card">
          <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Send Notification</h2>
          <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginTop: 0 }}>
            Alert a chosen device by name or an accepted contact. Never notifies the sending device.
          </p>
          {notifStatus && (
            <div role="status" className="kigly-banner kigly-banner-success">
              {notifStatus}
            </div>
          )}
          <form onSubmit={handleSendCustomNotification}>
            <label className="kigly-field">
              <span>Send to</span>
              <select
                className="kigly-input"
                value={notifTargetValue}
                onChange={(e) => setNotifTargetValue(e.target.value)}
                required
              >
                <option value="">Select device or contact...</option>
                {otherDevices.map((d) => (
                  <option key={d.key} value={d.key}>
                    {formatTargetDeviceLabel(d.label, d.platform, d.isOnline)}
                  </option>
                ))}
                {otherPushTargets.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label} (Web Push)
                  </option>
                ))}
                {targets.contacts.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label} (Contact)
                  </option>
                ))}
                <option value="all">All other connected devices</option>
              </select>
            </label>
            {otherDevices.length === 0 && otherPushTargets.length === 0 && (
              <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: -4 }}>
                Pair another device under <strong>Devices</strong> or enable browser alerts there so
                it appears here by name.
              </p>
            )}
            <label className="kigly-field">
              <span>Title (optional)</span>
              <input
                className="kigly-input"
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="KIGLY"
                maxLength={120}
              />
            </label>
            <label className="kigly-field">
              <span>Notification message</span>
              <input
                className="kigly-input"
                value={notifMessage}
                onChange={(e) => setNotifMessage(e.target.value)}
                placeholder="Write a notification to send..."
                maxLength={500}
                required
              />
            </label>
            <button
              className="kigly-btn"
              type="submit"
              disabled={sendingNotif || !notifTargetValue || !notifMessage.trim()}
            >
              {sendingNotif ? "Sending..." : "Send notification"}
            </button>
          </form>
        </div>

        <details className="kigly-card">
          <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "1.02rem" }}>
            Contacts &amp; Invites
          </summary>
          <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginTop: 10 }}>
            <strong>For adding a different user account only</strong> (with a{" "}
            <code>KIGLY-...</code> code). To link your own phone &amp; laptop, use{" "}
            <strong>Devices → Add a device</strong>.
          </p>
          <button
            type="button"
            className="kigly-btn"
            style={{ width: "100%", marginBottom: 10 }}
            onClick={handleCreateInvite}
          >
            Create invite code
          </button>
          {generatedInvite && (
            <div className="kigly-banner kigly-banner-success">
              Share code: <code>{generatedInvite}</code>
            </div>
          )}

          <form onSubmit={handleRedeemInvite} style={{ display: "flex", gap: 6, marginBottom: 12 }}>
            <input
              className="kigly-input"
              placeholder="Enter KIGLY-... invite code"
              value={redeemCode}
              onChange={(e) => setRedeemCode(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
              required
            />
            <button type="submit" className="kigly-btn kigly-btn-secondary">
              Join
            </button>
          </form>

          {contacts.map((c) => (
            <div
              key={c.id}
              style={{
                padding: "8px 0",
                borderTop: "1px solid var(--border)",
                fontSize: "0.86rem",
              }}
            >
              <strong>{c.nickname ?? c.peerDisplayName}</strong> ({c.status})
              <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                {c.status === "pending" && c.direction === "incoming" && (
                  <>
                    <button
                      type="button"
                      className="kigly-btn"
                      onClick={() => api.acceptContact(c.id).then(() => loadOverview())}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="kigly-btn kigly-btn-secondary"
                      onClick={() => api.rejectContact(c.id).then(() => loadOverview())}
                    >
                      Reject
                    </button>
                  </>
                )}
                {c.status === "accepted" && (
                  <button
                    type="button"
                    className="kigly-btn kigly-btn-secondary"
                    onClick={() => handleStartContactChat(c.peerUserId)}
                  >
                    Message
                  </button>
                )}
              </div>
            </div>
          ))}
        </details>
      </div>

      <div className="kigly-card kigly-chat-thread">
        {error && <div role="alert" className="kigly-banner kigly-banner-error">{error}</div>}

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <input
            className="kigly-input"
            placeholder="Search messages..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1 }}
          />
        </div>

        <div style={{ flex: 1, overflowY: "auto", marginBottom: 14 }}>
          {!activeConvId ? (
            <p style={{ color: "var(--text-muted)" }}>
              Select a conversation or click "My Devices" to message your own paired devices.
            </p>
          ) : messages.length === 0 ? (
            <p style={{ color: "var(--text-muted)" }}>No messages yet. Say hello!</p>
          ) : (
            messages.map((m) => {
              const isMine = m.senderUserId === currentUserId;
              return (
                <div
                  key={m.id}
                  style={{
                    padding: "10px 14px",
                    borderRadius: 12,
                    marginBottom: 8,
                    background: isMine ? "var(--lavender-soft)" : "var(--blush-soft)",
                  }}
                >
                  {m.deletedAt ? (
                    <em style={{ color: "var(--text-muted)" }}>Message deleted</em>
                  ) : (
                    <div>
                      {m.messageType === "image" && m.attachmentId && (
                        <div style={{ marginBottom: m.textContent ? 6 : 0 }}>
                          {imageUrls[m.attachmentId] ? (
                            <a
                              href={imageUrls[m.attachmentId]}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <img
                                src={imageUrls[m.attachmentId]}
                                alt="Shared attachment"
                                style={{ maxWidth: 260, maxHeight: 220, borderRadius: 10, display: "block" }}
                              />
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="kigly-btn kigly-btn-secondary"
                              onClick={() => {
                                const aid = m.attachmentId!;
                                api
                                  .getAttachmentDownloadUrl(aid)
                                  .then((res) =>
                                    setImageUrls((prev) => ({ ...prev, [aid]: res.downloadUrl })),
                                  )
                                  .catch((err) =>
                                    setError(
                                      err instanceof ApiClientError
                                        ? err.message
                                        : "Could not authorize image.",
                                    ),
                                  );
                              }}
                            >
                              View private image
                            </button>
                          )}
                        </div>
                      )}
                      {m.textContent && <div>{m.textContent}</div>}
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "0.75rem",
                      color: "var(--text-muted)",
                      marginTop: 6,
                    }}
                  >
                    <span>
                      {new Date(m.createdAt).toLocaleTimeString()} ·{" "}
                      <strong>{m.deliveryState}</strong>
                    </span>
                    {!m.deletedAt && (
                      <span style={{ display: "flex", gap: 8 }}>
                        <button type="button" onClick={() => setReplyTo(m)}>
                          Reply
                        </button>
                        {isMine && (
                          <button
                            type="button"
                            onClick={() => api.deleteMessage(m.id).then(() => loadMessages())}
                          >
                            Delete
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {activeConvId && (
          <form onSubmit={handleSend}>
            {activeConv?.isSelfConversation && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginBottom: 8,
                  flexWrap: "wrap",
                  fontSize: "0.84rem",
                }}
              >
                <span style={{ color: "var(--text-muted)" }}>Notify device:</span>
                <select
                  aria-label="Notify recipient device"
                  className="kigly-input"
                  value={messageTargetValue}
                  onChange={(e) => setMessageTargetValue(e.target.value)}
                  style={{ width: "auto", minWidth: 210, padding: "6px 10px" }}
                >
                  <option value="">All other connected devices</option>
                  {otherDevices.map((d) => (
                    <option key={d.key} value={d.key}>
                      {formatTargetDeviceLabel(d.label, d.platform, d.isOnline)}
                    </option>
                  ))}
                  {otherPushTargets.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.label} (Web Push)
                    </option>
                  ))}
                </select>
              </div>
            )}
            {replyTo && (
              <div style={{ fontSize: "0.8rem", marginBottom: 6, color: "var(--text-muted)" }}>
                Replying to: "{replyTo.textContent}"{" "}
                <button type="button" onClick={() => setReplyTo(null)}>
                  Cancel
                </button>
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="kigly-input"
                placeholder="Write a warm message..."
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                style={{ flex: 1 }}
              />
              <button className="kigly-btn" type="submit">
                Send
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
