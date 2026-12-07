import React, { useEffect, useRef, useState } from "react";
import {
  APP_NAME,
  RETENTION_POLICIES,
  SOCKET_EVENTS,
  type NotificationHistoryItem,
  type RetentionPolicy,
  type UserProfile,
} from "../../../../packages/shared/src/index.ts";
import { KiglyLogo } from "../components/KiglyLogo.tsx";
import { ApiClientError, type AuditActivityItem, type KiglyApiClient } from "../lib/api.ts";
import { useInstallApp } from "../lib/install.ts";
import {
  getBrowserNotificationPermission,
  playNotificationChime,
  requestBrowserNotificationPermission,
  showDevicePopupNotification,
  subscribeDeviceToWebPush,
  unlockNotificationAudio,
  type BrowserNotificationState,
} from "../lib/notifications.ts";
import { ChatsPanel } from "./ChatsPanel.tsx";
import { DevicesPanel } from "./DevicesPanel.tsx";
import { NotificationsPanel } from "./NotificationsPanel.tsx";
import { SharePanel } from "./SharePanel.tsx";

type NavTab = "home" | "chats" | "share" | "devices" | "notifications" | "settings";

export interface DashboardShellProps {
  api: KiglyApiClient;
  user: UserProfile;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onSignedOut: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: "home", label: "Home" },
  { id: "chats", label: "Chats" },
  { id: "share", label: "Share" },
  { id: "devices", label: "Devices" },
  { id: "notifications", label: "Notifications" },
  { id: "settings", label: "Settings" },
];

