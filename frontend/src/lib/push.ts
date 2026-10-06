"use client";

import { api } from "./api";

/** Firebase Cloud Messaging for the CRM. The Firebase config comes from the API (/api/push/config). */

type PushConfig = { enabled: boolean; config?: Record<string, string>; vapidKey?: string; types: string[] };
const TOKEN_KEY = "crm.pushToken";

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** iPhone/iPad only allow web push for sites added to the Home Screen (iOS 16.4+). */
export function needsHomeScreenInstall(): boolean {
  if (typeof window === "undefined") return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  return ios && !standalone;
}

export function storedPushToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function devicePlatform(): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Linux";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${browser} · ${os}`;
}

export async function getPushConfig(): Promise<PushConfig> {
  return api.get<PushConfig>("/api/push/config");
}

async function fcmToken(cfg: PushConfig): Promise<string> {
  const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const { initializeApp, getApps } = await import("firebase/app");
  const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) throw new Error("This browser does not support push notifications");
  const app = getApps()[0] ?? initializeApp(cfg.config!);
  const token = await getToken(getMessaging(app), { vapidKey: cfg.vapidKey, serviceWorkerRegistration: reg });
  if (!token) throw new Error("Could not get a push token from Firebase");
  return token;
}

/** Ask permission (must be called from a click) and register this device. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error(needsHomeScreenInstall()
    ? "On iPhone/iPad, first add the CRM to your Home Screen (Share → Add to Home Screen), then open it from there."
    : "This browser does not support push notifications");
  const cfg = await getPushConfig();
  if (!cfg.enabled) throw new Error("Push notifications are not configured on the server yet");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied"
    ? "Notifications are blocked for this site. Allow them in the browser's site settings, then try again."
    : "Permission was not granted");
  const token = await fcmToken(cfg);
  await api.post("/api/push/devices", { token, platform: devicePlatform() });
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
}

/** Remove this device (on sign-out or when the user turns push off). */
export async function disablePush(): Promise<void> {
  const token = storedPushToken();
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  if (!token) return;
  await fetch("/api/push/devices", { method: "DELETE", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => null);
  try {
    const { getApps } = await import("firebase/app");
    const { getMessaging, deleteToken } = await import("firebase/messaging");
    if (getApps()[0]) await deleteToken(getMessaging(getApps()[0]));
  } catch { /* ignore */ }
}

/** Tokens rotate: re-register silently on app load when permission is already granted. */
export async function refreshPushToken(): Promise<void> {
  if (!pushSupported() || Notification.permission !== "granted" || !storedPushToken()) return;
  const cfg = await getPushConfig();
  if (!cfg.enabled) return;
  const token = await fcmToken(cfg);
  if (token !== storedPushToken()) {
    await api.post("/api/push/devices", { token, platform: devicePlatform() });
    try { localStorage.setItem(TOKEN_KEY, token); } catch { /* ignore */ }
  }
}
