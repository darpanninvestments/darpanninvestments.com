import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';

import { C } from '@/constants/theme';
import { api, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fillTemplate, useInvalidateLeads, useMeta } from '@/lib/data';
import { phoneForWhatsApp } from '@/lib/format';

import { WhenPicker } from './when-picker';
import { ActionButton, Button, Chip, Field, Input, Sheet } from './ui';

const ok = () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
const fail = (e: unknown) => Alert.alert('Something went wrong', (e as Error).message);

/** Record a communication on the lead timeline (same as the web CRM). */
async function logActivity(leadId: number, type: string, description: string, extra: Row = {}) {
  await api.post(`/api/leads/${leadId}/activity`, { type, description, ...extra }).catch(() => null);
}

/** One-tap contact row: Call, WhatsApp, SMS, Email. */
export function ContactActions({ lead }: { lead: Row }) {
  const { me } = useAuth();
  const meta = useMeta();
  const invalidate = useInvalidateLeads();
  const open = async (url: string, type: string, text: string) => {
    try {
      await Linking.openURL(url);
      await logActivity(lead.id, type, text, type === 'whatsapp' ? { is_internal: false } : {});
      invalidate();
    } catch {
      Alert.alert('Not available', 'This action is not available on this device.');
    }
  };
  const waText = () => {
    const tpl = meta.data?.templates.find((t) => t.channel === 'whatsapp');
    return tpl ? fillTemplate(tpl.body, { name: lead.name, agent: me?.user.name, project: lead.project_name || 'our projects' }) : `Hello ${lead.name}, `;
  };
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <ActionButton icon="phone" label="Call" onPress={() => open(`tel:${lead.mobile}`, 'call', 'Called from mobile app')} />
      <ActionButton icon="whatsapp" label="WhatsApp" color={C.whatsapp}
        onPress={() => { const t = waText(); open(`https://wa.me/${phoneForWhatsApp(lead.mobile)}?text=${encodeURIComponent(t)}`, 'whatsapp', t); }} />
      <ActionButton icon="sms" label="SMS" color={C.muted} onPress={() => open(`sms:${lead.mobile}`, 'sms', 'SMS from mobile app')} />
      <ActionButton icon="mail" label="Email" color="#7C3AED"
        onPress={() => (lead.email ? open(`mailto:${lead.email}`, 'email', 'Email from mobile app') : Alert.alert('No email', 'This lead has no email address.'))} />
    </View>
  );
}

export function NoteSheet({ lead, visible, onClose }: { lead: Row; visible: boolean; onClose: () => void }) {
  const invalidate = useInvalidateLeads();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.post(`/api/leads/${lead.id}/activity`, { type: 'note', description: text.trim() }); ok(); invalidate(); setText(''); onClose(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Add note">
      <Input multiline autoFocus value={text} onChangeText={setText} placeholder="What happened? e.g. Wants 3BHK near Golf Course Road" />
      <Button title="Save note" icon="note" loading={busy} disabled={!text.trim()} onPress={save} style={{ marginTop: 14 }} />
    </Sheet>
  );
}

