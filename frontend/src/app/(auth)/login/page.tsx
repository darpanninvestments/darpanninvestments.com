"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Clock, KeyRound, Lock, Mail, MailCheck, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn, safeNext } from "@/lib/utils";
import { OtpInput } from "@/components/otp-input";
import { PasswordInput, PasswordStrength } from "@/components/password";
import { Button, Checkbox, Field, Input } from "@/components/ui";

const LAST_EMAIL = "crm.lastEmail";
const LAST_METHOD = "crm.loginMethod";
type Method = "password" | "code";
/** email/code = one-time code sign-in; password = email + password; forgot/reset = choose a new password with an emailed code */
type Step = "email" | "code" | "password" | "forgot" | "reset";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function maskEmail(e: string) {
  const [user, domain] = e.split("@");
  if (!domain) return e;
  return `${user.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const config = useQuery({
    queryKey: ["auth-config"], staleTime: Infinity, retry: 1,
    queryFn: () => api.get<{ password_login_enabled: boolean }>("/api/auth/config"),
  });
  const passwordOn = !!config.data?.password_login_enabled;
  const [step, setStep] = useState<Step>("email");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwValid, setPwValid] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const expired = !!params.get("expired");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore last email after hydration (localStorage)
    try { const e = localStorage.getItem(LAST_EMAIL); if (e) setEmail(e); } catch { /* ignore */ }
  }, []);
  // open on the method this person used last (password first when it is available)
  const [picked, setPicked] = useState(false);
  if (passwordOn && !picked) {
    setPicked(true);
    let last: string | null = null;
    try { last = localStorage.getItem(LAST_METHOD); } catch { /* ignore */ }
    if (last !== "code") setStep("password");
  }
  const method: Method = step === "email" || step === "code" ? "code" : "password";
  const go = (to: Step) => { setStep(to); setError(""); setCode(""); setPassword(""); setNewPassword(""); };
  const finish = (mustChange: boolean, used: Method) => {
    try { localStorage.setItem(LAST_EMAIL, email.trim().toLowerCase()); localStorage.setItem(LAST_METHOD, used); } catch { /* ignore */ }
    router.replace(mustChange ? "/profile?tab=security&force=1" : safeNext(params.get("next")));
    router.refresh();
  };
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return setError("Enter a valid work email address");
    setError(""); setLoading(true);
    try {
      await api.post("/api/auth/login-code", { email: clean });
      setEmail(clean); setCode(""); setStep("code"); setCooldown(60);
      toast.success("Code sent. Check your inbox.");
    } catch (err) { setError((err as Error).message); } finally { setLoading(false); }
  };

  const verify = async (value = code) => {
    if (value.length !== 6 || loading) return;
    setError(""); setLoading(true);
    try {
      const r = await api.post<{ must_change_password: boolean }>("/api/auth/login-code/verify", { email, code: value, remember });
      finish(r.must_change_password, "code");
    } catch (err) {
      setError((err as Error).message); setCode(""); setLoading(false);
    }
  };

  const signInWithPassword = async (e?: React.FormEvent, pw = password) => {
    e?.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return setError("Enter a valid work email address");
    if (!pw) return setError("Enter your password");
    setError(""); setLoading(true);
    try {
      const r = await api.post<{ must_change_password: boolean }>("/api/auth/login", { email: clean, password: pw, remember });
      finish(r.must_change_password, "password");
    } catch (err) { setError((err as Error).message); setPassword(""); setLoading(false); }
  };

  const sendReset = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return setError("Enter a valid work email address");
    setError(""); setLoading(true);
    try {
      await api.post("/api/auth/forgot-password", { email: clean });
      setEmail(clean); setCode(""); setNewPassword(""); setStep("reset"); setCooldown(60);
      toast.success("Code sent. Check your inbox.");
    } catch (err) { setError((err as Error).message); } finally { setLoading(false); }
  };

  const resetPassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (code.length !== 6) return setError("Enter the 6-digit code from the email");
    if (!pwValid) return setError("The new password doesn't meet the requirements yet");
    setError(""); setLoading(true);
    try {
      await api.post("/api/auth/reset-password", { email, code, new_password: newPassword });
      toast.success("Password saved. Signing you in…");
      await signInWithPassword(undefined, newPassword);
    } catch (err) { setError((err as Error).message); setLoading(false); }
  };

  return (
    <div className="w-full max-w-[420px]">
      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-[0_20px_60px_-25px_rgba(15,27,61,0.35)] sm:p-9">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0f1b3d] to-[#1e3a8a] text-amber-300 shadow-lg shadow-blue-900/20">
          {step === "email" ? <Mail className="h-5 w-5" /> : step === "code" ? <MailCheck className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
        </span>

        {step === "email" ? (
          <>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Sign in to your CRM</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">Enter your work email and we&apos;ll send you a secure one-time code.{passwordOn ? "" : " No password needed."}</p>
          </>
        ) : step === "password" ? (
          <>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Sign in to your CRM</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">Use your work email and password, or switch to a one-time email code.</p>
          </>
        ) : step === "forgot" ? (
          <>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Set a new password</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">Forgot your password, or never set one? We&apos;ll email you a code to choose a new password.</p>
          </>
        ) : step === "reset" ? (
          <>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Choose your password</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              Enter the 6-digit code we sent to <b className="font-medium text-slate-800">{maskEmail(email)}</b> and your new password. The code expires in 15 minutes.
            </p>
          </>
        ) : (
          <>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900">Check your email</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
              We sent a 6-digit code to <b className="font-medium text-slate-800">{maskEmail(email)}</b>. It expires in 10 minutes.
            </p>
          </>
        )}

        {passwordOn && (step === "email" || step === "password") && (
          <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-sm font-medium" role="tablist" aria-label="Sign-in method">
            {([["password", "Password", KeyRound], ["code", "Email code", Mail]] as const).map(([m, label, Icon]) => (
              <button key={m} type="button" role="tab" aria-selected={method === m} onClick={() => go(m === "code" ? "email" : "password")}
                className={cn("inline-flex h-10 items-center justify-center gap-2 rounded-lg transition", method === m ? "bg-white text-primary shadow-sm" : "text-slate-500 hover:text-slate-800")}>
                <Icon className="h-4 w-4" />{label}
              </button>
            ))}
          </div>
        )}

        <div className="mt-6 space-y-4" aria-live="polite">
          {expired && !error && (step === "email" || step === "password") && (
            <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm text-blue-800"><Clock className="h-4 w-4 shrink-0" />Your session ended. Please sign in again.</div>
          )}
          {error && <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"><Lock className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}

          {step === "password" ? (
            <form onSubmit={signInWithPassword} className="space-y-4">
              <Field label="Work email" htmlFor="login-email">
                <Input id="login-email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus={!email}
                  value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@darpanninvestments.com" className="h-12 rounded-xl px-4" />
              </Field>
              <Field label="Password" htmlFor="login-password">
                <PasswordInput id="login-password" name="password" autoComplete="current-password" required autoFocus={!!email}
                  value={password} onChange={(e) => { setPassword(e.target.value); if (error) setError(""); }} className="h-12 rounded-xl px-4" />
              </Field>
              <div className="flex items-center justify-between gap-3 text-sm">
                <Checkbox label="Keep me signed in" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <button type="button" onClick={() => go("forgot")} className="font-medium text-primary hover:underline">Forgot / set password</button>
              </div>
              <Button type="submit" loading={loading} disabled={!email.trim() || !password} className="h-12 w-full rounded-xl text-base">
                Sign in <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : step === "forgot" ? (
            <form onSubmit={sendReset} className="space-y-4">
              <Field label="Work email" htmlFor="login-email">
                <Input id="login-email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus
                  value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@darpanninvestments.com" className="h-12 rounded-xl px-4" />
              </Field>
              <Button type="submit" loading={loading} disabled={!email.trim()} className="h-12 w-full rounded-xl text-base">
                Email me a code <ArrowRight className="h-4 w-4" />
              </Button>
              <button type="button" onClick={() => go("password")} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
                <ArrowLeft className="h-4 w-4" />Back to sign in
              </button>
            </form>
          ) : step === "reset" ? (
            <form onSubmit={resetPassword} className="space-y-5">
              <OtpInput value={code} onChange={(v) => { setCode(v); if (error) setError(""); }} disabled={loading} invalid={!!error && code.length !== 6} />
              <Field label="New password" htmlFor="new-password">
                <PasswordInput id="new-password" name="new-password" autoComplete="new-password" required
                  value={newPassword} onChange={(e) => { setNewPassword(e.target.value); if (error) setError(""); }} className="h-12 rounded-xl px-4" />
                <PasswordStrength password={newPassword} email={email} onValid={setPwValid} />
              </Field>
              <Button type="submit" loading={loading} disabled={code.length !== 6 || !pwValid} className="h-12 w-full rounded-xl text-base">Save password & sign in</Button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => go("password")} className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800">
                  <ArrowLeft className="h-4 w-4" />Back to sign in
                </button>
                <button type="button" disabled={cooldown > 0 || loading} onClick={() => sendReset()}
                  className={cn("font-medium", cooldown > 0 ? "text-slate-400" : "text-primary hover:underline")}>
                  {cooldown > 0 ? `Resend in 0:${String(cooldown).padStart(2, "0")}` : "Resend code"}
                </button>
              </div>
            </form>
          ) : step === "email" ? (
            <form onSubmit={sendCode} className="space-y-4">
              <Field label="Work email" htmlFor="login-email">
                <Input id="login-email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus
                  value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@darpanninvestments.com" className="h-12 rounded-xl px-4" />
              </Field>
              <Button type="submit" loading={loading} disabled={!email.trim()} className="h-12 w-full rounded-xl text-base">
                Email me a sign-in code <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="space-y-5">
              <OtpInput value={code} onChange={(v) => { setCode(v); if (error) setError(""); }} onComplete={verify} disabled={loading} invalid={!!error} />
              <Checkbox label="Keep me signed in on this device" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <Button type="submit" loading={loading} disabled={code.length !== 6} className="h-12 w-full rounded-xl text-base">Verify & sign in</Button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => go("email")} className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800">
                  <ArrowLeft className="h-4 w-4" />Change email
                </button>
                <button type="button" disabled={cooldown > 0 || loading} onClick={() => sendCode()}
                  className={cn("font-medium", cooldown > 0 ? "text-slate-400" : "text-primary hover:underline")}>
                  {cooldown > 0 ? `Resend in 0:${String(cooldown).padStart(2, "0")}` : "Resend code"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="mt-6 flex items-start gap-2.5 px-2 text-xs leading-relaxed text-slate-500">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <p>{method === "password"
          ? "Your account locks for a while after repeated wrong passwords. We never ask for your password or code by phone or message."
          : "Codes are single-use and only work in the browser that requested them. Can't see the email? Check Spam or Promotions. We never ask for your code by phone or message."}</p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
