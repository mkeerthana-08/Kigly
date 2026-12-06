import React, { useCallback, useEffect, useState } from "react";
import type { DeviceRecord, PairingSessionSummary } from "../../../../packages/shared/src/index.ts";
import { ApiClientError, type KiglyApiClient } from "../lib/api.ts";

export interface DevicesPanelProps {
  api: KiglyApiClient;
  realtimeTick: number;
}

export function DevicesPanel({ api, realtimeTick }: DevicesPanelProps): React.ReactElement {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [pending, setPending] = useState<PairingSessionSummary[]>([]);
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [devRes, pendRes] = await Promise.all([
        api.listDevices(),
        api.listPendingPairings(),
      ]);
      setDevices(devRes.devices);
      setPending(pendRes.pending.filter((p) => p.status === "pending_approval"));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load devices.");
    }
  }, [api]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, realtimeTick]);

  useEffect(() => {
    if (!pairingCode) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.ceil((Date.parse(pairingCode.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(diff);
      if (diff === 0) {
        setPairingCode(null);
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pairingCode]);

  async function handleGenerateCode(): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const res = await api.createPairingCode();
      setPairingCode({ code: res.pairingCode, expiresAt: res.expiresAt });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create pairing code.");
    }
  }

  async function handleApprove(sessionId: string): Promise<void> {
    setError(null);
    try {
      const res = await api.approvePairing(sessionId);
      setNotice(`Approved "${res.device.deviceName}".`);
      setPairingCode(null);
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not approve device.");
    }
  }

  async function handleReject(sessionId: string): Promise<void> {
    setError(null);
    try {
      await api.rejectPairing(sessionId);
      setNotice("Pairing request rejected.");
      await refreshAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not reject request.");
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

  return (
    <>
      {error && <div role="alert" className="kigly-banner kigly-banner-error">{error}</div>}
      {notice && <div role="status" className="kigly-banner kigly-banner-success">{notice}</div>}

      <div className="kigly-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h1 style={{ marginTop: 0, marginBottom: 4 }}>Connected Devices</h1>
            <p style={{ margin: 0, color: "var(--text-muted)" }}>
              Every paired device requires your explicit approval and can be revoked immediately.
            </p>
          </div>
          <button type="button" className="kigly-btn" onClick={handleGenerateCode}>
            Add a device
          </button>
        </div>

        {pairingCode && (
          <div
            style={{
              marginTop: 16,
              padding: 16,
              borderRadius: 12,
              background: "var(--lavender-soft)",
              border: "1px solid var(--lavender)",
            }}
          >
            <div style={{ fontSize: "0.9rem", color: "var(--text-muted)" }}>
              On your phone or other device, open KIGLY → Sign In → click <strong>Connect a device</strong> and enter this 6-digit code (expires in {secondsLeft}s):
            </div>
            <div style={{ fontSize: "2rem", fontWeight: 700, letterSpacing: "0.18em", marginTop: 4 }}>
              {pairingCode.code}
            </div>
          </div>
        )}
      </div>

      {pending.length > 0 && (
        <div className="kigly-card">
          <h2>Pending Pairing Approval</h2>
          {pending.map((p) => (
            <div
              key={p.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                padding: "12px 0",
                borderTop: "1px solid var(--border)",
              }}
            >
              <div>
                <strong>{p.requestingDeviceName ?? "Unknown device"}</strong>
                <div style={{ fontSize: "0.86rem", color: "var(--text-muted)" }}>
                  Platform: {p.requestingPlatform}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="kigly-btn" onClick={() => handleApprove(p.id)}>
                  Approve
                </button>
                <button
                  type="button"
                  className="kigly-btn kigly-btn-secondary"
                  onClick={() => handleReject(p.id)}
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="kigly-card">
        <h2>My Paired Devices ({devices.length})</h2>
        {devices.length === 0 ? (
          <p style={{ color: "var(--text-muted)" }}>
            No paired devices yet. Click "Add a device" to pair your Windows laptop or phone.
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
