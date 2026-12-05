import React, { useEffect, useMemo, useState } from "react";
import { KiglyApiClient, type AuthSession } from "./lib/api.ts";
import { AuthScreen } from "./pages/AuthScreen.tsx";
import { DashboardShell } from "./pages/DashboardShell.tsx";
import { LandingHome } from "./pages/LandingHome.tsx";

const API_BASE_URL =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL ?? "";

export function App(): React.ReactElement {
  const api = useMemo(() => new KiglyApiClient(API_BASE_URL), []);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  if (!session) {
    if (!showAuth) {
      return <LandingHome onEnterAuth={() => setShowAuth(true)} />;
    }
    return (
      <AuthScreen
        api={api}
        onAuthenticated={(next) => setSession(next)}
        onBackHome={() => setShowAuth(false)}
      />
    );
  }

  return (
    <DashboardShell
      api={api}
      user={session.user}
      theme={theme}
      onToggleTheme={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
      onSignedOut={() => {
        setSession(null);
        setShowAuth(false);
      }}
    />
  );
}
