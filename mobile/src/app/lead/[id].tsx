import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CompleteFollowUpSheet, ContactActions, FollowUpSheet, NoteSheet, StatusSheet } from '@/components/lead-actions';
import { Avatar, Badge, Button, Card, Chip, Empty, ErrorBox, Icon, Loading, Screen, SectionTitle } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, isPast, money, when } from '@/lib/format';

const TL_FILTERS = [
  ['', 'All'], ['call,whatsapp,sms,email', 'Communication'], ['note', 'Notes'], ['status,assignment', 'Status'],
  ['followup', 'Follow-ups'], ['visit,meeting', 'Visits'],
] as const;

function Info({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={styles.info}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

export default function LeadDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAuth();
  const [sheet, setSheet] = useState<'note' | 'status' | 'followup' | null>(null);
  const [completeFu, setCompleteFu] = useState<Row | null>(null);
  const [tl, setTl] = useState('');
  const lead = useQuery({ queryKey: ['lead', id], queryFn: () => api.get(`/api/leads/${id}`) });
  const timeline = useQuery({ queryKey: ['timeline', id, tl], queryFn: () => api.get<Row[]>(`/api/leads/${id}/timeline`, { type: tl }) });
  const l = lead.data;
  const refresh = () => { lead.refetch(); timeline.refetch(); };

  if (lead.isLoading) return <Loading />;
  if (lead.error || !l) return <Screen edges={[]}><ErrorBox message={(lead.error as Error)?.message || 'Lead not found'} onRetry={refresh} /></Screen>;
  const pending = (l.followups || []).filter((f: Row) => f.status === 'pending');

  return (
    <Screen edges={[]} refreshing={lead.isRefetching} onRefresh={refresh}>
      <Stack.Screen options={{ title: l.code }} />
      <Card>
        <View style={styles.head}>
          <Avatar name={l.name} size={52} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{l.name}</Text>
            <Text style={styles.sub}>{l.mobile}{l.email ? ` · ${l.email}` : ''}</Text>
          </View>
          <Badge label={l.priority} tone={l.priority === 'Hot' ? 'red' : l.priority === 'Cold' ? 'blue' : 'amber'} />
        </View>
        <Pressable disabled={!can('leads', 'edit')} onPress={() => setSheet('status')} style={styles.statusRow}>
          <Badge label={l.status_name || 'No status'} color={l.status_color} />
          {l.sub_status_name ? <Text style={styles.sub}>{l.sub_status_name}</Text> : null}
          {can('leads', 'edit') ? <Text style={styles.change}>Change</Text> : null}
        </Pressable>
        <View style={styles.divider} />
        <ContactActions lead={l} />
      </Card>

      <View style={styles.actions}>
        <Button title="Note" icon="note" variant="outline" small style={{ flex: 1 }} onPress={() => setSheet('note')} />
        {can('followups', 'add') ? <Button title="Follow-up" icon="alarm" variant="outline" small style={{ flex: 1 }} onPress={() => setSheet('followup')} /> : null}
        {can('leads', 'edit') ? <Button title="Status" icon="status" small style={{ flex: 1 }} onPress={() => setSheet('status')} /> : null}
      </View>

      {pending.length > 0 ? (<>
        <SectionTitle>Pending follow-ups</SectionTitle>
        {pending.map((f: Row) => (
          <Card key={f.id} style={styles.fuRow}>
            <Icon name="clock" size={18} color={isPast(f.due_at) ? C.danger : C.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.fuWhen, isPast(f.due_at) && { color: C.danger }]}>{when(f.due_at)}{isPast(f.due_at) ? ' · overdue' : ''}</Text>
              {f.notes ? <Text style={styles.sub} numberOfLines={1}>{f.notes}</Text> : null}
            </View>
            {can('followups', 'edit') ? <Button title="Done" small variant="success" onPress={() => setCompleteFu({ ...f, name: l.name })} /> : null}
          </Card>
        ))}
      </>) : null}

      <SectionTitle>Details</SectionTitle>
      <Card>
        <Info label="Owner" value={l.assigned_to_name || 'Unassigned'} />
        <Info label="Source" value={[l.source_name, l.sub_source].filter(Boolean).join(' · ')} />
        <Info label="Project" value={l.project_name} />
        <Info label="Property type" value={l.property_type} />
        <Info label="Budget" value={l.budget_min && l.budget_max ? `${money(l.budget_min)} – ${money(l.budget_max)}`
          : l.budget_max ? `Up to ${money(l.budget_max)}` : l.budget_min ? `From ${money(l.budget_min)}` : null} />
        <Info label="Purpose" value={l.purpose} />
        <Info label="Preferred location" value={l.preferred_location} />
        <Info label="City" value={[l.city, l.state].filter(Boolean).join(', ')} />
        <Info label="Next action" value={l.next_action} />
        <Info label="Visits / meetings" value={`${l.visit_count} / ${l.meeting_count}`} />
        <Info label="Created" value={when(l.created_at)} />
        {l.requirement ? <Text style={styles.requirement}>{l.requirement}</Text> : null}
        {l.notes ? <Text style={[styles.requirement, styles.remarks]}>{`Remarks: ${l.notes}`}</Text> : null}
      </Card>

      <SectionTitle>Timeline</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {TL_FILTERS.map(([v, label]) => <Chip key={v} label={label} active={tl === v} onPress={() => setTl(v)} />)}
      </View>
      {timeline.isLoading ? <Loading /> : !timeline.data?.length ? <Empty title="No activity yet" /> : timeline.data.map((a) => (
        <View key={a.id} style={styles.tlItem}>
          <View style={[styles.tlDot, a.is_pinned && { backgroundColor: C.gold }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.tlTitle}>{a.title}</Text>
            {a.description ? <Text style={styles.tlDesc}>{a.description}</Text> : null}
            <Text style={styles.tlMeta}>{a.user_name} · {ago(a.created_at)}{!a.is_internal ? ' · client-facing' : ''}</Text>
          </View>
        </View>
      ))}

      {sheet === 'note' ? <NoteSheet lead={l} visible onClose={() => setSheet(null)} /> : null}
      {sheet === 'status' ? <StatusSheet lead={l} visible onClose={() => setSheet(null)} /> : null}
      {sheet === 'followup' ? <FollowUpSheet lead={l} visible onClose={() => setSheet(null)} /> : null}
      {completeFu ? <CompleteFollowUpSheet fu={completeFu} visible onClose={() => setCompleteFu(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 20, fontWeight: '800', color: C.text },
  sub: { fontSize: 13, color: C.muted, marginTop: 2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  change: { color: C.primary, fontWeight: '700', fontSize: 13, marginLeft: 'auto' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.border, marginVertical: 14 },
  actions: { flexDirection: 'row', gap: 8, marginBottom: 6 },
  fuRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fuWhen: { fontSize: 14, fontWeight: '700', color: C.text },
  info: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, gap: 12 },
  infoLabel: { fontSize: 13, color: C.muted },
  infoValue: { fontSize: 14, color: C.text, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  requirement: { marginTop: 10, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, fontSize: 14, color: '#334155' },
  remarks: { backgroundColor: '#FFFBEB' },
  tlItem: { flexDirection: 'row', gap: 12, paddingBottom: 14 },
  tlDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.primary, marginTop: 5 },
  tlTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  tlDesc: { fontSize: 13, color: '#475569', marginTop: 2 },
  tlMeta: { fontSize: 11, color: C.faint, marginTop: 3 },
});
