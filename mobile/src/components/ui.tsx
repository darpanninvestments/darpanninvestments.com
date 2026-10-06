import { SymbolView } from 'expo-symbols';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView,
  StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { C, R } from '@/constants/theme';
import { contrastText, initials } from '@/lib/format';

// ── Icons: SF Symbols on iOS, Material Symbols on Android/web ─────────────────
const ICONS = {
  home: ['house.fill', 'home'], leads: ['person.2.fill', 'group'], followups: ['clock.fill', 'schedule'],
  schedule: ['calendar', 'calendar_month'], more: ['line.3.horizontal', 'menu'], phone: ['phone.fill', 'call'],
  whatsapp: ['message.fill', 'chat'], sms: ['text.bubble.fill', 'sms'], mail: ['envelope.fill', 'mail'],
  note: ['square.and.pencil', 'edit_note'], status: ['tag.fill', 'sell'], add: ['plus', 'add'],
  search: ['magnifyingglass', 'search'], bell: ['bell.fill', 'notifications'], check: ['checkmark.circle.fill', 'check_circle'],
  chevron: ['chevron.right', 'chevron_right'], map: ['map.fill', 'map'], video: ['video.fill', 'videocam'],
  logout: ['rectangle.portrait.and.arrow.right', 'logout'], user: ['person.crop.circle.fill', 'account_circle'],
  flame: ['flame.fill', 'local_fire_department'], alarm: ['alarm.fill', 'alarm'], globe: ['globe', 'language'],
  close: ['xmark', 'close'], event: ['calendar.badge.plus', 'event'], building: ['building.2.fill', 'apartment'],
  trophy: ['trophy.fill', 'emoji_events'], arrowRight: ['arrow.right', 'arrow_forward'], clock: ['clock', 'schedule'],
  shield: ['checkmark.shield.fill', 'verified_user'], location: ['mappin.and.ellipse', 'location_on'],
  mic: ['mic.fill', 'mic'], micOff: ['mic.slash.fill', 'mic_off'], videoOff: ['video.slash.fill', 'videocam_off'],
  flip: ['arrow.triangle.2.circlepath.camera.fill', 'flip_camera_ios'], hangup: ['phone.down.fill', 'call_end'],
  share: ['square.and.arrow.up', 'share'],
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, color = C.text }: { name: IconName; size?: number; color?: string }) {
  const [ios, android] = ICONS[name];
  return <SymbolView name={{ ios, android, web: android } as any} size={size} tintColor={color} />;
}

// ── Layout ──────────────────────────────────────────────────────────────────
export function Screen({ title, subtitle, right, children, refreshing, onRefresh, scroll = true, edges = ['top'] }: {
  title?: string; subtitle?: string; right?: ReactNode; children: ReactNode; refreshing?: boolean;
  onRefresh?: () => void; scroll?: boolean; edges?: ('top' | 'bottom')[];
}) {
  const header = title ? (
    <View style={s.header}>
      <View style={{ flex: 1 }}>
        <Text style={s.title} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  ) : null;
  return (
    <SafeAreaView style={s.screen} edges={edges}>
      {scroll ? (
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.primary} /> : undefined}>
          {header}{children}
        </ScrollView>
      ) : (<View style={{ flex: 1 }}>{header}{children}</View>)}
    </SafeAreaView>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress) {
    return <Pressable onPress={onPress} style={({ pressed }) => [s.card, pressed && { opacity: 0.85 }, style]}>{children}</Pressable>;
  }
  return <View style={[s.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={s.sectionRow}>
      <Text style={s.section}>{children}</Text>
      {right}
    </View>
  );
}

// ── Controls ────────────────────────────────────────────────────────────────
type BtnVariant = 'primary' | 'outline' | 'ghost' | 'danger' | 'success';
export function Button({ title, onPress, variant = 'primary', loading, disabled, icon, style, small, textSize }: {
  title: string; onPress?: () => void; variant?: BtnVariant; loading?: boolean; disabled?: boolean;
  icon?: IconName; style?: StyleProp<ViewStyle>; small?: boolean; textSize?: number;
}) {
  const bg = { primary: C.primary, outline: C.card, ghost: 'transparent', danger: C.danger, success: C.success }[variant];
  const fg = variant === 'outline' || variant === 'ghost' ? C.primary : '#fff';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      disabled={disabled || loading} onPress={onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: bg },
        variant === 'outline' && { borderWidth: 1, borderColor: C.border }, (disabled || loading) && { opacity: 0.5 },
        pressed && { opacity: 0.8 }, style]}>
      {loading ? <ActivityIndicator color={fg} /> : (<>
        {icon ? <Icon name={icon} size={textSize ?? (small ? 15 : 17)} color={fg} /> : null}
        <Text style={[s.btnText, small && { fontSize: 14 }, textSize ? { fontSize: textSize } : null, { color: fg }]}>{title}</Text>
      </>)}
    </Pressable>
  );
}

