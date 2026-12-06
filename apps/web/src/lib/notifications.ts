export type BrowserNotificationState = NotificationPermission | "unsupported";

export function getBrowserNotificationPermission(): BrowserNotificationState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationState> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showDevicePopupNotification(options: {
  title: string;
  body: string;
  tag?: string;
  onFocusApp?: () => void;
}): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return false;
  }
  if (Notification.permission !== "granted") {
    return false;
  }

  const notifOptions: NotificationOptions = {
    body: options.body,
    icon: "/kigly-logo.png",
    badge: "/kigly-logo.png",
    tag: options.tag ?? "kigly-alert",
  };

  // Prefer Service Worker registration so Android browsers can display OS pop-ups reliably.
  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(options.title, notifOptions);
        return true;
      }
    } catch {
      // Fall through to standard Notification constructor on desktop browsers.
    }
  }

  try {
    const popup = new Notification(options.title, notifOptions);
    popup.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restriction
      }
      options.onFocusApp?.();
      popup.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function unlockNotificationAudio(): void {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 100);
  } catch {
    // ignore audio unlock errors
  }
}

export function playNotificationChime(): void {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.26);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 650);
  } catch {
    // Ignore autoplay/WebAudio restrictions cleanly
  }
}
