import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, Badge, Button, Card, Icon, Screen, SectionTitle, type IconName } from '@/components/ui';
import { C } from '@/constants/theme';
import { API_URL, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { enablePush, isPushEnabledHere, pushAvailable } from '@/lib/push';

function Row({ icon, label, value, onPress }: { icon: IconName; label: string; value?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}>
      <View style={styles.rowIcon}><Icon name={icon} size={18} color={C.primary} /></View>
      <Text style={styles.rowLabel}>{label}</Text>
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {onPress ? <Icon name="chevron" size={14} color={C.faint} /> : null}
    </Pressable>
  );
}

export default function MoreScreen() {
  const { me, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const push = useQuery({ queryKey: ['push-here'], queryFn: isPushEnabledHere });
  const unread = useQuery({ queryKey: ['notifications', 'unread'], queryFn: () => api.get<{ unread: number }>('/api/notifications/unread-count') });

  const turnOnPush = async () => {
    const r = await enablePush();
    push.refetch();
    if (r === 'denied') Alert.alert('Notifications are off', 'Allow notifications for Darpann CRM in your phone Settings, then try again.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Open Settings', onPress: () => Linking.openSettings() }]);
    else if (r === 'error') Alert.alert('Could not turn on notifications', 'Please try again in a moment.');
    else if (r === 'enabled') Alert.alert('Notifications on', 'You will get alerts for new leads, follow-ups and visits.');
  };
  const confirmSignOut = () => Alert.alert('Sign out?', 'This phone will stop receiving your CRM notifications.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: async () => { setBusy(true); await signOut(); } },
  ]);

  return (
    <Screen title="More">
      <Card style={styles.profile}>
        <Avatar name={me?.user.name} size={54} />
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{me?.user.name}</Text>
          <Text style={styles.sub}>{me?.user.email}</Text>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <Badge label={me?.role.name || ''} tone="blue" />
            {me?.company ? <Badge label={me.company.name} /> : null}
          </View>
        </View>
      </Card>

      <SectionTitle>Alerts</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        <Row icon="bell" label="Notifications" value={unread.data?.unread ? `${unread.data.unread} unread` : undefined} onPress={() => router.push('/notifications')} />
        <View style={styles.divider} />
        <View style={styles.row}>
          <View style={styles.rowIcon}><Icon name="alarm" size={18} color={C.primary} /></View>
          <Text style={styles.rowLabel}>Push notifications</Text>
          {!pushAvailable ? <Badge label="Needs Firebase app files" />
            : push.data ? <Badge label="On" tone="green" /> : <Button title="Turn on" small onPress={turnOnPush} />}
        </View>
      </Card>

      <SectionTitle>Workspace</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        <Row icon="globe" label="Open full CRM on the web" onPress={() => Linking.openURL(API_URL)} />
        <View style={styles.divider} />
        <Row icon="shield" label="Sessions & security" onPress={() => Linking.openURL(`${API_URL}/profile?tab=security`)} />
      </Card>

      <Button title="Sign out" variant="outline" icon="logout" loading={busy} onPress={confirmSignOut} style={{ marginTop: 12 }} />
      <Text style={styles.version}>Darpann CRM · v{Constants.expoConfig?.version}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 18, fontWeight: '800', color: C.text },
  sub: { fontSize: 13, color: C.muted, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  rowIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: C.text },
  rowValue: { fontSize: 13, color: C.muted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.border, marginLeft: 46 },
  version: { textAlign: 'center', color: C.faint, fontSize: 12, marginTop: 20 },
});
