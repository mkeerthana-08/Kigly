import React, { useState } from "react";
import { APP_NAME, APP_TAGLINE } from "../../../../packages/shared/src/index.ts";
import { KiglyLogo } from "../components/KiglyLogo.tsx";
import { ApiClientError, type AuthSession, type KiglyApiClient } from "../lib/api.ts";

type AuthMode = "login" | "register" | "verify" | "forgot" | "reset" | "pair";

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
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [deviceName, setDeviceName] = useState("My Browser");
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
        const res = await api.register({ displayName, email, password });
        if (res.devVerificationToken) {
          setToken(res.devVerificationToken);
        }
        setNotice(
          res.devVerificationToken
            ? "Account created! Dev verification token pre-filled below—click Verify Email."
            : "Account created! Enter the verification token sent to your email.",
        );
        setMode("verify");
      } else if (mode === "verify") {
        await api.verifyEmail(token);
        setNotice("Email verified! You can sign in now.");
        setMode("login");
      } else if (mode === "login") {
        const session = await api.login({ email, password });
        onAuthenticated(session);
      } else if (mode === "forgot") {
        const res = await api.forgotPassword(email);
        if (res.devResetToken) {
          setToken(res.devResetToken);
        }
        setNotice(res.message);
        setMode("reset");
      } else if (mode === "reset") {
        await api.resetPassword(token, password);
        setNotice("Password reset! Sign in with your new password.");
        setPassword("");
        setMode("login");
      } else if (mode === "pair") {
        const redeemed = await api.redeemPairingCode({
          code: token,
          deviceName,
          platform: "web",
        });
        setNotice("Waiting for owner approval on your already-signed-in device...");
        const deadline = Date.now() + 125_000;
        while (Date.now() < deadline) {
          const claim = await api.claimPairing(
            redeemed.pairingSessionId,
            redeemed.claimSecret,
          );
          if (claim.status === "used") {
            onAuthenticated(claim);
            return;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
        setError("Pairing approval timed out. Please try a fresh code.");
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        setError(
          `Unable to reach KIGLY server (${detail}). Ensure 'node apps/api/src/server.ts' is running on port 4000.`,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 460, margin: "56px auto", padding: "0 16px" }}>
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
          Devices only connect with your explicit approval. MVP connections are protected with
          TLS and strict account/device access controls.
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
          {mode === "register" && (
            <label className="kigly-field">
              <span>Display name</span>
              <input
                className="kigly-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                maxLength={64}
              />
            </label>
          )}

          {(mode === "login" || mode === "register" || mode === "forgot") && (
            <label className="kigly-field">
              <span>Email</span>
              <input
                className="kigly-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
          )}

          {(mode === "verify" || mode === "reset" || mode === "pair") && (
            <label className="kigly-field">
              <span>
                {mode === "verify"
                  ? "Verification token"
                  : mode === "reset"
                    ? "Reset token"
                    : "6-digit pairing code"}
              </span>
              <input
                className="kigly-input"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
              />
            </label>
          )}

          {mode === "pair" && (
            <label className="kigly-field">
              <span>Device name</span>
              <input
                className="kigly-input"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                required
                maxLength={64}
              />
            </label>
          )}

          {(mode === "login" || mode === "register" || mode === "reset") && (
            <label className="kigly-field">
              <span>{mode === "reset" ? "New password (10+ chars)" : "Password"}</span>
              <input
                className="kigly-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
            </label>
          )}

          <button className="kigly-btn" type="submit" disabled={busy} style={{ width: "100%" }}>
            {busy
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : mode === "register"
                  ? "Create account"
                  : mode === "verify"
                    ? "Verify email"
                    : mode === "forgot"
                      ? "Send reset link"
                      : mode === "pair"
                        ? "Connect device"
                        : "Reset password"}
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
              onClick={() => setMode("login")}
            >
              Back to sign in
            </button>
          )}
          {mode === "login" && (
            <>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => setMode("register")}
              >
                Create account
              </button>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => setMode("forgot")}
              >
                Forgot password
              </button>
              <button
                type="button"
                className="kigly-btn kigly-btn-secondary"
                onClick={() => setMode("pair")}
              >
                Connect a device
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
