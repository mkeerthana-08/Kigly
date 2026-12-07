import React, { useState } from "react";
import { APP_NAME, APP_TAGLINE } from "../../../../packages/shared/src/index.ts";
import { KiglyLogo } from "../components/KiglyLogo.tsx";
import { ApiClientError, type AuthSession, type KiglyApiClient } from "../lib/api.ts";

type AuthMode = "login" | "register";

export interface AuthScreenProps {
  api: KiglyApiClient;
  onAuthenticated: (session: AuthSession) => void;
  onBackHome?: () => void;
}

export function AuthScreen({
  api,
  onAuthenticated,
  onBackHome,
}: AuthScreenProps): React.ReactElement {
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === "register") {
        await api.register({
          username: username.trim(),
          displayName: username.trim(),
          password,
        });
        const session = await api.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(session);
      } else {
        const session = await api.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(session);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        setError(
          `Unable to reach KIGLY server (${detail}). Ensure KIGLY server is running.`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="kigly-auth-wrap">
      <div className="kigly-card">
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
          <KiglyLogo size={44} />
          <div>
            <h1 style={{ margin: 0, fontSize: "1.4rem" }}>{APP_NAME}</h1>
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.92rem" }}>
              {APP_TAGLINE}
            </p>
          </div>
        </div>

        <p style={{ fontSize: "0.88rem", color: "var(--text-muted)" }}>
          {mode === "register"
            ? "Pick a username and password to save your account and sign right in."
            : "Sign in with your username and password to connect across your devices and contacts."}
        </p>

        {error && (
          <div role="alert" className="kigly-banner kigly-banner-error">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="kigly-banner kigly-banner-success">
            {notice}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <label className="kigly-field">
            <span>Username</span>
            <input
              className="kigly-input"
              type="text"
              autoComplete="username"
              placeholder="e.g. pixie_08"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              minLength={3}
              maxLength={mode === "register" ? 32 : 254}
            />
          </label>

          <label className="kigly-field">
            <span>{mode === "register" ? "Password (10+ chars)" : "Password"}</span>
            <input
              className="kigly-input"
              type="password"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={10}
            />
          </label>

          <button className="kigly-btn" type="submit" disabled={busy} style={{ width: "100%" }}>
            {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            marginTop: 16,
            justifyContent: "space-between",
          }}
        >
          {mode !== "login" && (
            <button
              type="button"
              className="kigly-btn kigly-btn-secondary"
              onClick={() => {
                setError(null);
                setNotice(null);
                setMode("login");
              }}
            >
              Back to sign in
            </button>
          )}
          {mode === "login" && (
            <>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                  setMode("register");
                }}
              >
                Create account
              </button>
              {onBackHome && (
                <button
                  type="button"
                  className="kigly-btn kigly-btn-secondary"
                  onClick={onBackHome}
                >
                  Home
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
