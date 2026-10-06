import { useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api, setApiToken, setUnauthorizedHandler, type Row } from './api';
import { disablePush, enablePush } from './push';

export type Me = {
  user: Row;
  role: { id: number; key: string; name: string; level: number };
  company: Row | null;
  permissions: Record<string, Record<string, string>>;
  is_global: boolean;
};

type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  can: (module: string, action?: string) => boolean;
  reloadMe: () => Promise<void>;
};

const TOKEN_KEY = 'crm.session';
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [me, setMe] = useState<Me | null>(null);

  const clear = useCallback(async () => {
    setApiToken(null);
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => null);
    qc.clear();
    setMe(null);
    setStatus('signedOut');
  }, [qc]);

  useEffect(() => {
    setUnauthorizedHandler(() => { clear(); });
    (async () => {
      const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
      if (!token) return setStatus('signedOut');
      setApiToken(token);
      try {
        setMe(await api.get<Me>('/api/auth/me'));
        setStatus('signedIn');
        enablePush(); // keep this phone registered (token may have rotated)
      } catch {
        await clear();
      }
    })();
  }, [clear]);

  const signIn = useCallback(async (token: string) => {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    setApiToken(token);
    setMe(await api.get<Me>('/api/auth/me'));
    setStatus('signedIn');
    enablePush();
  }, []);

  const signOut = useCallback(async () => {
    await disablePush();
    await api.post('/api/auth/logout').catch(() => null);
    await clear();
  }, [clear]);

  const reloadMe = useCallback(async () => { setMe(await api.get<Me>('/api/auth/me')); }, []);

  const value = useMemo<AuthState>(() => ({
    status, me, signIn, signOut, reloadMe,
    can: (module, action = 'view') => (me?.permissions?.[module]?.[action] ?? 'none') !== 'none',
  }), [status, me, signIn, signOut, reloadMe]);

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthState {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