/** Round one-tap action (Call, WhatsApp, …) */
export function ActionButton({ icon, label, color = C.primary, onPress }: { icon: IconName; label: string; color?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.action, pressed && { opacity: 0.7 }]}>
      <View style={[s.actionCircle, { backgroundColor: color + '18' }]}><Icon name={icon} size={20} color={color} /></View>
      <Text style={s.actionLabel} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, active, onPress, color }: { label: string; active?: boolean; onPress?: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, active && { backgroundColor: color || C.primary, borderColor: color || C.primary }]}>
      <Text style={[s.chipText, active && { color: '#fff' }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, color, tone = 'slate' }: { label: string; color?: string | null; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  if (color) return <View style={[s.badge, { backgroundColor: color }]}><Text style={[s.badgeText, { color: contrastText(color) }]}>{label}</Text></View>;
  const t = { slate: ['#F1F5F9', '#334155'], green: [C.successSoft, C.success], red: [C.dangerSoft, C.danger], amber: [C.warningSoft, C.warning], blue: [C.primarySoft, C.primary] }[tone];
  return <View style={[s.badge, { backgroundColor: t[0] }]}><Text style={[s.badgeText, { color: t[1] }]}>{label}</Text></View>;
}

export function Avatar({ name, size = 40 }: { name?: string | null; size?: number }) {
  const palette = ['#1e3a8a', '#0f766e', '#9333ea', '#c2410c', '#0369a1', '#be123c', '#4d7c0f', '#a16207'];
  const idx = (name || '').split('').reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: palette[idx], alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.38 }}>{initials(name)}</Text>
    </View>
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.label}>{label}</Text>
      {children}
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

export function Input(props: TextInputProps) {
  return <TextInput placeholderTextColor={C.faint} {...props} style={[s.input, props.multiline && { minHeight: 90, textAlignVertical: 'top' }, props.style]} />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <View style={s.center}><ActivityIndicator color={C.primary} /><Text style={s.muted}>{label}</Text></View>;
}

export function Empty({ title, text, icon = 'check' }: { title: string; text?: string; icon?: IconName }) {
  return (
    <View style={s.center}>
      <View style={s.emptyIcon}><Icon name={icon} size={26} color={C.faint} /></View>
      <Text style={s.emptyTitle}>{title}</Text>
      {text ? <Text style={[s.muted, { textAlign: 'center' }]}>{text}</Text> : null}
    </View>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={[s.card, { borderColor: '#FECACA', backgroundColor: C.dangerSoft }]}>
      <Text style={{ color: C.danger, fontSize: 14 }}>{message}</Text>
      {onRetry ? <Button title="Try again" variant="ghost" small onPress={onRetry} style={{ alignSelf: 'flex-start', marginTop: 6 }} /> : null}
    </View>
  );
}

/** Bottom sheet (actions, forms) */
export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={s.grabber} />
          <View style={s.sheetHeader}>
            <Text style={s.sheetTitle}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close"><Icon name="close" size={18} color={C.muted} /></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 520 }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** In-app banner for push messages that arrive while the app is open */
export function Banner({ title, body, onPress, onHide }: { title: string; body: string; onPress?: () => void; onHide: () => void }) {
  const insets = useSafeAreaInsets();
  const [y] = useState(() => new Animated.Value(-140));
  useEffect(() => {
    Animated.spring(y, { toValue: 0, useNativeDriver: true }).start();
    const t = setTimeout(() => Animated.timing(y, { toValue: -160, duration: 250, useNativeDriver: true }).start(onHide), 5000);
    return () => clearTimeout(t);
  }, [y, onHide]);
  return (
    <Animated.View style={[s.banner, { top: insets.top + 6, transform: [{ translateY: y }] }]}>
      <Pressable onPress={() => { onPress?.(); onHide(); }} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <View style={[s.actionCircle, { width: 36, height: 36, backgroundColor: C.primarySoft }]}><Icon name="bell" size={17} color={C.primary} /></View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: C.text }} numberOfLines={1}>{title}</Text>
          {body ? <Text style={{ color: C.muted, fontSize: 13 }} numberOfLines={2}>{body}</Text> : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 16, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  title: { fontSize: 28, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: C.muted, marginTop: 2 },
  card: { backgroundColor: C.card, borderRadius: R.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: C.border, padding: 14, marginBottom: 12 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 8 },
  section: { fontSize: 13, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.6 },
  btn: { minHeight: 50, borderRadius: R.md, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnSmall: { minHeight: 40, paddingHorizontal: 14 },
  btnText: { fontSize: 16, fontWeight: '700' },
  action: { alignItems: 'center', width: 64, gap: 6 },
  actionCircle: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontSize: 11, fontWeight: '600', color: C.muted },
  chip: { paddingHorizontal: 14, height: 36, borderRadius: 18, borderWidth: 1, borderColor: C.border, backgroundColor: C.card, justifyContent: 'center', marginRight: 8 },
  chipText: { fontSize: 13, fontWeight: '600', color: C.text },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { fontSize: 11, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600', color: '#475569', marginBottom: 6 },
  error: { fontSize: 12, color: C.danger, marginTop: 4 },
  input: { minHeight: 50, borderWidth: 1, borderColor: C.border, borderRadius: R.md, backgroundColor: C.card, paddingHorizontal: 14, fontSize: 16, color: C.text },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 8 },
  muted: { color: C.muted, fontSize: 14 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 8 },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.border, marginBottom: 10 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sheetTitle: { fontSize: 18, fontWeight: '800', color: C.text },
  banner: { position: 'absolute', left: 12, right: 12, zIndex: 100, backgroundColor: C.card, borderRadius: R.lg, padding: 12,
    shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
});
