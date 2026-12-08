"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlarmClock, ArrowDownRight, ArrowUpRight, BarChart3, CalendarCheck, CalendarClock, ChevronRight, Eye, EyeOff, FileWarning,
  Flame, GripVertical, LayoutGrid, ListFilter, Mail, MapPin, MessageCircle, Phone, RotateCcw, Save, StickyNote, Trophy,
  UserPlus, Users, X,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { toast } from "sonner";
import { api, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, daysAgoISO, fmtDate, fromNow, startOfTodayISO } from "@/lib/utils";
import { useUrlState } from "@/lib/url-state";
import { opts } from "@/components/data";
import { FollowUpCenter } from "@/components/followup-center";
import { Avatar, Badge, Button, Empty, Input, Loading, Modal, Select, StatusPill } from "@/components/ui";

// Validated categorical slots (dataviz reference palette, light mode)
const SERIES = ["#2a78d6", "#eb6834", "#1baf7a"];
const GRID = "#e2e8f0";
const AXIS = { fontSize: 11, fill: "#64748b" };

type CardCfg = { id: string; visible: boolean; size: string; title?: string };
type Catalog = { id: string; title: string; size: string }[];

const KPI_META: Record<string, { icon: React.ReactNode; tone: string; href: string }> = {
  new_leads_today: { icon: <UserPlus className="h-5 w-5" />, tone: "blue", href: "/leads" },
  unassigned: { icon: <Users className="h-5 w-5" />, tone: "amber", href: "/leads?assigned_to_id=none" },
  followups_today: { icon: <CalendarClock className="h-5 w-5" />, tone: "violet", href: "/followups?bucket=today" },
  followups_overdue: { icon: <AlarmClock className="h-5 w-5" />, tone: "red", href: "/followups?bucket=overdue" },
  hot_leads: { icon: <Flame className="h-5 w-5" />, tone: "pink", href: "/leads?priority=Hot" },
  visits_today: { icon: <MapPin className="h-5 w-5" />, tone: "teal", href: "/visits" },
  meetings_today: { icon: <CalendarCheck className="h-5 w-5" />, tone: "slate", href: "/meetings" },
  whatsapp_leads: { icon: <MessageCircle className="h-5 w-5" />, tone: "green", href: "/leads" },
  conversions: { icon: <Trophy className="h-5 w-5" />, tone: "green", href: "/clients" },
  pending_documents: { icon: <FileWarning className="h-5 w-5" />, tone: "amber", href: "/documents?status=Pending" },
};

const RANGES = [
  { value: "7", label: "Week", long: "last 7 days" }, { value: "30", label: "Month", long: "last 30 days" },
  { value: "90", label: "Quarter", long: "last 90 days" }, { value: "365", label: "Year", long: "last 12 months" },
];
const FILTER_KEYS = ["company_id", "assigned_to_id", "project_id", "source_id"] as const;

const TONES: Record<string, string> = {
  blue: "bg-blue-50 text-blue-700", green: "bg-emerald-50 text-emerald-700", red: "bg-red-50 text-red-600",
  amber: "bg-amber-50 text-amber-700", violet: "bg-violet-50 text-violet-700", slate: "bg-slate-100 text-slate-700",
  pink: "bg-pink-50 text-pink-700", teal: "bg-teal-50 text-teal-700",
};

/** % change vs the previous period; null when there is nothing to compare with. */
function pct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

function Trend({ value, invert, light }: { value: number | null; invert?: boolean; light?: boolean }) {
  if (value == null) return null;
  if (value === 0) return <span className={cn("rounded-full px-1.5 py-0.5 text-[11px] font-semibold", light ? "bg-white/15 text-white" : "bg-slate-100 text-slate-500")}>0%</span>;
  const up = value > 0;
  const good = invert ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
      light ? "bg-white/15 text-white" : good ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600")}>
      <Icon className="h-3 w-3" />{up ? "+" : ""}{value}%
    </span>
  );
}

