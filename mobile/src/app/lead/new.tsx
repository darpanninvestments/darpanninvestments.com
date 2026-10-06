import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';

import { Button, Card, Chip, Field, Input, Screen } from '@/components/ui';
import { C } from '@/constants/theme';
import { api, ApiError, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useInvalidateLeads, useMeta } from '@/lib/data';

export default function NewLeadScreen() {
  const { me } = useAuth();
  const meta = useMeta();
  const invalidate = useInvalidateLeads();
  const [f, setF] = useState<Row>({ priority: 'Warm', company_id: me?.company?.id ?? null });
  const [dups, setDups] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (patch: Row) => setF((x) => ({ ...x, ...patch }));

  // live duplicate warning, same rule as the web CRM
  useEffect(() => {
    const digits = String(f.mobile || '').replace(/\D/g, '');
    if (digits.length < 7 && !f.email) return;
    const t = setTimeout(() => {
      api.get<{ duplicates: Row[] }>('/api/leads/check-duplicate', { mobile: f.mobile, email: f.email, company_id: f.company_id })
        .then((r) => setDups(r.duplicates)).catch(() => setDups([]));
    }, 500);
    return () => clearTimeout(t);
  }, [f.mobile, f.email, f.company_id]);

  const save = async (force = false) => {
    setBusy(true);
    try {
      const body = { ...f, budget_max: f.budget_max ? Number(f.budget_max) : null, force };
      const lead = await api.post('/api/leads', body);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
      invalidate();
      router.replace(`/lead/${lead.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        Alert.alert('Possible duplicate', 'A lead with this mobile or email already exists. Create anyway?', [
          { text: 'Cancel', style: 'cancel' }, { text: 'Create anyway', onPress: () => save(true) }]);
      } else Alert.alert('Could not create lead', (e as Error).message);
    } finally { setBusy(false); }
  };

  const valid = !!String(f.name || '').trim() && String(f.mobile || '').replace(/\D/g, '').length >= 7 && (!me?.is_global || !!f.company_id);
  return (
    <Screen edges={['bottom']}>
      {me?.is_global && (meta.data?.companies.length ?? 0) > 1 ? (
        <Field label="Company *">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {meta.data!.companies.map((c) => <Chip key={c.id} label={c.name} active={f.company_id === c.id} onPress={() => set({ company_id: c.id })} />)}
          </ScrollView>
        </Field>
      ) : null}
      <Field label="Full name *"><Input value={f.name} onChangeText={(v) => set({ name: v })} autoFocus autoCapitalize="words" textContentType="name" /></Field>
      <Field label="Mobile *"><Input value={f.mobile} onChangeText={(v) => set({ mobile: v })} keyboardType="phone-pad" textContentType="telephoneNumber" /></Field>
      {dups.length ? (
        <Card style={{ backgroundColor: C.warningSoft, borderColor: '#FDE68A' }}>
          <Text style={{ color: '#92400E', fontWeight: '700' }}>Possible duplicate</Text>
          {dups.map((d) => <Text key={d.id} style={{ color: '#92400E', fontSize: 13 }}>{d.code} · {d.visible ? `${d.name} · ${d.mobile}` : `owned by ${d.assigned_to_name || 'another user'}`}</Text>)}
        </Card>
      ) : null}
      <Field label="Email"><Input value={f.email} onChangeText={(v) => set({ email: v })} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} /></Field>
      <Field label="Source">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {(meta.data?.sources || []).map((x) => <Chip key={x.id} label={x.name} active={f.source_id === x.id} onPress={() => set({ source_id: x.id })} />)}
        </ScrollView>
      </Field>
      <Field label="Interested project">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {(meta.data?.projects || []).map((x) => <Chip key={x.id} label={x.name} active={f.project_id === x.id} onPress={() => set({ project_id: f.project_id === x.id ? null : x.id })} />)}
        </ScrollView>
      </Field>
      <Field label="Priority">
        <View style={{ flexDirection: 'row' }}>
          {['Hot', 'Warm', 'Cold'].map((p) => <Chip key={p} label={p} active={f.priority === p} onPress={() => set({ priority: p })} />)}
        </View>
      </Field>
      <Field label="Budget (₹)"><Input value={f.budget_max ? String(f.budget_max) : ''} onChangeText={(v) => set({ budget_max: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="e.g. 15000000" /></Field>
      <Field label="Preferred location"><Input value={f.preferred_location} onChangeText={(v) => set({ preferred_location: v })} /></Field>
      <Field label="Requirement"><Input multiline value={f.requirement} onChangeText={(v) => set({ requirement: v })} placeholder="e.g. 3BHK villa, ready to move" /></Field>
      <Button title="Create lead" icon="add" loading={busy} disabled={!valid} onPress={() => save(false)} />
    </Screen>
  );
}
