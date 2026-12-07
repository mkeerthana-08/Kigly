import React, { useCallback, useEffect, useState } from "react";
import type { ContactRecord, DeviceRecord } from "../../../../packages/shared/src/index.ts";
import {
  ApiClientError,
  type KiglyApiClient,
  type NotificationTargetsResponse,
} from "../lib/api.ts";

export interface DevicesPanelProps {
  api: KiglyApiClient;
  realtimeTick: number;
  onOpenChat?: (conversationId: string) => void;
}

export function DevicesPanel({
  api,
  realtimeTick,
  onOpenChat,
}: DevicesPanelProps): React.ReactElement {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [pushTargets, setPushTargets] = useState<NotificationTargetsResponse["pushTargets"]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [redeemCode, setRedeemCode] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [devRes, contactRes, targetsRes] = await Promise.all([
        api.listDevices(),
        api.listContacts(),
        api.listNotificationTargets().catch(() => ({ devices: [], pushTargets: [], contacts: [] })),
      ]);
      setDevices(devRes.devices);
      setContacts(contactRes.contacts);
      setPushTargets(targetsRes.pushTargets);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load devices & contacts.");
    }
  }, [api]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, realtimeTick]);

  async function handleCreateInvite(): Promise<void> {
    setError(null);
    setNotice(null);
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
    setNotice(null);
    try {
      await api.redeemContactInvite(redeemCode);
      setRedeemCode("");
      setNotice("Invite request sent! Waiting for approval.");
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not redeem invite.");
    }
  }

  async function handleStartContactChat(peerUserId: string): Promise<void> {
    setError(null);
    try {
      const res = await api.createConversation(peerUserId);
      onOpenChat?.(res.conversation.id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not open contact chat.");
    }
  }

  async function handleRenameSubmit(e: React.FormEvent, deviceId: string): Promise<void> {
    e.preventDefault();
    setError(null);
    try {
      await api.renameDevice(deviceId, renameValue);
      setRenameId(null);
      setRenameValue("");
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Rename failed.");
    }
  }

  async function handleRevokeConfirm(deviceId: string): Promise<void> {
    setError(null);
    try {
      await api.revokeDevice(deviceId);
      setConfirmRevokeId(null);
      setNotice("Device revoked and disconnected.");
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Revocation failed.");
    }
  }

  const localEndpoint = api.getLocalPushEndpoint();

  return (
    <>
      {error && <div role="alert" className="kigly-banner kigly-banner-error">{error}</div>}
      {notice && <div role="status" className="kigly-banner kigly-banner-success">{notice}</div>}

      <div className="kigly-card">
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Contacts &amp; Invites</h1>
        <p style={{ marginTop: 0, color: "var(--text-muted)" }}>
          Connect with another KIGLY user account using a <code>KIGLY-...</code> invite code.
          Every connection requires explicit acceptance before chatting or sending alerts.
        </p>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <button type="button" className="kigly-btn" onClick={handleCreateInvite}>
            Create invite code
          </button>
        </div>

        {generatedInvite && (
          <div className="kigly-banner kigly-banner-success">
            Share invite code: <code>{generatedInvite}</code>
          </div>
        )}

        <form onSubmit={handleRedeemInvite} style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
          <input
            className="kigly-input"
            placeholder="Enter KIGLY-... invite code"
            value={redeemCode}
            onChange={(e) => setRedeemCode(e.target.value)}
            style={{ flex: 1, minWidth: 200 }}
            required
          />
          <button type="submit" className="kigly-btn kigly-btn-secondary">
            Join
          </button>
        </form>

        <h2 style={{ fontSize: "1.05rem", marginBottom: 8 }}>Contacts ({contacts.length})</h2>
        {contacts.length === 0 ? (
          <p style={{ color: "var(--text-muted)", marginBottom: 0 }}>
            No contacts yet. Create an invite code or enter one above to connect.
          </p>
        ) : (
          contacts.map((c) => (
            <div
              key={c.id}
              style={{
                padding: "10px 0",
                borderTop: "1px solid var(--border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div>
                <strong>{c.nickname ?? c.peerDisplayName}</strong>{" "}
                <span className="kigly-pill">{c.status}</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {c.status === "pending" && c.direction === "incoming" && (
                  <>
                    <button
                      type="button"
                      className="kigly-btn"
                      onClick={() => api.acceptContact(c.id).then(() => refreshAll())}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="kigly-btn kigly-btn-secondary"
                      onClick={() => api.rejectContact(c.id).then(() => refreshAll())}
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
          ))
        )}
      </div>

      <div className="kigly-card">
        <h2 style={{ marginTop: 0 }}>Connected Devices ({devices.length + pushTargets.length})</h2>
        <p style={{ color: "var(--text-muted)" }}>
          Sign in on your phone and laptop with your username &amp; password (and enable alerts) so
          each device shows up below and can be selected by name in <strong>Chats</strong> and{" "}
          <strong>Share</strong>.
        </p>

        {pushTargets.length > 0 && (
          <ul style={{ listStyle: "none", padding: 0, margin: "0 0 12px" }}>
            {pushTargets.map((p) => (
              <li
                key={p.key}
                style={{
                  padding: "10px 0",
                  borderTop: "1px solid var(--border)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <strong>{p.label}</strong>
                <span className="kigly-pill">
                  {p.endpoint === localEndpoint ? "This device · Alerts active" : "Alerts active"}
                </span>
              </li>
            ))}
          </ul>
        )}

        {devices.length === 0 && pushTargets.length === 0 ? (
          <p style={{ color: "var(--text-muted)", marginBottom: 0 }}>
            No registered alert devices yet. Sign in on your phone or laptop and click{" "}
            <strong>Enable pop-ups</strong>.
          </p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {devices.map((d) => (
              <li
                key={d.id}
                style={{
                  padding: "14px 0",
                  borderTop: "1px solid var(--border)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{d.deviceName}</strong>
                    <span className="kigly-pill">
                      {d.deviceStatus === "revoked"
                        ? "Revoked"
                        : d.isOnline
                          ? "Online"
                          : "Offline"}
                    </span>
                  </div>
                  <div style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginTop: 4 }}>
                    {d.platform} · Last active: {new Date(d.lastSeenAt).toLocaleString()}
                  </div>

                  {renameId === d.id && (
                    <form
                      onSubmit={(e) => handleRenameSubmit(e, d.id)}
                      style={{ display: "flex", gap: 8, marginTop: 8 }}
                    >
                      <input
                        className="kigly-input"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        placeholder="New device name"
                        required
                      />
                      <button className="kigly-btn" type="submit">
                        Save
                      </button>
                      <button
                        type="button"
                        className="kigly-btn kigly-btn-secondary"
                        onClick={() => setRenameId(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </div>

                {d.deviceStatus === "active" && (
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="kigly-btn kigly-btn-secondary"
                      onClick={() => {
                        setRenameId(d.id);
                        setRenameValue(d.deviceName);
                      }}
                    >
                      Rename
                    </button>
                    {confirmRevokeId === d.id ? (
                      <>
                        <button
                          type="button"
                          className="kigly-btn kigly-btn-danger"
                          onClick={() => handleRevokeConfirm(d.id)}
                        >
                          Confirm revoke
                        </button>
                        <button
                          type="button"
                          className="kigly-btn kigly-btn-secondary"
                          onClick={() => setConfirmRevokeId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="kigly-btn kigly-btn-danger"
                        onClick={() => setConfirmRevokeId(d.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
