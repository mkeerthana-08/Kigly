import React, { useCallback, useEffect, useState } from "react";
import type {
  ContactRecord,
  NotificationHistoryItem,
  NotificationPreferenceRecord,
} from "../../../../packages/shared/src/index.ts";
import { ApiClientError, type KiglyApiClient } from "../lib/api.ts";
import { useInstallApp } from "../lib/install.ts";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  subscribeDeviceToWebPush,
  unlockNotificationAudio,
  type BrowserNotificationState,
} from "../lib/notifications.ts";

export interface NotificationsPanelProps {
  api: KiglyApiClient;
  realtimeTick: number;
  onPermissionChange?: (perm: BrowserNotificationState) => void;
}

export function NotificationsPanel({
  api,
  realtimeTick,
  onPermissionChange,
}: NotificationsPanelProps): React.ReactElement {
  const [settings, setSettings] = useState<NotificationPreferenceRecord | null>(null);
  const [history, setHistory] = useState<NotificationHistoryItem[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [permission, setPermission] = useState<BrowserNotificationState>(
    getBrowserNotificationPermission,
  );
  const { installed, isIos, installApp } = useInstallApp();
  const [testing, setTesting] = useState(false);
  const [sendingCustom, setSendingCustom] = useState(false);
  const [customTarget, setCustomTarget] = useState<string>("self");
  const [customTitle, setCustomTitle] = useState("");
  const [customMessage, setCustomMessage] = useState("");
  const [pushCount, setPushCount] = useState<number | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, hRes, cRes, pushRes] = await Promise.all([
        api.getNotificationSettings(),
        api.listNotificationHistory(),
        api.listContacts(),
        api.getVapidPublicKey().catch(() => null),
      ]);
      setSettings(sRes.settings);
      setHistory(hRes.notifications);
      setContacts(cRes.contacts.filter((c) => c.status === "accepted"));
      if (pushRes) setPushCount(pushRes.subscriptionCount);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load notifications.");
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, realtimeTick]);

  async function savePatch(
    patch: Parameters<KiglyApiClient["updateNotificationSettings"]>[0],
  ): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateNotificationSettings(patch);
      setSettings(res.settings);
      setNotice("Notification preferences saved.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update preferences.");
    }
  }

  async function handleMarkAllRead(): Promise<void> {
    setError(null);
    try {
      await api.markAllNotificationsRead();
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not mark notifications read.");
    }
  }

  async function handleEnablePopups(): Promise<void> {
    unlockNotificationAudio();
    setError(null);
    setNotice(null);
    const nextPerm = await requestBrowserNotificationPermission();
    setPermission(nextPerm);
    onPermissionChange?.(nextPerm);
    if (nextPerm === "granted") {
      const pushRes = await subscribeDeviceToWebPush(api);
      if (pushRes.ok) {
        setPushCount(pushRes.subscriptionCount);
        setPushNote(null);
        setNotice("Device pop-ups and background Web Push enabled on this device.");
      } else {
        setPushNote(pushRes.reason ?? null);
        setNotice("Browser pop-ups enabled on this device.");
      }
    } else if (nextPerm === "denied") {
      setError("Browser blocked pop-ups. Allow notifications in site settings.");
    }
  }

  async function handleSendTestPopup(): Promise<void> {
    unlockNotificationAudio();
    setError(null);
    setNotice(null);
    setTesting(true);
    try {
      const res = await api.sendTestNotification();
      if (res.suppressedByPolicy) {
        setNotice("DND / Quiet Hours is active — test alert logged quietly in Notification History.");
      } else {
        setNotice(
          `Test pop-up sent to active devices${res.webPushCount ? ` + ${res.webPushCount} background push device(s)` : ""}.`,
        );
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not send test pop-up.");
    } finally {
      setTesting(false);
    }
  }

  async function handleSendCustom(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!customMessage.trim()) return;
    unlockNotificationAudio();
    setError(null);
    setNotice(null);
    setSendingCustom(true);
    try {
      const res = await api.sendCustomNotification({
        ...(customTarget !== "self" ? { recipientUserId: customTarget } : {}),
        ...(customTitle.trim() ? { title: customTitle.trim() } : {}),
        message: customMessage.trim(),
      });
      setCustomMessage("");
      if (res.suppressedByPolicy) {
        setNotice("Recipient DND / Quiet Hours or mute is active — delivered quietly to history.");
      } else {
        setNotice(
          `Notification sent across devices${res.webPushCount ? ` (${res.webPushCount} background push delivered)` : ""}!`,
        );
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not send notification.");
    } finally {
      setSendingCustom(false);
    }
  }

  return (
    <>
      {error && <div role="alert" className="kigly-banner kigly-banner-error">{error}</div>}
      {notice && <div role="status" className="kigly-banner kigly-banner-success">{notice}</div>}

      <div className="kigly-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: "0 0 4px" }}>Device Pop-up Alerts</h2>
            <div style={{ fontSize: "0.9rem", color: "var(--text-muted)" }}>
              Mode: <strong>{installed ? "Installed App" : "Web Browser"}</strong> · Alerts:{" "}
              <strong>
                {permission === "granted"
                  ? "Enabled (OS + in-app pop-ups)"
                  : permission === "denied"
                    ? "Blocked in settings (in-app pop-ups active)"
                    : permission === "default"
                      ? isIos && !installed
                        ? "Install to Home Screen first on iPhone/iPad"
                        : "Permission not granted yet (in-app pop-ups active)"
                      : "In-app pop-ups active"}
              </strong>
              {pushCount !== null && (
                <>
                  {" · "}Background Web Push: <strong>{pushCount} device(s) subscribed</strong>
                </>
              )}
            </div>
            {pushNote && (
              <div style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginTop: 4 }}>
                {pushNote}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {!installed && (
              <button type="button" className="kigly-btn kigly-btn-secondary" onClick={() => void installApp()}>
                Install App
              </button>
            )}
            {permission === "default" && (
              <button type="button" className="kigly-btn" onClick={() => void handleEnablePopups()}>
                Enable pop-ups
              </button>
            )}
            <button
              type="button"
              className="kigly-btn kigly-btn-secondary"
              disabled={testing}
              onClick={() => void handleSendTestPopup()}
            >
              {testing ? "Sending..." : "Send test pop-up"}
            </button>
          </div>
        </div>
      </div>

      <div className="kigly-card">
        <h2 style={{ marginTop: 0 }}>Send Notification Across Devices</h2>
        <p style={{ color: "var(--text-muted)", marginTop: 0, fontSize: "0.9rem" }}>
          Send an alert directly to all of your devices (or an accepted contact). Respects DND / Quiet Hours.
        </p>
        <form onSubmit={handleSendCustom}>
          <label className="kigly-field">
            <span>Send to</span>
            <select
              className="kigly-input"
              value={customTarget}
              onChange={(e) => setCustomTarget(e.target.value)}
            >
              <option value="self">All my connected devices</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.peerUserId}>
                  {c.nickname ?? c.peerDisplayName}
                </option>
              ))}
            </select>
          </label>
          <label className="kigly-field">
            <span>Title (optional)</span>
            <input
              className="kigly-input"
              placeholder="KIGLY"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              maxLength={60}
            />
          </label>
          <label className="kigly-field">
            <span>Notification message</span>
            <input
              className="kigly-input"
              placeholder="Write a notification to send..."
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              maxLength={160}
              required
            />
          </label>
          <button type="submit" className="kigly-btn" disabled={sendingCustom}>
            {sendingCustom ? "Sending..." : "Send notification"}
          </button>
        </form>
      </div>

      {settings && (
        <div className="kigly-card">
          <h1 style={{ marginTop: 0 }}>Notifications &amp; Quiet Hours</h1>
          <p style={{ color: "var(--text-muted)" }}>
            KIGLY respects your preferences and operating-system Focus/Do Not Disturb settings.
            Disabled or quiet-hour messages are still stored safely for when you open KIGLY.
          </p>

          <div style={{ display: "grid", gap: 10, marginBottom: 16 }}>
            <label>
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => savePatch({ enabled: e.target.checked })}
              />{" "}
              Enable KIGLY notifications
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.showPreview}
                onChange={(e) => savePatch({ showPreview: e.target.checked })}
              />{" "}
              Show message preview in alerts
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.soundEnabled}
                onChange={(e) => savePatch({ soundEnabled: e.target.checked })}
              />{" "}
              Notification sound
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.messageAlertsEnabled}
                onChange={(e) => savePatch({ messageAlertsEnabled: e.target.checked })}
              />{" "}
              Text message alerts
            </label>
            <label>
              <input
                type="checkbox"
                checked={settings.imageAlertsEnabled}
                onChange={(e) => savePatch({ imageAlertsEnabled: e.target.checked })}
              />{" "}
              Image arrival alerts
            </label>
          </div>

          <h2>Quiet Hours</h2>
          <label style={{ display: "block", marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={settings.quietHours.enabled}
              onChange={(e) =>
                savePatch({ quietHours: { enabled: e.target.checked } })
              }
            />{" "}
            Silence alerts during quiet hours
          </label>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <label className="kigly-field">
              <span>Start (HH:MM)</span>
              <input
                className="kigly-input"
                value={settings.quietHours.startLocalTime}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    quietHours: { ...settings.quietHours, startLocalTime: e.target.value },
                  })
                }
              />
            </label>
            <label className="kigly-field">
              <span>End (HH:MM)</span>
              <input
                className="kigly-input"
                value={settings.quietHours.endLocalTime}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    quietHours: { ...settings.quietHours, endLocalTime: e.target.value },
                  })
                }
              />
            </label>
            <label className="kigly-field">
              <span>Timezone (IANA)</span>
              <input
                className="kigly-input"
                value={settings.quietHours.timezone}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    quietHours: { ...settings.quietHours, timezone: e.target.value },
                  })
                }
              />
            </label>
          </div>
          <button
            type="button"
            className="kigly-btn"
            onClick={() => savePatch({ quietHours: settings.quietHours })}
          >
            Save quiet hours
          </button>

          {contacts.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <h3>Per-contact mute</h3>
              {contacts.map((c) => {
                const isMuted = settings.mutedContactUserIds.includes(c.peerUserId);
                return (
                  <label key={c.id} style={{ display: "block", marginBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={isMuted}
                      onChange={(e) => {
                        const nextMuted = e.target.checked
                          ? [...settings.mutedContactUserIds, c.peerUserId]
                          : settings.mutedContactUserIds.filter((id) => id !== c.peerUserId);
                        void savePatch({ mutedContactUserIds: nextMuted });
                      }}
                    />{" "}
                    Mute alerts from {c.nickname ?? c.peerDisplayName}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="kigly-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ marginTop: 0 }}>Notification History</h2>
          <button
            type="button"
            className="kigly-btn kigly-btn-secondary"
            onClick={handleMarkAllRead}
          >
            Mark all read
          </button>
        </div>

        {history.length === 0 ? (
          <p style={{ color: "var(--text-muted)" }}>No notifications yet.</p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {history.map((item) => (
              <li
                key={item.id}
                style={{
                  padding: "10px 0",
                  borderTop: "1px solid var(--border)",
                  opacity: item.readAt ? 0.72 : 1,
                }}
              >
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <strong>{item.title}</strong>
                  <span className="kigly-pill">{item.category}</span>
                  {item.suppressedByPolicy && (
                    <span className="kigly-pill">Delivered quietly</span>
                  )}
                </div>
                <div>{item.body}</div>
                <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                  {new Date(item.createdAt).toLocaleString()}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
