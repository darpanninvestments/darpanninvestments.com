"use client";

import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Monitor, Save, Send, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, type Row } from "@/lib/api";
import { useAuth, type Me } from "@/lib/auth";
import { disablePush, enablePush, getPushConfig, needsHomeScreenInstall, pushSupported, storedPushToken } from "@/lib/push";
import { fromNow } from "@/lib/utils";
import { Badge, Button, Card, Empty, IconButton, Loading } from "./ui";

export const PUSH_TYPES: { value: string; label: string }[] = [
  { value: "new_lead", label: "New leads" },
  { value: "assignment", label: "Leads & tasks assigned to me" },
  { value: "followup_reminder", label: "Follow-up reminders" },
  { value: "visit_reminder", label: "Site visit reminders" },
  { value: "meeting_reminder", label: "Meeting reminders" },
  { value: "escalation", label: "Overdue escalations" },
  { value: "status", label: "Lead status changes" },
  { value: "conversion", label: "Bookings / conversions" },
  { value: "form_submission", label: "Form submissions" },
  { value: "import", label: "Import results" },
];

const noop = () => () => {};
function useClientValue<T>(get: () => T, server: T): T {
  return useSyncExternalStore(noop, get, () => server);
}

export function PushSettings({ me }: { me: Me }) {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0); // re-read browser state after enable/disable
  const supported = useClientValue(pushSupported, false);
  const iosNeedsInstall = useClientValue(needsHomeScreenInstall, false);
  const permission = useClientValue(() => (pushSupported() ? Notification.permission : "unsupported"), "default");
  const thisDevice = useClientValue(() => `${version}:${storedPushToken() ?? ""}`, "0:").split(":").slice(1).join(":");
  const cfg = useQuery({ queryKey: ["push-config"], queryFn: getPushConfig, staleTime: 10 * 60_000 });
  const devices = useQuery({ queryKey: ["push-devices"], queryFn: () => api.get<Row[]>("/api/push/devices") });
  const prefs: Row = me.user.preferences || {};
  const [types, setTypes] = useState<string[]>(() => prefs.push_notifications ?? PUSH_TYPES.map((t) => t.value));
  const enabledHere = permission === "granted" && !!thisDevice;

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); } catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); setVersion((v) => v + 1); qc.invalidateQueries({ queryKey: ["push-devices"] }); }
  };
  const test = useMutation({
    mutationFn: () => api.post<{ sent: number; failed: number }>("/api/push/test"),
    onSuccess: (r) => toast.success(`Test sent to ${r.sent} device${r.sent === 1 ? "" : "s"}${r.failed ? ` (${r.failed} failed)` : ""}`),
  });
  const saveTypes = useMutation({
    mutationFn: () => api.patch("/api/auth/me", { preferences: { push_notifications: types } }),
    onSuccess: () => { toast.success("Push preferences saved"); refresh(); },
  });
  const removeDevice = async (d: Row) => {
    await fetch("/api/push/devices/" + d.id, { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    qc.invalidateQueries({ queryKey: ["push-devices"] });
  };

  return (
    <Card title={<span className="flex items-center gap-2"><BellRing className="h-4 w-4 text-primary" />Push notifications</span>}
      actions={enabledHere ? <Badge tone="green">On for this device</Badge> : <Badge>Off on this device</Badge>}>
      {cfg.isLoading ? <Loading /> : !cfg.data?.enabled ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Push notifications are not configured on the server yet. An administrator needs to add the Firebase settings.</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-slate-600">
              {iosNeedsInstall ? (
                <>On iPhone/iPad, open the browser&apos;s <b>Share</b> menu, choose <b>Add to Home Screen</b>, then open the CRM from the Home Screen icon and turn on push there.</>
              ) : !supported ? "This browser doesn't support push notifications. Try Chrome, Edge, Firefox or Safari." :
                permission === "denied" ? "Notifications are blocked for this site. Allow them in the browser's site settings (the lock icon next to the address), then turn push on." :
                enabledHere ? "You'll get alerts on this device even when the CRM is closed." :
                "Get instant alerts for new leads, follow-ups and visits on this device – even when the CRM is closed."}
            </div>
            <div className="flex shrink-0 gap-2">
              {enabledHere ? (<>
                <Button size="sm" variant="outline" icon={<Send className="h-4 w-4" />} loading={test.isPending} onClick={() => test.mutate()}>Send test</Button>
                <Button size="sm" variant="ghost" loading={busy} onClick={() => run(disablePush, "Push turned off on this device")}>Turn off</Button>
              </>) : (
                <Button size="sm" icon={<BellRing className="h-4 w-4" />} loading={busy} disabled={!supported || permission === "denied"}
                  onClick={() => run(enablePush, "Push notifications turned on")}>Turn on push</Button>
              )}
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-800">Notify me about</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {PUSH_TYPES.map((t) => (
                <label key={t.value} className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={types.includes(t.value)}
                    onChange={(e) => setTypes((x) => (e.target.checked ? [...x, t.value] : x.filter((y) => y !== t.value)))} />
                  {t.label}
                </label>
              ))}
            </div>
            <Button className="mt-3" size="sm" icon={<Save className="h-4 w-4" />} loading={saveTypes.isPending} onClick={() => saveTypes.mutate()}>Save push preferences</Button>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-slate-800">Devices receiving push</p>
            {devices.isLoading ? <Loading /> : !devices.data?.length ? <Empty title="No devices yet" text="Turn on push on each phone or computer you use." /> : (
              <ul className="divide-y divide-slate-100 rounded-xl border border-border">
                {devices.data.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    {/(iOS|Android)/.test(d.platform || "") ? <Smartphone className="h-4 w-4 text-slate-400" /> : <Monitor className="h-4 w-4 text-slate-400" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-800">{d.platform || "Browser"}{thisDevice.endsWith(d.token_tail) && <Badge tone="blue" className="ml-2">This device</Badge>}</span>
                      <span className="text-xs text-muted">Added {fromNow(d.created_at)}</span>
                    </span>
                    <IconButton title="Remove device" tone="red" onClick={() => removeDevice(d)}><Trash2 className="h-4 w-4" /></IconButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
