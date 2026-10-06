import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar, Badge, Chip, Empty, ErrorBox, Icon, Input, Loading, s as ui } from '@/components/ui';
import { C, R } from '@/constants/theme';
import { api, type Paged, type Row } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useMeta } from '@/lib/data';
import { isPast, money, phoneForWhatsApp, when } from '@/lib/format';

const PAGE = 25;
/** keeps the floating button above the native tab bar (incl. the iOS 26 floating bar) */
const TAB_BAR_CLEARANCE = 72;

export default function LeadsScreen() {
  const { can } = useAuth();
  const insets = useSafeAreaInsets();
  const meta = useMeta();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [statusId, setStatusId] = useState<number | null>(null);
  const [followup, setFollowup] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 350); return () => clearTimeout(t); }, [q]);

  const params = { q: search, followup, sort: '-created_at' };
  const list = useInfiniteQuery({
    queryKey: ['leads', params, statusId],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.get<Paged>('/api/leads', { ...params, status_id: statusId ?? '', page: pageParam, page_size: PAGE }),
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
  });
  const stats = useQuery({ queryKey: ['leads', 'stats', params], queryFn: () => api.get('/api/leads/stats', params) });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total;

  const header = (
    <View style={{ paddingHorizontal: 16 }}>
      <View style={ui.header}>
        <View style={{ flex: 1 }}>
          <Text style={ui.title}>Leads</Text>
          <Text style={ui.subtitle}>{total === undefined ? ' ' : `${total} lead${total === 1 ? '' : 's'}`}</Text>
        </View>
      </View>
      <View style={styles.searchWrap}>
        <View style={styles.searchIcon}><Icon name="search" size={16} color={C.faint} /></View>
        <Input value={q} onChangeText={setQ} placeholder="Name, mobile, email or ID" style={{ paddingLeft: 38 }} returnKeyType="search"
          autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" accessibilityLabel="Search leads" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 12 }}>
        <Chip label={`All${stats.data ? ` · ${stats.data.total}` : ''}`} active={statusId === null} onPress={() => setStatusId(null)} />
        {(meta.data?.statuses || []).map((st) => (
          <Chip key={st.id} label={`${st.name}${stats.data ? ` · ${stats.data.by_status?.[String(st.id)] ?? 0}` : ''}`}
            active={statusId === st.id} color={st.color} onPress={() => setStatusId(statusId === st.id ? null : st.id)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        {[['', 'Any follow-up'], ['overdue', 'Overdue'], ['today', 'Due today'], ['none', 'No follow-up']].map(([v, l]) => (
          <Chip key={v} label={l} active={followup === v} onPress={() => setFollowup(v)} color={v === 'overdue' ? C.danger : undefined} />
        ))}
      </ScrollView>
    </View>
  );

  return (
    <SafeAreaView style={ui.screen} edges={['top']}>
      <FlatList
        data={items}
        keyExtractor={(l) => String(l.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: 170 }}
        refreshControl={<RefreshControl refreshing={list.isRefetching && !list.isFetchingNextPage} onRefresh={list.refetch} tintColor={C.primary} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => list.hasNextPage && !list.isFetchingNextPage && list.fetchNextPage()}
        ListEmptyComponent={list.isLoading ? <Loading /> : list.error ? <View style={{ padding: 16 }}><ErrorBox message={(list.error as Error).message} onRetry={list.refetch} /></View>
          : <Empty title="No leads found" text="Try another search or filter." icon="leads" />}
        ListFooterComponent={list.isFetchingNextPage ? <Loading label="Loading more…" /> : null}
        renderItem={({ item }) => <LeadCard lead={item} />}
      />
      {can('leads', 'add') ? (
        <Pressable onPress={() => router.push('/lead/new')} style={({ pressed }) => [styles.fab, { bottom: insets.bottom + TAB_BAR_CLEARANCE }, pressed && { transform: [{ scale: 0.96 }] }]} accessibilityLabel="Add lead">
          <Icon name="add" size={26} color="#fff" />
        </Pressable>
      ) : null}
    </SafeAreaView>
  );
}

function LeadCard({ lead }: { lead: Row }) {
  const overdue = isPast(lead.next_followup_at);
  return (
    <Pressable onPress={() => router.push(`/lead/${lead.id}`)} style={({ pressed }) => [styles.card, overdue && styles.overdue, pressed && { opacity: 0.85 }]}>
      <View style={styles.row}>
        <Avatar name={lead.name} size={42} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>{lead.name}</Text>
            {lead.priority === 'Hot' ? <Icon name="flame" size={14} color="#DB2777" /> : null}
          </View>
          <Text style={styles.meta} numberOfLines={1}>{lead.mobile} · {lead.code}</Text>
        </View>
        <Pressable hitSlop={8} onPress={() => Linking.openURL(`tel:${lead.mobile}`)} style={styles.quick} accessibilityLabel={`Call ${lead.name}`}>
          <Icon name="phone" size={17} color={C.primary} />
        </Pressable>
        <Pressable hitSlop={8} onPress={() => Linking.openURL(`https://wa.me/${phoneForWhatsApp(lead.mobile)}`)} style={[styles.quick, { backgroundColor: '#DCFCE7' }]} accessibilityLabel={`WhatsApp ${lead.name}`}>
          <Icon name="whatsapp" size={17} color={C.whatsapp} />
        </Pressable>
      </View>
      <View style={[styles.row, { marginTop: 10, flexWrap: 'wrap' }]}>
        <Badge label={lead.status_name || 'No status'} color={lead.status_color} />
        {lead.sub_status_name ? <Text style={styles.sub}>{lead.sub_status_name}</Text> : null}
      </View>
      <View style={[styles.row, { marginTop: 8, justifyContent: 'space-between' }]}>
        <Text style={styles.detail} numberOfLines={1}>{[lead.project_name, lead.budget_max ? money(lead.budget_max) : null, lead.source_name].filter(Boolean).join(' · ') || 'No project yet'}</Text>
        <Text style={[styles.detail, { color: overdue ? C.danger : C.muted, fontWeight: overdue ? '700' : '400' }]}>
          {lead.next_followup_at ? when(lead.next_followup_at) : 'No follow-up'}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  searchWrap: { justifyContent: 'center' },
  searchIcon: { position: 'absolute', left: 14, zIndex: 1 },
  card: { backgroundColor: C.card, marginHorizontal: 16, marginBottom: 10, borderRadius: R.lg, padding: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border },
  overdue: { borderLeftWidth: 3, borderLeftColor: C.danger },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', color: C.text, flexShrink: 1 },
  meta: { fontSize: 13, color: C.muted, marginTop: 2 },
  quick: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  sub: { fontSize: 12, color: C.muted },
  detail: { fontSize: 12, color: C.muted, flexShrink: 1 },
  fab: { position: 'absolute', right: 20, width: 58, height: 58, borderRadius: 29, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
});
