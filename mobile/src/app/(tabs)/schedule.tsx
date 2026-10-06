import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, Chip, Empty, ErrorBox, Field, Icon, Input, Loading, Screen, Sheet } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, type Paged, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useInvalidateLeads } from '@/lib/data';
import { startOfTodayISO, when } from '@/lib/format';

const TONES: Record<string, 'green' | 'red' | 'amber' | 'blue' | 'slate'> = {
  Scheduled: 'blue', Confirmed: 'blue', Rescheduled: 'amber', Completed: 'green', Cancelled: 'slate', 'No Show': 'red',
};

export default function ScheduleScreen() {
  const { can } = useAuth();
  const [range, setRange] = useState<'today' | 'week' | 'past'>('today');
  const [outcomeFor, setOutcomeFor] = useState<Row | null>(null);
  const start = new Date(startOfTodayISO());
  const end = new Date(start);
  end.setDate(end.getDate() + (range === 'week' ? 7 : 1));
  const params = range === 'past'
    ? { scheduled_at__lte: start.toISOString(), sort: '-scheduled_at', page_size: 30 }
    : { scheduled_at__gte: start.toISOString(), scheduled_at__lte: end.toISOString(), sort: 'scheduled_at', page_size: 100 };
  const q = useQuery({
    queryKey: ['schedule', range],
    queryFn: async () => {
      const [v, m] = await Promise.all([
        can('visits') ? api.get<Paged>('/api/visits', params) : Promise.resolve({ items: [] as Row[] }),
        can('meetings') ? api.get<Paged>('/api/meetings', params) : Promise.resolve({ items: [] as Row[] }),
      ]);
      const rows: Row[] = [...v.items.map((x: Row) => ({ ...x, _kind: 'visit' })), ...m.items.map((x: Row) => ({ ...x, _kind: 'meeting' }))];
      return rows
        .sort((a, b) => (range === 'past' ? b.scheduled_at.localeCompare(a.scheduled_at) : a.scheduled_at.localeCompare(b.scheduled_at)));
    },
  });
  return (
    <Screen title="Schedule" subtitle="Site visits and meetings" refreshing={q.isRefetching} onRefresh={q.refetch}>
      <View style={{ flexDirection: 'row', marginBottom: 14 }}>
        <Chip label="Today" active={range === 'today'} onPress={() => setRange('today')} />
        <Chip label="Next 7 days" active={range === 'week'} onPress={() => setRange('week')} />
        <Chip label="Past" active={range === 'past'} onPress={() => setRange('past')} />
      </View>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox message={(q.error as Error).message} onRetry={q.refetch} />
        : !q.data?.length ? <Empty title="Nothing scheduled" text="Visits and meetings you schedule appear here." icon="schedule" />
        : q.data.map((e) => {
          const visit = e._kind === 'visit';
          const open = ['Scheduled', 'Confirmed', 'Rescheduled'].includes(e.status);
          return (
            <Card key={`${e._kind}-${e.id}`}>
              <View style={styles.row}>
                <View style={[styles.kind, { backgroundColor: visit ? '#CCFBF1' : C.primarySoft }]}>
                  <Icon name={visit ? 'location' : e.mode === 'online' ? 'video' : 'event'} size={18} color={visit ? '#0F766E' : C.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.title} numberOfLines={1}>{visit ? `Site visit${e.project_name ? ` · ${e.project_name}` : ''}` : e.title}</Text>
                  <Text style={styles.meta}>{when(e.scheduled_at)}</Text>
                </View>
                <Badge label={e.status} tone={TONES[e.status] || 'slate'} />
              </View>
              {e.contact_name ? (
                <Pressable onPress={() => e.lead_id && router.push(`/lead/${e.lead_id}`)}>
                  <Text style={styles.contact}>{e.contact_name} · {e.contact_mobile}</Text>
                </Pressable>
              ) : null}
              {e.location ? <Text style={styles.meta} numberOfLines={2}>{e.location}</Text> : null}
              {e.outcome ? <Text style={styles.meta}>Outcome: {e.outcome}</Text> : null}
              <View style={[styles.row, { marginTop: 12, flexWrap: 'wrap' }]}>
                {e.contact_mobile ? <Button title="Call" small variant="outline" icon="phone" onPress={() => Linking.openURL(`tel:${e.contact_mobile}`)} /> : null}
                {e.map_link ? <Button title="Map" small variant="outline" icon="map" onPress={() => Linking.openURL(e.map_link)} /> : null}
                {e.meeting_link ? <Button title="Join" small icon="video" onPress={() => Linking.openURL(e.meeting_link)} /> : null}
                {!visit && e.mode === 'online' && !e.meeting_link && !['Cancelled', 'Completed', 'No Show'].includes(e.status) ? (
                  <Button title="Video call" small icon="video" variant="success" onPress={() => router.push(`/meet/${e.id}`)} />
                ) : null}
                {open && can(visit ? 'visits' : 'meetings', 'edit') ? <Button title="Outcome" small variant="success" icon="check" onPress={() => setOutcomeFor(e)} /> : null}
              </View>
            </Card>
          );
        })}
      {outcomeFor ? <OutcomeSheet item={outcomeFor} onClose={() => setOutcomeFor(null)} /> : null}
    </Screen>
  );
}

function OutcomeSheet({ item, onClose }: { item: Row; onClose: () => void }) {
  const invalidate = useInvalidateLeads();
  const [status, setStatus] = useState('Completed');
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/api/${item._kind === 'visit' ? 'visits' : 'meetings'}/${item.id}/outcome`, { status, outcome, notes });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
      invalidate(); onClose();
    } catch (e) { Alert.alert('Could not save', (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet visible onClose={onClose} title="Record outcome">
      <Field label="Status">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {['Completed', 'No Show', 'Cancelled'].map((x) => <Chip key={x} label={x} active={status === x} onPress={() => setStatus(x)} />)}
        </View>
      </Field>
      <Field label="Outcome"><Input value={outcome} onChangeText={setOutcome} placeholder="e.g. Liked the 3BHK, discussing price" /></Field>
      <Field label="Notes"><Input multiline value={notes} onChangeText={setNotes} /></Field>
      <Button title="Save" variant="success" icon="check" loading={busy} onPress={save} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  kind: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: C.text },
  meta: { fontSize: 13, color: C.muted, marginTop: 4 },
  contact: { fontSize: 14, fontWeight: '600', color: C.primary, marginTop: 10 },
});
