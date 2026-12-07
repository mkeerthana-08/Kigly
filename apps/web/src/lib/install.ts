import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    for (const fn of listeners) fn();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    for (const fn of listeners) fn();
  });
}

export function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    nav.standalone === true
  );
}

export function isIosBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function useInstallApp() {
  const [hasPrompt, setHasPrompt] = useState(() => deferredPrompt !== null);
  const [installed, setInstalled] = useState(isStandaloneApp);
  const [showManualHelp, setShowManualHelp] = useState(false);

  useEffect(() => {
    const sync = () => {
      setHasPrompt(deferredPrompt !== null);
      setInstalled(isStandaloneApp());
    };
    listeners.add(sync);
    const mq = window.matchMedia?.("(display-mode: standalone)");
    mq?.addEventListener?.("change", sync);
    return () => {
      listeners.delete(sync);
      mq?.removeEventListener?.("change", sync);
    };
  }, []);

  const installApp = useCallback(async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        deferredPrompt = null;
        setHasPrompt(false);
        setInstalled(true);
      }
      return;
    }
    setShowManualHelp((prev) => !prev);
  }, []);

  return {
    installed,
    canNativeInstall: hasPrompt,
    isIos: isIosBrowser(),
    showManualHelp,
    setShowManualHelp,
    installApp,
  };
}