export function DashboardShell({
  api,
  user,
  theme,
  onToggleTheme,
  onSignedOut,
}: DashboardShellProps): React.ReactElement {
  const [tab, setTab] = useState<NavTab>("home");
  const [selectedChatConvId, setSelectedChatConvId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile>(user);
  const [apiReady, setApiReady] = useState<string>("Checking...");
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [toasts, setToasts] = useState<Array<{ id: string; title: string; body: string }>>([]);
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationState>(
    getBrowserNotificationPermission,
  );
  const [dismissedPrompt, setDismissedPrompt] = useState(false);
  const {
    installed,
    isIos,
    showManualHelp,
    setShowManualHelp,
    installApp,
  } = useInstallApp();
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const historyPrimedRef = useRef(false);
  const soundEnabledRef = useRef(true);
  const [activity, setActivity] = useState<AuditActivityItem[]>([]);
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [deletePw, setDeletePw] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getHealth()
      .then((h) => setApiReady(h.status === "ready" ? "Connected" : "Degraded"))
      .catch(() => setApiReady("Offline"));

    let disposed = false;
    let activeWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let backoffMs = 1500;
    const toastTimers = new Set<ReturnType<typeof setTimeout>>();

    const triggerAlert = (
      notif: NotificationHistoryItem,
      soundEnabled: boolean,
      isTest: boolean,
      clientMessageId?: string | null,
      senderTabId?: string | null,
      targetDeviceId?: string | null,
    ) => {
      if (notif.suppressedByPolicy) return;
      if (seenAlertIdsRef.current.has(notif.id)) return;
      seenAlertIdsRef.current.add(notif.id);
      if (seenAlertIdsRef.current.size > 300) {
        const oldest = seenAlertIdsRef.current.values().next().value;
        if (oldest) seenAlertIdsRef.current.delete(oldest);
      }
      if (!isTest) {
        if (senderTabId && senderTabId === api.getTabId()) return;
        if (api.wasRecentlySentByTab(notif.messageId, clientMessageId, notif.id)) return;
      }
      const myDeviceId = api.getSession()?.device?.id;
      if (targetDeviceId && myDeviceId && targetDeviceId !== myDeviceId) {
        return;
      }

      const toastId = notif.id;
      setToasts((prev) => [
        { id: toastId, title: notif.title, body: notif.body },
        ...prev.filter((x) => x.id !== toastId).slice(0, 3),
      ]);
      const timer = setTimeout(() => {
        toastTimers.delete(timer);
        setToasts((prev) => prev.filter((x) => x.id !== toastId));
      }, 6500);
      toastTimers.add(timer);

      void showDevicePopupNotification({
        title: notif.title,
        body: notif.body,
        tag: notif.messageId ?? notif.id,
        onFocusApp: () => setTab(isTest ? "notifications" : "chats"),
      });
      if (soundEnabled) {
        playNotificationChime();
      }
    };

    const syncCatchupNotifications = async () => {
      if (disposed) return;
      try {
        const [histRes, prefRes] = await Promise.all([
          api.listNotificationHistory(),
          api.getNotificationSettings(),
        ]);
        if (disposed) return;
        soundEnabledRef.current = prefRes.settings.soundEnabled;

        if (!historyPrimedRef.current) {
          for (const item of histRes.notifications) {
            seenAlertIdsRef.current.add(item.id);
          }
          historyPrimedRef.current = true;
          return;
        }

        // Fire pop-up catch-up for any unread notification that arrived while WS was reconnecting/asleep
        const unseen = histRes.notifications
          .filter((item) => !item.readAt && !seenAlertIdsRef.current.has(item.id))
          .reverse();
        for (const item of unseen) {
          triggerAlert(item, soundEnabledRef.current, item.conversationId === "test");
        }
      } catch {
        // ignore transient poll errors
      }
    };

    const connect = () => {
      if (disposed) return;
      activeWs = api.openRealtimeSocket(
        (ev) => {
          backoffMs = 1500;
          if (ev.event === "pong") return;
          setRealtimeTick((t) => t + 1);
          if (ev.event === "auth:ok") {
            void syncCatchupNotifications();
            return;
          }
          if (ev.event === SOCKET_EVENTS.notificationsUpdated) {
            const updated = (ev.data as { settings?: { soundEnabled?: boolean } }).settings;
            if (typeof updated?.soundEnabled === "boolean") {
              soundEnabledRef.current = updated.soundEnabled;
            }
            return;
          }
          if (ev.event === SOCKET_EVENTS.notificationAlert) {
            const payload = ev.data as {
              notification?: NotificationHistoryItem;
              clientMessageId?: string | null;
              senderTabId?: string | null;
              targetDeviceId?: string | null;
              soundEnabled?: boolean;
              isTest?: boolean;
            };
            const notif = payload.notification;
            if (!notif) return;
            triggerAlert(
              notif,
              payload.soundEnabled ?? soundEnabledRef.current,
              Boolean(payload.isTest),
              payload.clientMessageId,
              payload.senderTabId,
              payload.targetDeviceId,
            );
          }
        },
        (code) => {
          if (disposed) return;
          if (code === 4002) {
            api.setSession(null);
            onSignedOut();
            return;
          }
          if (code === 4001) {
            void api
              .refreshSession()
              .then(() => {
                if (!disposed) connect();
              })
              .catch(() => {
                if (!disposed) {
                  api.setSession(null);
                  onSignedOut();
                }
              });
            return;
          }
          reconnectTimer = setTimeout(() => {
            backoffMs = Math.min(15_000, backoffMs * 2);
            connect();
          }, backoffMs);
        },
      );
    };

    const handleResumeSync = () => {
      if (document.visibilityState === "visible") {
        setRealtimeTick((t) => t + 1);
        void syncCatchupNotifications();
      }
    };
    window.addEventListener("focus", handleResumeSync);
    document.addEventListener("visibilitychange", handleResumeSync);

    void syncCatchupNotifications();
    if (getBrowserNotificationPermission() === "granted") {
      void subscribeDeviceToWebPush(api);
    }
    connect();
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncCatchupNotifications();
      }
    }, 4500);

    return () => {
      disposed = true;
      window.removeEventListener("focus", handleResumeSync);
      document.removeEventListener("visibilitychange", handleResumeSync);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollTimer) clearInterval(pollTimer);
      for (const t of toastTimers) clearTimeout(t);
      activeWs?.close();
    };
  }, [api, onSignedOut]);

  async function handleEnableDevicePopups(): Promise<void> {
    unlockNotificationAudio();
    const perm = await requestBrowserNotificationPermission();
    setNotifPermission(perm);
    if (perm === "granted") {
      void subscribeDeviceToWebPush(api);
    }
  }

  useEffect(() => {
    if (tab === "settings") {
      api
        .getActivity()
        .then((res) => setActivity(res.activity))
        .catch((err) => {
          setError(
            err instanceof ApiClientError ? err.message : "Could not load recent activity.",
          );
        });
    }
  }, [api, tab]);

  async function handlePasswordChange(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      await api.changePassword(currentPw, newPw);
      api.setSession(null);
      onSignedOut();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Password change failed.");
    }
  }

  async function handleDeleteAccount(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    try {
      await api.deleteAccount(deletePw);
      onSignedOut();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Account deletion failed.");
    }
  }

  async function handleSavePreferences(patch: {
    retentionPolicy?: RetentionPolicy;
    readReceiptsEnabled?: boolean;
  }): Promise<void> {
    setError(null);
    setFeedback(null);
    try {
      const res = await api.updateAccountPreferences(patch);
      setProfile(res.user);
      setFeedback("Privacy and storage preferences updated.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not save preferences.");
    }
  }

  async function handleExportData(): Promise<void> {
    setError(null);
    try {
      const res = await api.exportAccountData();
      const blob = new Blob([JSON.stringify(res.export, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kigly-export.json";
      a.click();
      URL.revokeObjectURL(url);
      setFeedback("Account data exported.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Export failed.");
    }
  }

  return (
    <div className="kigly-shell">
      <aside className="kigly-sidebar">
        <div className="kigly-sidebar-brand">
          <KiglyLogo size={36} />
          <div style={{ minWidth: 0 }}>
            <strong>{APP_NAME}</strong>
            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
              Signed in as <strong>@{profile.username ?? profile.displayName}</strong>
            </div>
          </div>
        </div>

        <nav className="kigly-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="kigly-nav-btn"
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="kigly-sidebar-actions">
          {!installed && (
            <button type="button" className="kigly-btn" onClick={() => void installApp()}>
              Install App
            </button>
          )}
          <button type="button" className="kigly-btn kigly-btn-secondary" onClick={onToggleTheme}>
            Theme: {theme === "light" ? "Light" : "Dark"}
          </button>
          <button
            type="button"
            className="kigly-btn kigly-btn-secondary"
            onClick={() => api.logout().finally(onSignedOut)}
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="kigly-main">
        {showManualHelp && !installed && (
          <div className="kigly-card" style={{ borderColor: "var(--lavender)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <strong>Install KIGLY on this device</strong>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                style={{ padding: "4px 10px" }}
                onClick={() => setShowManualHelp(false)}
              >
                Close
              </button>
            </div>
            <p style={{ margin: "8px 0 0", fontSize: "0.9rem", color: "var(--text-muted)" }}>
              {isIos
                ? "On iPhone/iPad Safari: tap the Share button at the bottom, then tap 'Add to Home Screen'. Open KIGLY from your Home Screen to enable mobile pop-up notifications."
                : "In your browser menu (⋮ or ⋯), choose 'Install app' / 'Add to Home screen' to download KIGLY as a standalone app."}
            </p>
          </div>
        )}
        {toasts.length > 0 && (
          <div className="kigly-toast-stack" role="status" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className="kigly-toast">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <KiglyLogo size={22} />
                  <strong style={{ flex: 1, fontSize: "0.95rem" }}>{t.title}</strong>
                  <button
                    type="button"
                    className="kigly-btn kigly-btn-secondary"
                    style={{ padding: "4px 10px", fontSize: "0.8rem" }}
                    onClick={() => {
                      setToasts((prev) => prev.filter((x) => x.id !== t.id));
                      setTab("chats");
                    }}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    className="kigly-btn kigly-btn-secondary"
                    style={{ padding: "4px 8px", fontSize: "0.8rem" }}
                    onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                  >
                    ×
                  </button>
                </div>
                <div style={{ marginTop: 6, fontSize: "0.9rem", color: "var(--text-muted)" }}>
                  {t.body}
                </div>
              </div>
            ))}
          </div>
        )}

        {notifPermission === "default" && !dismissedPrompt && (
          <div className="kigly-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div>
              <strong>Device pop-up notifications</strong>
              <div style={{ fontSize: "0.9rem", color: "var(--text-muted)" }}>
                Allow pop-ups on this device so alerts show even when KIGLY is minimized.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="kigly-btn"
                onClick={() => void handleEnableDevicePopups()}
              >
                Enable pop-ups
              </button>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => setDismissedPrompt(true)}
              >
                Later
              </button>
            </div>
          </div>
        )}

        {tab === "home" && (
          <>
            <div className="kigly-card">
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                <div>
                  <h1 style={{ marginTop: 0 }}>Welcome back, {profile.displayName}</h1>
                  <p style={{ color: "var(--text-muted)", marginBottom: 0 }}>
                    Stay connected with your trusted devices—thoughtfully and privately.
                  </p>
                </div>
                <span className="kigly-pill">Backend: {apiReady}</span>
              </div>
            </div>

            <div className="kigly-card">
              <h2>Quick Actions</h2>
              <p>
                Account auth, real-time messaging, private image sharing, and contacts &amp;
                invites (under <strong>Devices</strong>) are live. Open <strong>Chats</strong> to
                message or alert your connected devices and contacts.
              </p>
              <button type="button" className="kigly-btn" onClick={() => setTab("chats")}>
                Open Chats
              </button>
            </div>
          </>
        )}

        {tab === "notifications" && (
          <NotificationsPanel
            api={api}
            realtimeTick={realtimeTick}
            onPermissionChange={setNotifPermission}
          />
        )}

        {tab === "share" && <SharePanel api={api} onShared={() => setTab("chats")} />}

        {tab === "chats" && (
          <ChatsPanel
            api={api}
            currentUserId={profile.id}
            realtimeTick={realtimeTick}
            initialConversationId={selectedChatConvId}
          />
        )}

        {tab === "devices" && (
          <DevicesPanel
            api={api}
            realtimeTick={realtimeTick}
            onOpenChat={(convId) => {
              setSelectedChatConvId(convId);
              setTab("chats");
            }}
          />
        )}

        {tab === "settings" && (
          <>
            {error && <div className="kigly-banner kigly-banner-error">{error}</div>}
            {feedback && <div className="kigly-banner kigly-banner-success">{feedback}</div>}

            <div className="kigly-card">
              <h2>Account</h2>
              <p>
                {profile.username && (
                  <>
                    <strong>Username:</strong> {profile.username}
                    <br />
                  </>
                )}
                <strong>Display name:</strong> {profile.displayName}
                <br />
                {profile.email && (
                  <>
                    <strong>Email:</strong> {profile.email} (Verified)
                    <br />
                  </>
                )}
                <strong>Retention policy:</strong> {profile.retentionPolicy}
              </p>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => api.logoutAll().then(onSignedOut)}
              >
                Sign out of all other sessions
              </button>
            </div>

            <div className="kigly-card">
              <h2>Privacy, Storage &amp; Data Control</h2>
              <label className="kigly-field">
                <span>Server message retention</span>
                <select
                  className="kigly-input"
                  value={profile.retentionPolicy}
                  onChange={(e) =>
                    handleSavePreferences({ retentionPolicy: e.target.value as RetentionPolicy })
                  }
                >
                  {RETENTION_POLICIES.map((p) => (
                    <option key={p} value={p}>
                      {p === "30d"
                        ? "30 days"
                        : p === "90d"
                          ? "90 days"
                          : "Until manually deleted"}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "block", marginBottom: 14 }}>
                <input
                  type="checkbox"
                  checked={profile.readReceiptsEnabled}
                  onChange={(e) =>
                    handleSavePreferences({ readReceiptsEnabled: e.target.checked })
                  }
                />{" "}
                Send read receipts when I open messages
              </label>
              <p style={{ fontSize: "0.86rem", color: "var(--text-muted)" }}>
                MVP data is protected in transit via TLS and by strict server-side access controls.
                End-to-end encryption is scheduled before public launch.
              </p>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={handleExportData}
              >
                Export my data (JSON)
              </button>
            </div>

            <div className="kigly-card">
              <h2>Background Operation &amp; About KIGLY</h2>
              <p style={{ color: "var(--text-muted)" }}>
                On Windows, KIGLY uses a visible least-privilege tray agent to receive messages
                while this window is closed. You can pause, exit, or uninstall it anytime. OS
                Focus/DND and battery settings determine whether alerts appear immediately.
              </p>
            </div>

            <div className="kigly-card">
              <h2>Change password</h2>
              <form onSubmit={handlePasswordChange}>
                <label className="kigly-field">
                  <span>Current password</span>
                  <input
                    className="kigly-input"
                    type="password"
                    value={currentPw}
                    onChange={(e) => setCurrentPw(e.target.value)}
                    required
                  />
                </label>
                <label className="kigly-field">
                  <span>New password (10+ characters)</span>
                  <input
                    className="kigly-input"
                    type="password"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    required
                    minLength={10}
                  />
                </label>
                <button className="kigly-btn" type="submit">
                  Update password &amp; re-authenticate
                </button>
              </form>
            </div>

            <div className="kigly-card">
              <h2>Recent security activity</h2>
              {activity.length === 0 ? (
                <p style={{ color: "var(--text-muted)" }}>No recent events recorded yet.</p>
              ) : (
                <ul>
                  {activity.map((ev) => (
                    <li key={ev.id}>
                      <code>{ev.action}</code> — {new Date(ev.createdAt).toLocaleString()}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="kigly-card">
              <h2>Delete account</h2>
              <p style={{ color: "var(--text-muted)" }}>
                Permanently deletes your account, tokens, and activity logs.
              </p>
              <form onSubmit={handleDeleteAccount}>
                <label className="kigly-field">
                  <span>Confirm password</span>
                  <input
                    className="kigly-input"
                    type="password"
                    value={deletePw}
                    onChange={(e) => setDeletePw(e.target.value)}
                    required
                  />
                </label>
                <button className="kigly-btn kigly-btn-danger" type="submit">
                  Delete my account
                </button>
              </form>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
