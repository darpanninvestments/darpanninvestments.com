import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, Badge, Card, ErrorBox, Icon, Loading, Screen, SectionTitle, type IconName } from '@/components/ui';
import { C, R } from '@/constants/theme';
import { api, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, startOfTodayISO } from '@/lib/format';

const KPIS: { key: string; label: string; icon: IconName; color: string; route: string }[] = [
  { key: 'followups_overdue', label: 'Overdue follow-ups', icon: 'alarm', color: C.danger, route: '/followups' },
  { key: 'followups_today', label: "Today's follow-ups", icon: 'clock', color: '#7C3AED', route: '/followups' },
  { key: 'new_leads_today', label: 'New leads today', icon: 'leads', color: C.primary, route: '/leads' },
  { key: 'hot_leads', label: 'Hot leads', icon: 'flame', color: '#DB2777', route: '/leads' },
  { key: 'visits_today', label: 'Visits today', icon: 'location', color: '#0F766E', route: '/schedule' },
  { key: 'meetings_today', label: 'Meetings today', icon: 'event', color: C.navy, route: '/schedule' },
];

export default function HomeScreen() {
  const { me } = useAuth();
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get('/api/dashboard/summary', { day_start: startOfTodayISO() }),
  });
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const d = q.data;
  return (
    <Screen title={`${greeting}, ${me?.user.name?.split(' ')[0] || ''}`} subtitle="Here's what needs your attention today."
      refreshing={q.isRefetching} onRefresh={q.refetch}
      right={<Pressable onPress={() => router.push('/notifications')} hitSlop={10} accessibilityLabel="Notifications"><Icon name="bell" size={22} color={C.primary} /></Pressable>}>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox message={(q.error as Error).message} onRetry={q.refetch} /> : d ? (<>
        <View style={styles.grid}>
          {KPIS.map((k) => (
            <Pressable key={k.key} onPress={() => router.navigate(k.route as never)} style={({ pressed }) => [styles.kpi, pressed && { opacity: 0.85 }]}>
              <View style={[styles.kpiIcon, { backgroundColor: k.color + '15' }]}><Icon name={k.icon} size={18} color={k.color} /></View>
              <Text style={styles.kpiValue}>{d[k.key] ?? 0}</Text>
              <Text style={styles.kpiLabel} numberOfLines={2}>{k.label}</Text>
            </Pressable>
          ))}
        </View>

        <SectionTitle>Pipeline</SectionTitle>
        <Card>
          {(d.conversion_funnel || []).map((f: Row) => {
            const max = Math.max(1, ...(d.conversion_funnel || []).map((x: Row) => x.count));
            return (
              <View key={f.name} style={{ marginBottom: 10 }}>
                <View style={styles.funnelRow}><Text style={styles.funnelName}>{f.name}</Text><Text style={styles.funnelCount}>{f.count}</Text></View>
                <View style={styles.track}><View style={[styles.bar, { width: `${Math.max(3, (100 * f.count) / max)}%`, backgroundColor: f.color }]} /></View>
              </View>
            );
          })}
        </Card>

        <SectionTitle>Recent leads</SectionTitle>
        {(d.recent_leads || []).map((l: Row) => (
          <Card key={l.id} onPress={() => router.push(`/lead/${l.id}`)} style={styles.leadRow}>
            <Avatar name={l.name} size={38} />
            <View style={{ flex: 1 }}>
              <Text style={styles.leadName} numberOfLines={1}>{l.name}</Text>
              <Text style={styles.leadMeta}>{l.code} · {ago(l.created_at)}</Text>
            </View>
            {l.status ? <Badge label={l.status} color={l.color} /> : null}
          </Card>
        ))}
      </>) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 },
  kpi: { width: '31.5%', flexGrow: 1, backgroundColor: C.card, borderRadius: R.lg, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  kpiIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  kpiValue: { fontSize: 24, fontWeight: '800', color: C.text },
  kpiLabel: { fontSize: 12, color: C.muted, marginTop: 2 },
  funnelRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  funnelName: { fontSize: 13, color: '#475569' },
  funnelCount: { fontSize: 13, fontWeight: '700', color: C.text },
  track: { height: 8, borderRadius: 4, backgroundColor: '#F1F5F9' },
  bar: { height: 8, borderRadius: 4 },
  leadRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  leadName: { fontSize: 15, fontWeight: '700', color: C.text },
  leadMeta: { fontSize: 12, color: C.muted, marginTop: 2 },
});
