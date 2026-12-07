import type { KiglyApiClient } from "./api.ts";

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

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

async function getReadyRegistration(timeoutMs = 1500): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        setTimeout(() => resolve(existing ?? null), timeoutMs),
      ),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export function getFriendlyDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Web Browser";
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua)
    ? "Android Phone"
    : /iPhone/i.test(ua)
      ? "iPhone"
      : /iPad/i.test(ua)
        ? "iPad"
        : /Windows/i.test(ua)
          ? "Windows PC"
          : /Macintosh|Mac OS/i.test(ua)
            ? "Mac"
            : "Web Device";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Chrome\//i.test(ua) && !/Edg\//i.test(ua)
      ? "Chrome"
      : /Firefox\//i.test(ua)
        ? "Firefox"
        : /Safari\//i.test(ua)
          ? "Safari"
          : "App";
  return `${os} (${browser})`;
}

export async function subscribeDeviceToWebPush(
  api: KiglyApiClient,
): Promise<{ ok: boolean; subscriptionCount: number; reason?: string }> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return { ok: false, subscriptionCount: 0, reason: "Notifications not supported in this browser." };
  }
  if (Notification.permission !== "granted") {
    return { ok: false, subscriptionCount: 0, reason: "Notification permission not granted yet." };
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    return { ok: false, subscriptionCount: 0, reason: "Background Web Push unsupported here (in-app pop-ups active)." };
  }

  try {
    const reg = await getReadyRegistration(4000);
    if (!reg || !reg.pushManager) {
      return { ok: false, subscriptionCount: 0, reason: "Service Worker not active yet." };
    }
    const vapid = await api.getVapidPublicKey();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const appServerKey = base64UrlToUint8Array(vapid.publicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { ok: false, subscriptionCount: vapid.subscriptionCount, reason: "Browser did not return push keys." };
    }
    api.setLocalPushEndpoint(json.endpoint);
    const saved = await api.subscribeWebPush({
      endpoint: json.endpoint,
      deviceLabel: getFriendlyDeviceLabel(),
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    return { ok: true, subscriptionCount: saved.subscriptionCount };
  } catch (err) {
    return {
      ok: false,
      subscriptionCount: 0,
      reason: err instanceof Error ? err.message : "Could not subscribe device for background push.",
    };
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
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: options.tag ?? "kigly-alert",
  };

  const reg = await getReadyRegistration(1200);
  if (reg && typeof reg.showNotification === "function") {
    try {
      await reg.showNotification(options.title, notifOptions);
      return true;
    } catch {
      // Fall through to standard Notification constructor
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