export function StatusSheet({ lead, visible, onClose }: { lead: Row; visible: boolean; onClose: () => void }) {
  const meta = useMeta();
  const invalidate = useInvalidateLeads();
  const [statusId, setStatusId] = useState<number | null>(lead.status_id ?? null);
  const [subId, setSubId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [fu, setFu] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const st = meta.data?.statuses.find((x) => x.id === statusId);
  const needsReason = !!st && (st.requires_reason || st.category === 'lost');
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/api/leads/${lead.id}/status`, {
        status_id: statusId, sub_status_id: subId, loss_reason: reason || null, note: note || null,
        followup_at: fu ? fu.toISOString() : null,
      });
      ok(); invalidate(); onClose();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Change status">
      <Field label="Status">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(meta.data?.statuses || []).map((x) => (
            <Pressable key={x.id} onPress={() => { setStatusId(x.id); setSubId(null); }}
              style={{ paddingHorizontal: 12, height: 36, borderRadius: 18, justifyContent: 'center', borderWidth: 2, borderColor: x.color, backgroundColor: statusId === x.id ? x.color : C.card }}>
              <Text style={{ fontWeight: '700', fontSize: 13, color: statusId === x.id ? '#fff' : x.color }}>{x.name}</Text>
            </Pressable>
          ))}
        </View>
      </Field>
      {st?.sub_statuses.length ? (
        <Field label={needsReason ? 'Reason' : 'Sub-status'}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {st.sub_statuses.map((x) => <Chip key={x.id} label={x.name} active={subId === x.id} onPress={() => setSubId(x.id)} />)}
          </ScrollView>
        </Field>
      ) : null}
      {needsReason ? (
        <Field label="Loss reason">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {(meta.data?.lookups.loss_reason || []).map((x) => <Chip key={x.id} label={x.name} active={reason === x.name} onPress={() => setReason(x.name)} />)}
          </ScrollView>
        </Field>
      ) : null}
      <Field label="Note (optional)"><Input value={note} onChangeText={setNote} placeholder="Add context" /></Field>
      {st?.category === 'open' ? <Field label="Next follow-up (optional)"><WhenPicker value={fu} onChange={setFu} /></Field> : null}
      <Button title="Update status" icon="status" loading={busy} disabled={!statusId || (needsReason && !reason && !subId)} onPress={save} />
    </Sheet>
  );
}

export function FollowUpSheet({ lead, visible, onClose }: { lead: Row; visible: boolean; onClose: () => void }) {
  const invalidate = useInvalidateLeads();
  const [due, setDue] = useState<Date | null>(null);
  const [notes, setNotes] = useState('');
  const [type, setType] = useState('call');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.post('/api/followups', { lead_id: lead.id, due_at: due!.toISOString(), notes, type }); ok(); invalidate(); onClose(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Schedule follow-up">
      <Field label="When"><WhenPicker value={due} onChange={setDue} /></Field>
      <Field label="Type">
        <View style={{ flexDirection: 'row' }}>
          {['call', 'whatsapp', 'meeting', 'visit'].map((t) => <Chip key={t} label={t[0].toUpperCase() + t.slice(1)} active={type === t} onPress={() => setType(t)} />)}
        </View>
      </Field>
      <Field label="Notes"><Input value={notes} onChangeText={setNotes} placeholder="e.g. Share price list" /></Field>
      <Button title="Schedule" icon="alarm" loading={busy} disabled={!due} onPress={save} />
    </Sheet>
  );
}

const OUTCOMES = ['Completed', 'No Answer', 'Busy', 'Call Back', 'Not Required'];

export function CompleteFollowUpSheet({ fu, visible, onClose }: { fu: Row; visible: boolean; onClose: () => void }) {
  const invalidate = useInvalidateLeads();
  const [outcome, setOutcome] = useState('Completed');
  const [notes, setNotes] = useState('');
  const [next, setNext] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post(`/api/followups/${fu.id}/complete`, { outcome, notes, next_followup_at: next ? next.toISOString() : undefined });
      ok(); invalidate(); onClose();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={`Complete · ${fu.name || 'follow-up'}`}>
      <Field label="Outcome">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {OUTCOMES.map((o) => <Chip key={o} label={o} active={outcome === o} onPress={() => setOutcome(o)} />)}
        </View>
        {['No Answer', 'Busy', 'Call Back'].includes(outcome) && !next ? (
          <Text style={{ color: C.muted, fontSize: 12, marginTop: 6 }}>A retry follow-up will be created automatically.</Text>
        ) : null}
      </Field>
      <Field label="Notes"><Input multiline value={notes} onChangeText={setNotes} placeholder="What was discussed?" /></Field>
      <Field label="Next follow-up (optional)"><WhenPicker value={next} onChange={setNext} /></Field>
      <Button title="Complete" variant="success" icon="check" loading={busy} onPress={save} />
    </Sheet>
  );
}

export function RescheduleSheet({ fu, visible, onClose }: { fu: Row; visible: boolean; onClose: () => void }) {
  const invalidate = useInvalidateLeads();
  const [due, setDue] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.post(`/api/followups/${fu.id}/reschedule`, { due_at: due!.toISOString() }); ok(); invalidate(); onClose(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Reschedule">
      <Field label="New time"><WhenPicker value={due} onChange={setDue} /></Field>
      <Button title="Reschedule" icon="clock" loading={busy} disabled={!due} onPress={save} />
    </Sheet>
  );
}
