import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Empty, ErrorBox, Icon, Loading, Screen } from '@/components/ui';
import { C, R } from '@/constants/theme';
import { api, type Paged, type Row } from '@/lib/api';
import { ago } from '@/lib/format';

function appRoute(link?: string | null): string | null {
  if (!link) return null;
  const lead = /\/leads\/(\d+)/.exec(link);
  if (lead) return `/lead/${lead[1]}`;
  if (link.includes('/followups')) return '/followups';
  if (link.includes('/visits') || link.includes('/meetings')) return '/schedule';
  if (link.includes('/leads')) return '/leads';
  return null;
}

export default function NotificationsScreen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => api.get<Paged & { unread: number }>('/api/notifications', { page_size: 50 }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const open = async (n: Row) => {
    if (!n.is_read) await api.post('/api/notifications/read', { ids: [n.id] }).catch(() => null);
    refresh();
    const route = appRoute(n.link);
    if (route) router.push(route as never);
  };
  const markAll = async () => { await api.post('/api/notifications/read', {}).catch(() => null); refresh(); };
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={q.refetch}>
      {q.data?.unread ? <Button title={`Mark all ${q.data.unread} as read`} variant="ghost" small onPress={markAll} style={{ alignSelf: 'flex-end' }} /> : null}
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox message={(q.error as Error).message} onRetry={q.refetch} />
        : !q.data?.items.length ? <Empty title="You're all caught up" icon="bell" />
        : q.data.items.map((n) => (
          <Pressable key={n.id} onPress={() => open(n)} style={({ pressed }) => [styles.item, !n.is_read && styles.unread, pressed && { opacity: 0.8 }]}>
            <View style={[styles.icon, !n.is_read && { backgroundColor: C.primary }]}><Icon name="bell" size={15} color={n.is_read ? C.muted : '#fff'} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, !n.is_read && { fontWeight: '800' }]}>{n.title}</Text>
              {n.body ? <Text style={styles.body} numberOfLines={3}>{n.body}</Text> : null}
              <Text style={styles.time}>{ago(n.created_at)}</Text>
            </View>
          </Pressable>
        ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', gap: 12, backgroundColor: C.card, borderRadius: R.lg, padding: 14, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  unread: { backgroundColor: '#F5F8FF', borderColor: '#C7D2FE' },
  icon: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: C.text },
  body: { fontSize: 13, color: '#475569', marginTop: 3 },
  time: { fontSize: 11, color: C.faint, marginTop: 5 },
});
