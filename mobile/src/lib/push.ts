import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';

import { api } from './api';

/**
 * Firebase Cloud Messaging for the native app.
 * Only active when the app was built with the Firebase config files (see app.config.ts);
 * otherwise every function is a safe no-op, so the app still runs.
 */
export const pushAvailable = !!Constants.expoConfig?.extra?.pushEnabled;
const TOKEN_KEY = 'crm.pushToken';

type Messaging = typeof import('@react-native-firebase/messaging');
type RemoteMessage = { data?: Record<string, string | object>; notification?: { title?: string; body?: string } };

function fcm(): Messaging | null {
  if (!pushAvailable) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-firebase/messaging') as Messaging;
  } catch {
    return null;
  }
}

function pathOf(msg?: RemoteMessage | null): string | null {
  const p = msg?.data?.path;
  return typeof p === 'string' && p.startsWith('/') ? p : null;
}

export type PushResult = 'enabled' | 'denied' | 'unavailable' | 'error';

/** Ask permission and register this phone with the CRM. Safe to call on every sign-in. */
export async function enablePush(): Promise<PushResult> {
  const m = fcm();
  if (!m) return 'unavailable';
  try {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      const r = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
      if (r !== PermissionsAndroid.RESULTS.GRANTED) return 'denied';
    }
    const messaging = m.getMessaging();
    const status = await m.requestPermission(messaging);
    if (status !== m.AuthorizationStatus.AUTHORIZED && status !== m.AuthorizationStatus.PROVISIONAL) return 'denied';
    const token = await m.getToken(messaging);
    await api.post('/api/push/devices', {
      token,
      kind: Platform.OS === 'ios' ? 'ios' : 'android',
      platform: Platform.OS === 'ios' ? `iPhone app (iOS ${Platform.Version})` : `Android app (${Platform.Version})`,
    });
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    return 'enabled';
  } catch {
    return 'error';
  }
}

/** Remove this phone on sign-out so it stops receiving the previous user's alerts. */
export async function disablePush(): Promise<void> {
  const m = fcm();
  const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => null);
  if (token) await api.del('/api/push/devices', { token }).catch(() => null);
  if (m) await m.deleteToken(m.getMessaging()).catch(() => null);
}

export async function isPushEnabledHere(): Promise<boolean> {
  return !!(await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null));
}

/**
 * Wire up listeners: tapping a notification opens its screen; foreground messages are shown in-app;
 * token rotation re-registers. Returns an unsubscribe function.
 */
export function listenForPush(handlers: {
  onOpen: (path: string) => void;
  onForeground: (title: string, body: string, path: string | null) => void;
}): () => void {
  const m = fcm();
  if (!m) return () => {};
  const messaging = m.getMessaging();
  m.getInitialNotification(messaging).then((msg) => {
    const p = pathOf(msg as RemoteMessage | null);
    if (p) handlers.onOpen(p);
  }).catch(() => null);
  const offOpened = m.onNotificationOpenedApp(messaging, (msg) => {
    const p = pathOf(msg as RemoteMessage);
    if (p) handlers.onOpen(p);
  });
  const offMessage = m.onMessage(messaging, async (msg) => {
    const rm = msg as RemoteMessage;
    const title = rm.notification?.title || String(rm.data?.title || 'Darpann CRM');
    handlers.onForeground(title, rm.notification?.body || String(rm.data?.body || ''), pathOf(rm));
  });
  const offToken = m.onTokenRefresh(messaging, async (token) => {
    if (!(await isPushEnabledHere())) return;
    await api.post('/api/push/devices', { token, kind: Platform.OS === 'ios' ? 'ios' : 'android' }).catch(() => null);
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  });
  return () => { offOpened(); offMessage(); offToken(); };
}

/** Background messages are displayed by the OS (they carry a notification payload); nothing else to do. */
export function registerBackgroundHandler() {
  const m = fcm();
  if (m) m.setBackgroundMessageHandler(m.getMessaging(), async () => {});
}