/** Small clickable KPI tile: icon, number, label - maximum detail in minimum space. */
function Kpi({ label, value, icon, tone, sub, onClick }:
  { label: string; value: ReactNode; icon: ReactNode; tone: string; sub?: ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className="group flex h-full w-full items-center gap-2.5 rounded-2xl border border-border bg-white p-2.5 text-left shadow-sm transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-md enabled:active:scale-[0.98] sm:p-3">
      <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl [&>svg]:h-4 [&>svg]:w-4", TONES[tone] || TONES.slate)}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5"><span className="text-xl font-bold leading-tight tracking-tight text-slate-900">{value}</span>{sub}</span>
        <span className="block truncate text-[11px] font-medium leading-tight text-muted sm:text-xs" title={label}>{label}</span>
      </span>
      {onClick && <ChevronRight className="hidden h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500 sm:block" />}
    </button>
  );
}

/** Insight card: the primary summary is on the front, the full chart / table is on the back. */
function InsightCard({ title, headline, front, back, editing, editTools, flush, onOpen }:
  { title: ReactNode; headline?: ReactNode; front: ReactNode; back?: ReactNode; editing?: boolean; editTools?: ReactNode; flush?: boolean; onOpen?: () => void }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <section className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-sm">
      <header className="flex items-center gap-2 px-3.5 pb-2 pt-3 sm:px-4">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-slate-800">{title}</h3>
          {headline && <div className="mt-0.5 text-xs text-muted">{headline}</div>}
        </div>
        {editing ? editTools : (<>
          {back && (
            <button type="button" onClick={() => setFlipped((f) => !f)} aria-pressed={flipped}
              className={cn("flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition",
                flipped ? "border-primary bg-primary text-white" : "border-border text-slate-600 hover:bg-slate-50")}>
              <BarChart3 className="h-3.5 w-3.5" />{flipped ? "Summary" : "Details"}
            </button>
          )}
          {onOpen && <button type="button" onClick={onOpen} title="Open" className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"><ChevronRight className="h-4 w-4" /></button>}
        </>)}
      </header>
      <div key={flipped ? "back" : "front"} className={cn("animate-fade-in flex-1", flush ? "" : "px-3.5 pb-3.5 sm:px-4 sm:pb-4")}>
        {flipped && back ? back : front}
      </div>
    </section>
  );
}

/** Compact ranked rows with a thin magnitude bar; each row is a link. */
function Bars({ rows, color = SERIES[0] }: { rows: { key: string | number; name: string; value: number; href?: string; color?: string; extra?: ReactNode }[]; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const inner = (<>
          <span className="mb-1 flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 text-slate-600 group-hover:text-slate-900">
              {r.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />}<span className="truncate">{r.name}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 font-semibold text-slate-900">{r.extra}{r.value}</span>
          </span>
          <span className="block h-1.5 rounded-full bg-slate-100">
            <span className="block h-1.5 rounded-full" style={{ width: `${Math.max(2, (100 * r.value) / max)}%`, background: r.color || color }} />
          </span>
        </>);
        return <li key={r.key}>{r.href ? <Link href={r.href} className="group block">{inner}</Link> : <div>{inner}</div>}</li>;
      })}
    </ul>
  );
}

const ACTIVITY_TYPES = [
  { key: "call", label: "Calls", icon: <Phone className="h-3.5 w-3.5" />, tone: "blue" },
  { key: "whatsapp", label: "WhatsApp", icon: <MessageCircle className="h-3.5 w-3.5" />, tone: "green" },
  { key: "email", label: "Emails", icon: <Mail className="h-3.5 w-3.5" />, tone: "violet" },
  { key: "followup", label: "Follow-ups", icon: <CalendarClock className="h-3.5 w-3.5" />, tone: "amber" },
  { key: "visit", label: "Visits", icon: <MapPin className="h-3.5 w-3.5" />, tone: "teal" },
  { key: "note", label: "Notes", icon: <StickyNote className="h-3.5 w-3.5" />, tone: "slate" },
];


function ChartTip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-800">{label}</p>
      {payload.map((p) => <p key={p.name} className="flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />{p.name}: <b className="text-slate-900">{p.value}</b></p>)}
    </div>
  );
}

