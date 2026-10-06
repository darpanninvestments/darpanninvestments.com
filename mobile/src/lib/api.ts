import Constants from 'expo-constants';

/** Base URL of the CRM (web + API on the same domain). */
// EXPO_PUBLIC_API_URL is inlined by the bundler (local testing); release builds use the live CRM.
export const API_URL = String(process.env.EXPO_PUBLIC_API_URL || Constants.expoConfig?.extra?.apiUrl || 'https://darpanninvestmentscom.vercel.app')
  .replace(/\/$/, '');

export type Row = Record<string, any>;
export type Paged<T = Row> = { items: T[]; total: number; page: number; page_size: number; pages: number };

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let token: string | null = null;
let onUnauthorized: () => void = () => {};

export function setApiToken(t: string | null) {
  token = t;
}
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function messageFrom(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && 'detail' in data) {
    const d = (data as { detail: unknown }).detail;
    if (typeof d === 'string') return d;
    if (d && typeof d === 'object' && 'message' in d) return String((d as { message: unknown }).message);
  }
  return fallback;
}

export function qs(params: Record<string, unknown> = {}): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'No internet connection. Please check your network and try again.');
  }
  const text = await res.text();
  let data: unknown = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  if (res.status === 401 && token) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, messageFrom(data, `Request failed (${res.status})`), data);
  return data as T;
}

export const api = {
  get: <T = Row>(path: string, params?: Record<string, unknown>) => request<T>('GET', path + qs(params)),
  post: <T = Row>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T = Row>(path: string, body: unknown = {}) => request<T>('PATCH', path, body),
  del: <T = Row>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};
