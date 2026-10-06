import { registerGlobals } from '@livekit/react-native';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';

import { Banner } from '@/components/ui';
import { C } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth';
import { listenForPush, registerBackgroundHandler } from '@/lib/push';

registerBackgroundHandler();
registerGlobals(); // WebRTC for Darpann Meet video calls
SplashScreen.preventAutoHideAsync().catch(() => null);

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } });

/** Map a CRM web link (from a notification) to the matching app screen. */
function appRoute(path: string): string {
  const lead = /^\/leads\/(\d+)/.exec(path);
  if (lead) return `/lead/${lead[1]}`;
  const meet = /^\/meet\/(\d+)/.exec(path);
  if (meet) return `/meet/${meet[1]}`;
  if (path.startsWith('/followups')) return '/followups';
  if (path.startsWith('/visits') || path.startsWith('/meetings')) return '/schedule';
  if (path.startsWith('/leads')) return '/leads';
  if (path.startsWith('/notifications')) return '/notifications';
  return '/';
}

function RootNavigator() {
  const { status } = useAuth();
  const qc = useQueryClient();
  const [banner, setBanner] = useState<{ title: string; body: string; path: string | null } | null>(null);
  const hideBanner = useCallback(() => setBanner(null), []);

  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => null);
    // signed out (button or expired session): the tab screens are now protected, so go to sign-in explicitly
    if (status === 'signedOut' && router.canDismiss?.()) router.dismissAll();
    if (status === 'signedOut') router.replace('/login');
  }, [status]);

  useEffect(() => {
    if (status !== 'signedIn') return;
    return listenForPush({
      onOpen: (p) => router.push(appRoute(p) as never),
      onForeground: (title, body, path) => {
        setBanner({ title, body, path });
        ['notifications', 'dashboard', 'followups', 'followup-counters', 'leads'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      },
    });
  }, [status, qc]);

  if (status === 'loading') return null;
  const signedIn = status === 'signedIn';
  return (
    <>
      <StatusBar style={signedIn ? 'dark' : 'light'} />
      <Stack screenOptions={{ headerTintColor: C.primary, headerBackTitle: 'Back', contentStyle: { backgroundColor: C.bg } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="lead/[id]" options={{ title: 'Lead' }} />
          <Stack.Screen name="lead/new" options={{ title: 'New lead', presentation: 'modal' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="meet/[id]" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
      {banner ? (
        <Banner title={banner.title} body={banner.body} onHide={hideBanner}
          onPress={banner.path ? () => router.push(appRoute(banner.path!) as never) : undefined} />
      ) : null}
    </>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </QueryClientProvider>
  );
}