function SortableCard({ id, editing, children, className }: { id: string; editing: boolean; children: React.ReactNode; className: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !editing });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn(className, "relative", isDragging && "z-10 opacity-80")}>
      {editing && (
        <button type="button" {...attributes} {...listeners} title="Drag to reorder"
          className="absolute -left-1 -top-1 z-10 flex h-6 w-6 cursor-grab items-center justify-center rounded-full bg-primary text-white shadow">
          <GripVertical className="h-3.5 w-3.5" />
        </button>
      )}
      {children}
    </div>
  );
}

export default function DashboardPage() {
  const { me, meta, can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  // Range and filters live in the URL: they stay through back / forward until the user clears them.
  const url = useUrlState();
  const range = RANGES.some((r) => r.value === url.get("range")) ? url.get("range") : "30";
  const setRange = (v: string) => url.set({ range: v === "30" ? null : v });
  const { pick } = url;
  const filters = useMemo(() => pick(FILTER_KEYS), [pick]);
  const setFilter = (k: string, v: string) => url.set({ [k]: v || null });
  const clearFilters = () => url.set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CardCfg[] | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const layout = useQuery({ queryKey: ["dashboard", "layout"], queryFn: () => api.get<{ cards: CardCfg[]; catalog: Catalog }>("/api/dashboard/layout") });
  const cards = draft ?? layout.data?.cards ?? [];
  const setCards = (c: CardCfg[]) => setDraft(c);
  const params = { from: daysAgoISO(Number(range)), day_start: startOfTodayISO(), ...filters };
  const summary = useQuery({ queryKey: ["dashboard", "summary", params], queryFn: () => api.get("/api/dashboard/summary", params), refetchInterval: 120_000 });

  const catalog = layout.data?.catalog || [];
  const titleOf = (c: CardCfg) => c.title || catalog.find((x) => x.id === c.id)?.title || c.id;
  const visible = cards.filter((c) => c.visible);
  const hidden = catalog.filter((c) => !cards.find((x) => x.id === c.id && x.visible));

  const save = useMutation({
    mutationFn: (forRole?: string) => api.put("/api/dashboard/layout", { cards, for_role: forRole }),
    onSuccess: (_r, forRole) => { toast.success(forRole ? `Saved as default for ${forRole}` : "Dashboard saved"); setEditing(false); setDraft(null); qc.invalidateQueries({ queryKey: ["dashboard", "layout"] }); },
  });
  const reset = async () => { await api.del("/api/dashboard/layout"); qc.invalidateQueries({ queryKey: ["dashboard", "layout"] }); setEditing(false); setDraft(null); toast.success("Dashboard reset to default"); };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = cards.map((c) => c.id);
    setCards(arrayMove(cards, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id))));
  };
  const update = (id: string, patch: Partial<CardCfg>) => setCards(cards.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const addCard = (c: { id: string; size: string }) => setCards([...cards.filter((x) => x.id !== c.id), { id: c.id, visible: true, size: c.size }]);

  const s = summary.data;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const rangeLabel = RANGES.find((r) => r.value === range)!.long;

  // Links into the leads list keep the dashboard's period and filters.
  const leadsHref = (extra: Record<string, string | number | null | undefined> = {}) => {
    const sp = new URLSearchParams();
    const created = range === "7" ? { created: "7d" } : range === "30" ? { created: "30d" } : { created_from: daysAgoISO(Number(range)) };
    Object.entries({ ...filters, ...created, ...extra }).forEach(([k, v]) => { if (v != null && v !== "") sp.set(k, String(v)); });
    return `/leads?${sp}`;
  };

  const renderCard = (c: CardCfg) => {
    if (!s) return <div className="h-full min-h-24 rounded-2xl border border-border bg-white"><Loading /></div>;
    if (KPI_META[c.id]) {
      const k = KPI_META[c.id];
      const sub = c.id === "new_leads_today" ? <Trend value={pct(s.new_leads_today, s.previous?.new_leads_today || 0)} />
        : c.id === "followups_overdue" && s.followups_overdue > 0 ? <span className="rounded-full bg-red-50 px-1.5 text-[10px] font-semibold text-red-600">Act now</span> : null;
      return <Kpi label={titleOf(c)} value={(s[c.id] ?? 0).toLocaleString()} icon={k.icon} tone={k.tone} sub={sub} onClick={editing ? undefined : () => router.push(k.href)} />;
    }
    const editTools = (
      <div className="flex items-center gap-1">
        <Select className="h-7 w-auto py-0 text-xs" value={c.size === "wide" ? "wide" : "half"} onChange={(e) => update(c.id, { size: e.target.value === "wide" ? "wide" : "chart" })}
          options={[{ value: "half", label: "Normal" }, { value: "wide", label: "Full width" }]} />
        <button type="button" title="Hide card" onClick={() => update(c.id, { visible: false })} className="text-slate-400 hover:text-danger"><EyeOff className="h-4 w-4" /></button>
      </div>
    );
    const title = editing ? <Input className="h-7 w-44 text-xs" value={titleOf(c)} onChange={(e) => update(c.id, { title: e.target.value })} /> : titleOf(c);
    const card = (p: { headline?: ReactNode; front: ReactNode; back?: ReactNode; flush?: boolean; open?: string }) => (
      <InsightCard title={title} editing={editing} editTools={editTools} headline={p.headline} front={p.front} back={p.back} flush={p.flush}
        onOpen={p.open ? () => router.push(p.open!) : undefined} />
    );
    switch (c.id) {
      case "followup_center":
        return card({ front: <FollowUpCenter compact />, flush: true, open: "/followups" });
      case "source_performance": {
        const rows = s.source_performance as Row[];
        if (!rows.length) return card({ front: <Empty title="No leads in this period" /> });
        return card({
          headline: `${rows.length} sources · best: ${rows[0].name}`,
          front: <Bars rows={rows.slice(0, 5).map((r) => ({ key: r.id ?? "none", name: r.name, value: r.leads, href: r.id ? leadsHref({ source_id: r.id }) : undefined,
            extra: r.converted ? <span className="text-[11px] font-medium text-emerald-700">{r.converted} won ·</span> : null }))} />,
          back: (
            <ResponsiveContainer width="100%" height={Math.max(160, rows.length * 30)}>
              <BarChart data={rows} layout="vertical" margin={{ left: 0, right: 12 }} barGap={2}>
                <CartesianGrid horizontal={false} stroke={GRID} />
                <XAxis type="number" tick={AXIS} allowDecimals={false} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" tick={AXIS} width={110} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTip />} cursor={{ fill: "#f1f5f9" }} />
                <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="leads" name="Leads" fill={SERIES[0]} radius={[0, 4, 4, 0]} barSize={8} />
                <Bar dataKey="converted" name="Converted" fill={SERIES[2]} radius={[0, 4, 4, 0]} barSize={8} />
              </BarChart>
            </ResponsiveContainer>
          ),
        });
      }
      case "project_demand": {
        const rows = s.project_demand as Row[];
        if (!rows.length) return card({ front: <Empty title="No leads in this period" /> });
        return card({
          headline: `Top: ${rows[0].name}`, open: "/projects",
          front: <Bars rows={rows.slice(0, 5).map((r) => ({ key: r.id ?? "none", name: r.name, value: r.leads, href: r.id ? leadsHref({ project_id: r.id }) : undefined }))} />,
          back: <Bars rows={rows.map((r) => ({ key: r.id ?? "none", name: r.name, value: r.leads, href: r.id ? leadsHref({ project_id: r.id }) : undefined }))} />,
        });
      }
      case "conversion_funnel": {
        const rows = (s.conversion_funnel as Row[]);
        const total = rows.reduce((a, r) => a + r.count, 0);
        const nonzero = rows.filter((r) => r.count > 0);
        return card({
          headline: `${total.toLocaleString()} leads by status`,
          front: (
            <div>
              <div className="mb-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
                {nonzero.map((r) => <Link key={r.id} href={leadsHref({ status_id: r.id })} title={`${r.name}: ${r.count}`} style={{ width: `${(100 * r.count) / Math.max(total, 1)}%`, background: r.color }} />)}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                {[...rows].sort((a, b) => b.count - a.count).slice(0, 6).map((r) => (
                  <Link key={r.id} href={leadsHref({ status_id: r.id })} className="flex items-center justify-between gap-1 rounded-md px-1 py-0.5 text-xs hover:bg-slate-50">
                    <span className="flex min-w-0 items-center gap-1.5 text-slate-600"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} /><span className="truncate">{r.name}</span></span>
                    <span className="font-semibold text-slate-900">{r.count}</span>
                  </Link>
                ))}
              </div>
            </div>
          ),
          back: <Bars rows={rows.map((r) => ({ key: r.id, name: r.name, value: r.count, color: r.color, href: leadsHref({ status_id: r.id }) }))} />,
        });
      }
      case "lost_leads": {
        const rows = s.lost_leads as Row[];
        if (!rows.length) return card({ front: <Empty title="No lost leads" /> });
        const total = rows.reduce((a, r) => a + r.count, 0);
        return card({
          headline: `${total} lost · top reason: ${rows[0].name}`,
          front: <Bars color="#ef4444" rows={rows.slice(0, 4).map((r) => ({ key: r.name, name: r.name, value: r.count }))} />,
          back: <Bars color="#ef4444" rows={rows.map((r) => ({ key: r.name, name: r.name, value: r.count }))} />,
        });
      }
      case "lead_trend": {
        const data: Row[] = (s.lead_trend as Row[]).map((d) => ({ ...d, label: fmtDate(d.date, "dd MMM") }));
        if (!data.length) return card({ front: <Empty title="No leads in this period" /> });
        const peak = data.reduce((a, d) => (d.leads > a.leads ? d : a), data[0]);
        return card({
          headline: <>Peak {peak.leads} on {peak.label} · avg {Math.round(s.total_leads / Math.max(1, data.length))}/day</>,
          front: data.length < 2 ? (
            <p className="py-6 text-center text-sm text-slate-600"><b className="block text-3xl text-slate-900">{peak.leads}</b>new leads on {peak.label}</p>
          ) : (
            <ResponsiveContainer width="100%" height={120}>
              <AreaChart data={data} margin={{ left: 0, right: 0, top: 6, bottom: 0 }}>
                <defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.25} /><stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} /></linearGradient></defs>
                <Tooltip content={<ChartTip />} cursor={{ stroke: "#94a3b8", strokeDasharray: 3 }} />
                <XAxis dataKey="label" hide />
                <Area type="monotone" dataKey="leads" name="New leads" stroke={SERIES[0]} strokeWidth={2} fill="url(#trendFill)" dot={false} activeDot={{ r: 4 }} />
              </AreaChart>
            </ResponsiveContainer>
          ),
          back: (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={data} margin={{ left: -16, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={20} />
                <YAxis tick={AXIS} allowDecimals={false} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTip />} cursor={{ stroke: "#94a3b8", strokeDasharray: 3 }} />
                <Line type="monotone" dataKey="leads" name="New leads" stroke={SERIES[0]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          ),
        });
      }
      case "agent_performance": {
        const rows = s.agent_performance as Row[];
        if (!rows.length) return card({ front: <Empty title="No agent activity yet" /> });
        return card({
          headline: `${rows.length} agents · ranked by conversions`, open: can("reports") ? "/reports" : undefined,
          front: (
            <ul className="divide-y divide-slate-100">
              {rows.slice(0, 4).map((a, i) => (
                <li key={a.user_id}>
                  <Link href={leadsHref({ assigned_to_id: a.user_id })} className="flex items-center gap-2.5 py-1.5 hover:bg-slate-50">
                    <span className="w-4 text-center text-[11px] font-semibold text-slate-400">{i + 1}</span>
                    <Avatar name={a.name} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-slate-800">{a.name}</span>
                      <span className="block text-[11px] text-muted">{a.assigned} leads · {a.contacted} contacted{a.followups_overdue ? <span className="text-danger"> · {a.followups_overdue} overdue</span> : null}</span>
                    </span>
                    <span className="text-right"><span className="block text-sm font-bold text-emerald-700">{a.converted}</span><span className="block text-[10px] text-muted">{a.conversion_rate}%</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          ),
          back: (
            <div className="-mx-3.5 overflow-x-auto sm:-mx-4">
              <table className="w-full min-w-[520px] text-xs">
                <thead><tr className="border-b border-border text-left text-slate-500">{["Agent", "Assigned", "Contacted", "Follow-ups", "Overdue", "Visits", "Meetings", "Converted", "Conv. %"].map((h) => <th key={h} className="px-3 py-1.5 font-medium">{h}</th>)}</tr></thead>
                <tbody>{rows.map((a) => (
                  <tr key={a.user_id} className="border-b border-slate-50">
                    <td className="px-3 py-1.5 font-medium text-slate-800">{a.name}</td><td className="px-3">{a.assigned}</td><td className="px-3">{a.contacted}</td>
                    <td className="px-3">{a.followups_done}</td><td className={cn("px-3", a.followups_overdue && "font-semibold text-danger")}>{a.followups_overdue}</td>
                    <td className="px-3">{a.visits}</td><td className="px-3">{a.meetings}</td><td className="px-3 font-semibold text-emerald-700">{a.converted}</td><td className="px-3">{a.conversion_rate}%</td>
                  </tr>))}</tbody>
              </table>
            </div>
          ),
        });
      }
      case "import_activity": {
        const rows = s.import_activity as Row[];
        const list = (n: number) => (
          <ul className="space-y-2 text-sm">{rows.slice(0, n).map((i) => (
            <li key={i.id}><Link href="/imports" className="flex items-center justify-between gap-2 rounded-md hover:bg-slate-50">
              <span className="min-w-0"><span className="block truncate text-xs font-medium">{i.file_name}</span>
                <span className="text-[11px] text-muted">{i.success_count} ok · {i.failed_count} failed · {fromNow(i.created_at)}</span></span><StatusPill value={i.status} /></Link></li>))}</ul>
        );
        return card({ open: "/imports", front: rows.length ? list(3) : <Empty title="No imports yet" />, back: rows.length > 3 ? list(rows.length) : undefined });
      }
      case "notification_center": {
        const rows = s.notification_center as Row[];
        const unread = rows.filter((n) => !n.is_read).length;
        const list = (n: number) => (
          <ul className="space-y-1 text-sm">{rows.slice(0, n).map((n) => (
            <li key={n.id}><Link href={n.link || "/notifications"} className="flex items-start gap-2 rounded-md p-1 hover:bg-slate-50">
              <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", n.is_read ? "bg-slate-200" : "bg-primary")} />
              <span className="min-w-0"><span className={cn("block truncate text-xs", !n.is_read && "font-semibold")}>{n.title}</span><span className="text-[11px] text-muted">{fromNow(n.created_at)}</span></span></Link></li>))}</ul>
        );
        return card({ headline: unread ? `${unread} unread` : "All caught up", open: "/notifications",
          front: rows.length ? list(3) : <Empty title="No notifications" />, back: rows.length > 3 ? list(rows.length) : undefined });
      }
      case "recent_leads": {
        const rows = s.recent_leads as Row[];
        const list = (n: number) => (
          <ul className="divide-y divide-slate-50">{rows.slice(0, n).map((l) => (
            <li key={l.id}><Link href={`/leads/${l.id}`} className="flex items-center gap-2 py-1.5 hover:bg-slate-50">
              <Avatar name={l.name} size={26} />
              <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-slate-800">{l.name}</span><span className="text-[11px] text-muted">{l.code} · {fromNow(l.created_at)}</span></span>
              <Badge color={l.color}>{l.status || "—"}</Badge></Link></li>))}</ul>
        );
        return card({ open: leadsHref(), front: rows.length ? list(4) : <Empty title="No leads yet" />, back: rows.length > 4 ? list(rows.length) : undefined });
      }
      default:
        return card({ front: <Empty title="Unknown card" /> });
    }
  };

  const kpis = visible.filter((c) => KPI_META[c.id]);
  const others = visible.filter((c) => !KPI_META[c.id]);
  const roleOptions = useMemo(() => ["agent", "team_lead", "manager", "company_admin"], []);
  const activeFilters = Object.keys(filters).length;
  const filterLabel = (k: string, v: string) => {
    const list = k === "company_id" ? opts.companies(meta) : k === "assigned_to_id" ? opts.users(meta) : k === "project_id" ? opts.projects(meta) : opts.sources(meta);
    return list.find((o) => String(o.value) === v)?.label || v;
  };
  const filterControls = (cls: string) => (<>
    {me?.is_global && <Select className={cls} value={filters.company_id || ""} onChange={(e) => setFilter("company_id", e.target.value)} placeholder="All companies" options={opts.companies(meta)} />}
    {me?.role.level !== 20 && <Select className={cls} value={filters.assigned_to_id || ""} onChange={(e) => setFilter("assigned_to_id", e.target.value)} placeholder="All agents" options={opts.users(meta)} />}
    <Select className={cls} value={filters.project_id || ""} onChange={(e) => setFilter("project_id", e.target.value)} placeholder="All projects" options={opts.projects(meta)} />
    <Select className={cls} value={filters.source_id || ""} onChange={(e) => setFilter("source_id", e.target.value)} placeholder="All sources" options={opts.sources(meta)} />
  </>);

  const prev = s?.previous || {};
  const acts: Record<string, number> = s?.activities?.current || {};
  const prevActs: Record<string, number> = s?.activities?.previous || {};
  const actTotal = ACTIVITY_TYPES.reduce((a, t) => a + (acts[t.key] || 0), 0);
  const convRate = s && s.total_leads ? Math.round((1000 * s.conversions) / s.total_leads) / 10 : 0;
  const spark = (s?.lead_trend as Row[] | undefined) || [];

  return (
    <div className="mx-auto max-w-[1600px]">
      {/* Greeting */}
      <div className="mb-3 flex items-center gap-3">
        <span className="hidden sm:block"><Avatar name={me?.user.name} size={40} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">{greeting} · {fmtDate(new Date().toISOString(), "EEE, dd MMM")}</p>
          <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">Hi, {me?.user.name?.split(" ")[0] || ""} 👋</h1>
        </div>
        {editing ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={reset}>Reset</Button>
            {can("settings", "configure") && (
              <Select className="h-8 w-auto text-xs" value="" placeholder="Save as role default…" options={roleOptions.map((r) => ({ value: r, label: r.replace("_", " ") }))}
                onChange={(e) => e.target.value && save.mutate(e.target.value)} />
            )}
            <Button size="sm" variant="outline" onClick={() => { setEditing(false); setDraft(null); }}>Cancel</Button>
            <Button size="sm" icon={<Save className="h-4 w-4" />} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {can("dashboard", "configure") && <span className="hidden sm:block"><Button size="sm" variant="outline" icon={<LayoutGrid className="h-4 w-4" />} onClick={() => setEditing(true)}>Customize</Button></span>}
          </div>
        )}
      </div>

      {/* Period segments + filters */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Period" className="flex rounded-full bg-slate-100 p-1">
          {RANGES.map((r) => (
            <button key={r.value} type="button" role="tab" aria-selected={range === r.value} onClick={() => setRange(r.value)}
              className={cn("rounded-full px-3 py-1 text-xs font-semibold transition sm:px-4", range === r.value ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>
              {r.label}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setFiltersOpen(true)}
          className={cn("relative ml-auto flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold md:hidden", activeFilters ? "border-primary bg-primary-soft text-primary" : "border-border bg-white text-slate-700")}>
          <ListFilter className="h-4 w-4" />Filters{activeFilters ? ` · ${activeFilters}` : ""}
        </button>
        <div className="hidden flex-wrap items-center gap-2 md:flex">{filterControls("h-9 w-auto rounded-full text-xs")}</div>
        {activeFilters > 0 && <span className="hidden md:block"><Button size="sm" variant="ghost" icon={<X className="h-4 w-4" />} onClick={clearFilters}>Clear</Button></span>}
      </div>
      {activeFilters > 0 && (
        <div className="-mt-1 mb-3 flex flex-wrap gap-1.5 md:hidden">
          {Object.entries(filters).map(([k, v]) => (
            <button key={k} type="button" onClick={() => setFilter(k, "")} className="flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary">
              {filterLabel(k, v)}<X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
      <Modal open={filtersOpen} onClose={() => setFiltersOpen(false)} title="Dashboard filters" size="sm"
        footer={<><Button variant="ghost" onClick={clearFilters} disabled={!activeFilters}>Clear all</Button><Button onClick={() => setFiltersOpen(false)}>Done</Button></>}>
        <div className="grid gap-3">{filterControls("w-full")}</div>
      </Modal>

      {editing && hidden.length > 0 && (
        <div className="mb-3 rounded-2xl border border-dashed border-primary/40 bg-primary-soft/50 p-3">
          <p className="mb-2 text-xs font-medium text-primary">Add cards to your dashboard</p>
          <div className="flex flex-wrap gap-1.5">{hidden.map((c) => <Button key={c.id} size="xs" variant="outline" icon={<Eye className="h-3.5 w-3.5" />} onClick={() => addCard(c)}>{c.title}</Button>)}</div>
        </div>
      )}

      {/* Headline: period overview + activity mix */}
      <div className="mb-3 grid grid-cols-1 gap-2.5 sm:gap-3 lg:grid-cols-5">
        <Link href={leadsHref()} className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-[#172554] to-primary p-4 text-white shadow-md lg:col-span-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-blue-100/80">Leads · {rangeLabel}</p>
              <p className="mt-1 flex items-center gap-2 text-3xl font-bold tracking-tight sm:text-4xl">{s ? s.total_leads.toLocaleString() : "—"}
                {s && <Trend light value={pct(s.total_leads, prev.total_leads || 0)} />}</p>
            </div>
            <ChevronRight className="h-5 w-5 text-white/50 transition group-hover:translate-x-0.5 group-hover:text-white" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl bg-white/10 px-2.5 py-2"><p className="text-blue-100/80">Converted</p><p className="text-base font-bold">{s?.conversions ?? "—"}</p></div>
            <div className="rounded-xl bg-white/10 px-2.5 py-2"><p className="text-blue-100/80">Conv. rate</p><p className="text-base font-bold">{s ? `${convRate}%` : "—"}</p></div>
            <div className="rounded-xl bg-white/10 px-2.5 py-2"><p className="text-blue-100/80">Open pipeline</p><p className="text-base font-bold">{s?.open_leads?.toLocaleString() ?? "—"}</p></div>
          </div>
          {spark.length > 1 && (
            <div className="pointer-events-none mt-2 h-12 opacity-90">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={spark} margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
                  <defs><linearGradient id="heroFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fff" stopOpacity={0.35} /><stop offset="100%" stopColor="#fff" stopOpacity={0} /></linearGradient></defs>
                  <Area type="monotone" dataKey="leads" stroke="#fff" strokeWidth={2} fill="url(#heroFill)" dot={false} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Link>
        <section className="rounded-2xl border border-border bg-white p-3.5 shadow-sm sm:p-4 lg:col-span-2">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-800">Activities</h3>
            <span className="flex items-center gap-1.5 text-xs text-muted"><b className="text-base text-slate-900">{actTotal.toLocaleString()}</b>{rangeLabel}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {ACTIVITY_TYPES.map((t) => (
              <div key={t.key} className="rounded-xl bg-slate-50 px-2 py-2">
                <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500"><span className={cn("flex h-5 w-5 items-center justify-center rounded-md", TONES[t.tone])}>{t.icon}</span>{t.label}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1"><b className="text-base text-slate-900">{(acts[t.key] || 0).toLocaleString()}</b><Trend value={pct(acts[t.key] || 0, prevActs[t.key] || 0)} /></span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {layout.isLoading ? <Loading /> : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={visible.map((c) => c.id)} strategy={rectSortingStrategy}>
            {kpis.length > 0 && (
              <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
                {kpis.map((c) => (
                  <SortableCard key={c.id} id={c.id} editing={editing} className="">
                    {editing && <button type="button" onClick={() => update(c.id, { visible: false })} className="absolute right-1 top-1 z-10 text-slate-400 hover:text-danger" title="Hide"><EyeOff className="h-3.5 w-3.5" /></button>}
                    {renderCard(c)}
                  </SortableCard>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-2 xl:grid-cols-3">
              {others.map((c) => (
                <SortableCard key={c.id} id={c.id} editing={editing} className={c.size === "wide" ? "md:col-span-2 xl:col-span-3" : ""}>{renderCard(c)}</SortableCard>
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}
