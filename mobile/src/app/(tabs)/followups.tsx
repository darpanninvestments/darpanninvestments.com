import { useQuery } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CompleteFollowUpSheet, RescheduleSheet } from '@/components/lead-actions';
import { Avatar, Badge, Button, Card, Empty, ErrorBox, Icon, Loading, Screen } from '@/components/ui';
import { C, R } from '@/constants/theme';
import { api, type Paged, type Row } from '@/lib/api';
import { ago, isPast, phoneForWhatsApp, startOfTodayISO, when } from '@/lib/format';

const BUCKETS = [
  { key: 'overdue', label: 'Overdue', color: C.danger, bg: C.dangerSoft },
  { key: 'due_now', label: 'Due now', color: C.warning, bg: C.warningSoft },
  { key: 'later_today', label: 'Later today', color: C.primary, bg: C.primarySoft },
  { key: 'upcoming', label: 'Upcoming', color: '#334155', bg: '#F1F5F9' },
];

export default function FollowUpsScreen() {
  const [bucket, setBucket] = useState('overdue');
  const [complete, setComplete] = useState<Row | null>(null);
  const [resched, setResched] = useState<Row | null>(null);
  const dayStart = startOfTodayISO();
  const counters = useQuery({ queryKey: ['followup-counters'], queryFn: () => api.get<Record<string, number>>('/api/followups/counters', { day_start: dayStart }) });
  const list = useQuery({
    queryKey: ['followups', bucket],
    queryFn: () => api.get<Paged>('/api/followups', { bucket, day_start: dayStart, page_size: 50, sort: 'due_at' }),
  });
  const refresh = () => { counters.refetch(); list.refetch(); };
  return (
    <Screen title="Follow-ups" subtitle="Overdue items stay here until done or rescheduled." refreshing={list.isRefetching} onRefresh={refresh}>
      <View style={styles.grid}>
        {BUCKETS.map((b) => (
          <Pressable key={b.key} onPress={() => setBucket(b.key)}
            style={[styles.bucket, { backgroundColor: b.bg, borderColor: bucket === b.key ? b.color : 'transparent' }]}>
            <Text style={[styles.bucketValue, { color: b.color }]}>{counters.data?.[b.key] ?? '–'}</Text>
            <Text style={[styles.bucketLabel, { color: b.color }]}>{b.label}</Text>
          </Pressable>
        ))}
      </View>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox message={(list.error as Error).message} onRetry={list.refetch} />
        : !list.data?.items.length ? <Empty title={bucket === 'overdue' ? 'Nothing overdue' : 'No follow-ups here'} text="Pick another group above." />
        : list.data.items.map((f) => {
          const overdue = f.status === 'pending' && isPast(f.due_at);
          return (
            <Card key={f.id} style={overdue ? { borderLeftWidth: 3, borderLeftColor: C.danger } : undefined}>
              <Pressable onPress={() => f.lead_id && router.push(`/lead/${f.lead_id}`)} style={styles.row}>
                <Avatar name={f.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>{f.name || '—'}</Text>
                  <Text style={styles.meta} numberOfLines={1}>{f.mobile} · {f.type}{f.project_name ? ` · ${f.project_name}` : ''}</Text>
                </View>
                {f.status_name ? <Badge label={f.status_name} color={f.status_color} /> : null}
              </Pressable>
              <View style={[styles.row, { marginTop: 10 }]}>
                <Icon name="clock" size={14} color={overdue ? C.danger : C.muted} />
                <Text style={[styles.meta, { marginTop: 0, color: overdue ? C.danger : C.muted, fontWeight: overdue ? '700' : '400' }]}>
                  {when(f.due_at)} ({ago(f.due_at)})
                </Text>
              </View>
              {f.notes ? <Text style={styles.notes} numberOfLines={2}>{f.notes}</Text> : null}
              <View style={[styles.row, { marginTop: 12 }]}>
                <Pressable onPress={() => Linking.openURL(`tel:${f.mobile}`)} style={styles.iconBtn} accessibilityLabel="Call"><Icon name="phone" size={17} color={C.primary} /></Pressable>
                <Pressable onPress={() => Linking.openURL(`https://wa.me/${phoneForWhatsApp(f.mobile)}`)} style={[styles.iconBtn, { backgroundColor: '#DCFCE7' }]} accessibilityLabel="WhatsApp">
                  <Icon name="whatsapp" size={17} color={C.whatsapp} />
                </Pressable>
                <View style={{ flex: 1 }} />
                <Button title="Reschedule" variant="outline" small onPress={() => setResched(f)} />
                <Button title="Done" variant="success" small icon="check" onPress={() => setComplete(f)} />
              </View>
            </Card>
          );
        })}
      {complete ? <CompleteFollowUpSheet fu={complete} visible onClose={() => setComplete(null)} /> : null}
      {resched ? <RescheduleSheet fu={resched} visible onClose={() => setResched(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  bucket: { width: '48%', flexGrow: 1, borderRadius: R.md, padding: 12, borderWidth: 2 },
  bucketValue: { fontSize: 24, fontWeight: '800' },
  bucketLabel: { fontSize: 12, fontWeight: '700', marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', color: C.text },
  meta: { fontSize: 13, color: C.muted, marginTop: 2 },
  notes: { fontSize: 13, color: '#475569', marginTop: 6 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
});
