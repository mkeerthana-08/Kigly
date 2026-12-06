import React, { useEffect, useState } from "react";
import {
  APP_NAME,
  APP_TAGLINE,
  RETENTION_POLICIES,
  type RetentionPolicy,
  type UserProfile,
} from "../../../../packages/shared/src/index.ts";
import { KiglyLogo } from "../components/KiglyLogo.tsx";
import { ApiClientError, type AuditActivityItem, type KiglyApiClient } from "../lib/api.ts";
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
  const [profile, setProfile] = useState<UserProfile>(user);
  const [apiReady, setApiReady] = useState<string>("Checking...");
  const [realtimeTick, setRealtimeTick] = useState(0);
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

    const ws = api.openRealtimeSocket(
      () => setRealtimeTick((t) => t + 1),
      (code) => {
        if (code === 4001 || code === 4002) {
          api.setSession(null);
          onSignedOut();
        }
      },
    );
    return () => {
      ws?.close();
    };
  }, [api, onSignedOut]);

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
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <KiglyLogo size={36} />
          <div>
            <strong>{APP_NAME}</strong>
            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>{APP_TAGLINE}</div>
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

        <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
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
                Account auth, device pairing, real-time messaging, contacts, and offline delivery
                sync are live. Open <strong>Chats</strong> to message your paired devices or
                approved contacts.
              </p>
              <button type="button" className="kigly-btn" onClick={() => setTab("chats")}>
                Open Chats
              </button>
            </div>
          </>
        )}

        {tab === "notifications" && (
          <NotificationsPanel api={api} realtimeTick={realtimeTick} />
        )}

        {tab === "share" && <SharePanel api={api} onShared={() => setTab("chats")} />}

        {tab === "chats" && (
          <ChatsPanel api={api} currentUserId={profile.id} realtimeTick={realtimeTick} />
        )}

        {tab === "devices" && <DevicesPanel api={api} realtimeTick={realtimeTick} />}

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
