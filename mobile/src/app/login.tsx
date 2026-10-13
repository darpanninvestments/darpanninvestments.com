import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Icon, Input, type IconName } from '@/components/ui';
import { C, R } from '@/constants/theme';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LOGO_RATIO = 1280 / 398; // full Darpann logo (tower + wordmark)

const TRUST: { icon: IconName; text: string }[] = [
  { icon: 'shield', text: 'Secure sign-in' },
  { icon: 'bell', text: 'Instant lead alerts' },
  { icon: 'leads', text: 'Your leads, anywhere' },
];

function maskEmail(e: string) {
  const [user, domain] = e.split('@');
  return domain ? `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}` : e;
}

export default function LoginScreen() {
  const { signIn } = useAuth();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // email/code = one-time code sign-in; password = email + password; forgot/reset = new password with an emailed code
  const [step, setStep] = useState<'email' | 'code' | 'password' | 'forgot' | 'reset'>('email');
  const [passwordOn, setPasswordOn] = useState(false);
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<TextInput>(null);

  // ── responsive layout ──
  const tablet = Math.min(width, height) >= 600;
  const wide = width >= 900 && width > height; // tablet landscape: brand panel + form side by side
  const compact = height < 700; // iPhone SE / small Android
  const card = tablet && !wide; // tablet portrait: brand on top, form in a floating card
  // tablets scale type + controls up so the screen is filled, not floating in empty space
  const k = tablet ? Math.min(1.45, Math.max(1.15, Math.min(width, height) / 720)) : 1;
  const logoW = wide ? Math.min(width * 0.32, 440) : card ? Math.min(width * 0.47, 480) : compact ? Math.min(width * 0.66, 260) : Math.min(width * 0.88, 460);
  const cardW = Math.min(width - 2 * Math.max(28, width * 0.07), 760);
  const fs = (n: number) => Math.round(n * k);

  // the server decides which sign-in methods are offered; password comes first when it is on
  useEffect(() => {
    api.get<{ password_login_enabled: boolean }>('/api/auth/config')
      .then((c) => { if (c.password_login_enabled) { setPasswordOn(true); setStep((st) => (st === 'email' ? 'password' : st)); } })
      .catch(() => null);
  }, []);
  const go = (to: typeof step) => { setStep(to); setError(''); setCode(''); setPassword(''); setNewPassword(''); };

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async () => {
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return setError('Enter a valid work email address');
    setError(''); setBusy(true);
    try {
      const r = await api.post<{ challenge: string }>('/api/auth/login-code', { email: clean, client: 'mobile' });
      setEmail(clean); setChallenge(r.challenge); setCode(''); setStep('code'); setCooldown(60);
      setTimeout(() => codeRef.current?.focus(), 300);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const verify = async (value = code) => {
    if (value.length !== 6 || busy) return;
    setError(''); setBusy(true);
    try {
      const r = await api.post<{ token?: string }>('/api/auth/login-code/verify', { email, code: value, client: 'mobile', challenge });
      if (!r.token) throw new Error('This server does not support app sign-in yet. Please update the CRM server.');
      await signIn(r.token);
    } catch (e) { setError((e as Error).message); setCode(''); setBusy(false); }
  };

  const cleanEmail = () => {
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) { setError('Enter a valid work email address'); return null; }
    return clean;
  };

  const signInWithPassword = async (pw = password) => {
    const clean = cleanEmail();
    if (!clean) return;
    if (!pw) return setError('Enter your password');
    setError(''); setBusy(true);
    try {
      const r = await api.post<{ token?: string }>('/api/auth/login', { email: clean, password: pw, client: 'mobile' });
      if (!r.token) throw new Error('This server does not support app sign-in yet. Please update the CRM server.');
      await signIn(r.token);
    } catch (e) { setError((e as Error).message); setPassword(''); setBusy(false); }
  };

  const sendReset = async () => {
    const clean = cleanEmail();
    if (!clean) return;
    setError(''); setBusy(true);
    try {
      await api.post('/api/auth/forgot-password', { email: clean });
      setEmail(clean); setCode(''); setNewPassword(''); setStep('reset'); setCooldown(60);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (code.length !== 6) return setError('Enter the 6-digit code from the email');
    if (newPassword.length < 8) return setError('Use at least 8 characters with letters and numbers');
    setError(''); setBusy(true);
    try {
      await api.post('/api/auth/reset-password', { email, code, new_password: newPassword });
      await signInWithPassword(newPassword);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  const h1 = [styles.h1, { fontSize: compact ? 24 : tablet ? 32 : 28 }];
  const para = [styles.p, { fontSize: fs(15), lineHeight: fs(22) }];
  const field = [styles.input, { minHeight: 54 * k, fontSize: fs(17) }];
  const emailInput = (submit: 'code' | 'reset' | 'next') => (<>
    <Text style={[styles.label, { fontSize: fs(13) }]}>Work email</Text>
    <Input value={email} onChangeText={(v) => { setEmail(v); if (error) setError(''); }} placeholder="you@darpanninvestments.com"
      keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username"
      returnKeyType={submit === 'next' ? 'next' : 'send'} accessibilityLabel="Work email" style={field}
      onSubmitEditing={() => { if (submit === 'code') sendCode(); else if (submit === 'reset') sendReset(); }} />
  </>);
  const methodTabs = passwordOn ? (
    <View style={styles.tabs} accessibilityRole="tablist">
      {([['password', 'Password'], ['email', 'Email code']] as const).map(([to, label]) => {
        const on = (step === 'password') === (to === 'password');
        return (
          <Pressable key={to} onPress={() => go(to)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={[styles.tab, { minHeight: 42 * k }, on && styles.tabOn]}>
            <Text style={[styles.tabText, { fontSize: fs(14) }, on && { color: C.primary }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const brand = (
    <View style={[styles.brand, wide ? styles.brandWide : card ? { paddingBottom: 40 * k } : { paddingTop: insets.top + (compact ? 16 : 36), paddingBottom: compact ? 26 : 44 }]}>
      <Image source={require('@/assets/images/logo-full.png')} style={{ width: logoW, height: logoW / LOGO_RATIO }}
        contentFit="contain" accessibilityLabel="Darpann Investments – Reflecting your dreams" />
      <View style={[styles.pill, { marginTop: compact ? 14 : 20 }]}>
        <View style={styles.pillDot} />
        <Text style={[styles.pillText, { fontSize: fs(12) }]}>Real Estate CRM</Text>
      </View>
      {wide || (!compact && height > 780) ? (
        <Text style={[styles.headline, wide && styles.headlineWide, card && { fontSize: 26, lineHeight: 34, maxWidth: cardW }]}>
          Every lead, visit and booking — <Text style={{ color: C.gold }}>in your pocket.</Text>
        </Text>
      ) : null}
      {tablet ? (
        <View style={[{ marginTop: 28, gap: 14 }, card && styles.trustInline]}>
          {TRUST.map((t) => (
            <View key={t.text} style={styles.trustRow}>
              <View style={styles.trustIcon}><Icon name={t.icon} size={fs(16)} color={C.gold} /></View>
              <Text style={[styles.trustText, { fontSize: fs(15) }]}>{t.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );

  const form = (
    <View style={[styles.form, card ? [styles.formCard, { width: cardW, padding: 36 * k }] : wide ? { maxWidth: 440, alignSelf: 'center' } : null]}>
      <View style={[styles.iconBox, { width: 50 * k, height: 50 * k, borderRadius: 15 * k }]}><Icon name={step === 'email' ? 'mail' : 'shield'} size={fs(22)} color={C.gold} /></View>
      {step === 'password' ? (<>
        <Text style={h1}>Sign in</Text>
        <Text style={para}>Use your work email and password, or switch to a one-time email code.</Text>
        {methodTabs}
        {emailInput('next')}
        <Text style={[styles.label, { fontSize: fs(13), marginTop: 14 }]}>Password</Text>
        <Input value={password} onChangeText={(v) => { setPassword(v); if (error) setError(''); }} secureTextEntry autoCapitalize="none"
          autoCorrect={false} autoComplete="current-password" textContentType="password" returnKeyType="go"
          onSubmitEditing={() => signInWithPassword()} accessibilityLabel="Password" style={field} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Sign in" icon="arrowRight" loading={busy} disabled={!email.trim() || !password} onPress={() => signInWithPassword()} style={[styles.cta, { minHeight: 54 * k }]} textSize={fs(16)} />
        <View style={[styles.row, { justifyContent: 'center' }]}>
          <Pressable onPress={() => go('forgot')} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }]}>Forgot / set password</Text>
          </Pressable>
        </View>
      </>) : step === 'forgot' ? (<>
        <Text style={h1}>Set a new password</Text>
        <Text style={para}>Forgot your password, or never set one? We&apos;ll email you a code to choose a new password.</Text>
        {emailInput('reset')}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Email me a code" icon="arrowRight" loading={busy} disabled={!email.trim()} onPress={sendReset} style={[styles.cta, { minHeight: 54 * k }]} textSize={fs(16)} />
        <View style={[styles.row, { justifyContent: 'center' }]}>
          <Pressable onPress={() => go('password')} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }]}>Back to sign in</Text>
          </Pressable>
        </View>
      </>) : step === 'reset' ? (<>
        <Text style={h1}>Choose your password</Text>
        <Text style={para}>Enter the 6-digit code we sent to <Text style={styles.strong}>{maskEmail(email)}</Text> and your new password.</Text>
        <Text style={[styles.label, { fontSize: fs(13) }]}>Code from the email</Text>
        <Input value={code} onChangeText={(t) => { setCode(t.replace(/\D/g, '').slice(0, 6)); if (error) setError(''); }} maxLength={6}
          keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" placeholder="6-digit code"
          accessibilityLabel="Reset code" style={field} />
        <Text style={[styles.label, { fontSize: fs(13), marginTop: 14 }]}>New password</Text>
        <Input value={newPassword} onChangeText={(v) => { setNewPassword(v); if (error) setError(''); }} secureTextEntry autoCapitalize="none"
          autoCorrect={false} autoComplete="new-password" textContentType="newPassword" returnKeyType="go" onSubmitEditing={resetPassword}
          placeholder="8+ characters, letters and numbers" accessibilityLabel="New password" style={field} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Save password & sign in" loading={busy} disabled={code.length !== 6 || newPassword.length < 8} onPress={resetPassword} style={[styles.cta, { minHeight: 54 * k }]} textSize={fs(16)} />
        <View style={styles.row}>
          <Pressable onPress={() => go('password')} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }]}>Back to sign in</Text>
          </Pressable>
          <Pressable onPress={sendReset} disabled={cooldown > 0 || busy} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }, cooldown > 0 && { color: C.faint }]}>{cooldown > 0 ? `Resend in 0:${String(cooldown).padStart(2, '0')}` : 'Resend code'}</Text>
          </Pressable>
        </View>
      </>) : step === 'email' ? (<>
        <Text style={h1}>Sign in</Text>
        <Text style={para}>Enter your work email and we&apos;ll send you a one-time code.{passwordOn ? '' : ' No password needed.'}</Text>
        {methodTabs}
        {emailInput('code')}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Email me a sign-in code" icon="arrowRight" loading={busy} disabled={!email.trim()} onPress={sendCode} style={[styles.cta, { minHeight: 54 * k }]} textSize={fs(16)} />
      </>) : (<>
        <Text style={[styles.h1, { fontSize: compact ? 24 : tablet ? 32 : 28 }]}>Check your email</Text>
        <Text style={[styles.p, { fontSize: fs(15), lineHeight: fs(22) }]}>We sent a 6-digit code to <Text style={styles.strong}>{maskEmail(email)}</Text>. It expires in 10 minutes.</Text>
        <Pressable onPress={() => codeRef.current?.focus()} style={styles.codeRow} accessibilityLabel="6-digit code">
          {Array.from({ length: 6 }).map((_, i) => {
            const active = code.length === i || (i === 5 && code.length === 6);
            return (
              <View key={i} style={[styles.codeBox, { height: compact ? 50 : 58 * k }, active && styles.codeBoxActive, !!error && styles.codeBoxError]}>
                <Text style={[styles.codeDigit, { fontSize: compact ? 21 : fs(24) }]}>{code[i] || ''}</Text>
              </View>
            );
          })}
        </Pressable>
        <TextInput ref={codeRef} value={code} maxLength={6} keyboardType="number-pad" textContentType="oneTimeCode"
          autoComplete="one-time-code" style={styles.hiddenInput} caretHidden accessibilityLabel="Sign-in code"
          onChangeText={(t) => { const v = t.replace(/\D/g, '').slice(0, 6); setCode(v); if (error) setError(''); if (v.length === 6) verify(v); }} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Verify & sign in" loading={busy} disabled={code.length !== 6} onPress={() => verify()} style={[styles.cta, { minHeight: 54 * k }]} textSize={fs(16)} />
        <View style={styles.row}>
          <Pressable onPress={() => { setStep('email'); setError(''); }} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }]}>Change email</Text>
          </Pressable>
          <Pressable onPress={sendCode} disabled={cooldown > 0 || busy} hitSlop={12} accessibilityRole="button">
            <Text style={[styles.link, { fontSize: fs(15) }, cooldown > 0 && { color: C.faint }]}>{cooldown > 0 ? `Resend in 0:${String(cooldown).padStart(2, '0')}` : 'Resend code'}</Text>
          </Pressable>
        </View>
      </>)}
      <View style={styles.note}>
        <Icon name="shield" size={15} color={C.success} />
        <Text style={[styles.noteText, { fontSize: fs(12), lineHeight: fs(17) }]}>{step === 'password'
          ? 'Your account locks for a while after repeated wrong passwords. We never ask for your password or code by phone or message.'
          : 'Codes are single-use. Can\u2019t see the email? Check Spam. We never ask for your code by phone or message.'}</Text>
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        {wide ? (
          <View style={{ flex: 1, flexDirection: 'row' }}>
            <View style={{ flex: 1.1 }}>{brand}</View>
            <ScrollView style={styles.sideSheet} contentContainerStyle={[styles.sideContent, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
              keyboardShouldPersistTaps="handled">{form}</ScrollView>
          </View>
        ) : card ? (
          <ScrollView keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.cardContent, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
            {brand}
            {form}
          </ScrollView>
        ) : (
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
            {brand}
            <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>{form}</View>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: '#E8ECF4', marginBottom: 18 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  tabOn: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  tabText: { fontWeight: '700', color: C.muted },
  root: { flex: 1, backgroundColor: C.navy },
  brand: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, overflow: 'hidden' },
  brandWide: { flex: 1, alignItems: 'flex-start', paddingHorizontal: 64 },
  headlineWide: { fontSize: 26, lineHeight: 34, maxWidth: 440, textAlign: 'left', marginTop: 24 },
  trustInline: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 22 },
  cardContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32 },
  formCard: { backgroundColor: C.bg, borderRadius: 28, padding: 40,
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 12 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999,
    borderWidth: 1, borderColor: 'rgba(232,210,154,0.35)', backgroundColor: 'rgba(232,210,154,0.10)' },
  pillDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.gold },
  pillText: { color: '#E8D29A', fontSize: 12, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase' },
  headline: { marginTop: 18, color: '#fff', fontSize: 22, fontWeight: '800', textAlign: 'center', lineHeight: 30, maxWidth: 340, letterSpacing: -0.3 },
  trustRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  trustIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: 'rgba(201,154,46,0.15)', alignItems: 'center', justifyContent: 'center' },
  trustText: { color: '#CBD5E1', fontSize: 15, fontWeight: '600' },
  sheet: { flex: 1, backgroundColor: C.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 22, paddingTop: 28 },
  sideSheet: { flex: 1, backgroundColor: C.bg },
  sideContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 56 },
  form: { width: '100%' },
  iconBox: { width: 50, height: 50, borderRadius: 15, backgroundColor: C.navy, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  h1: { fontSize: 28, fontWeight: '800', color: C.text, letterSpacing: -0.5 },
  p: { fontSize: 15, color: C.muted, lineHeight: 22, marginTop: 6, marginBottom: 20 },
  strong: { fontWeight: '700', color: C.text },
  label: { fontSize: 13, fontWeight: '600', color: '#475569', marginBottom: 6 },
  input: { minHeight: 54, borderRadius: R.lg, fontSize: 17 },
  cta: { marginTop: 18, minHeight: 54, borderRadius: R.lg },
  error: { color: C.danger, marginTop: 10, fontSize: 14 },
  codeRow: { flexDirection: 'row', gap: 8 },
  codeBox: { flex: 1, borderRadius: R.md, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  codeBoxActive: { borderColor: C.primary, borderWidth: 2, shadowColor: C.primary, shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  codeBoxError: { borderColor: '#FCA5A5', backgroundColor: C.dangerSoft },
  codeDigit: { fontSize: 24, fontWeight: '700', color: C.text },
  hiddenInput: { position: 'absolute', opacity: 0, height: 1, width: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 18 },
  link: { color: C.primary, fontWeight: '700', fontSize: 15 },
  note: { flexDirection: 'row', gap: 8, marginTop: 26, alignItems: 'flex-start' },
  noteText: { flex: 1, color: C.muted, fontSize: 12, lineHeight: 17 },
});
