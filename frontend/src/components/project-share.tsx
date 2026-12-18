"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Film, FileText, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { api, type Paged, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, money } from "@/lib/utils";
import { WhatsAppLogo, useWhatsApp } from "./whatsapp";
import { LeadPicker, fileSize } from "./documents";
import { Button, Checkbox, Field, Input, Loading, Modal, Select, Textarea } from "./ui";

/** Details the user can switch on/off in the message. */
const PARTS = [
  { key: "location", label: "Location" },
  { key: "price", label: "Price" },
  { key: "units", label: "Available units" },
  { key: "about", label: "About the project" },
  { key: "map", label: "Map link" },
  { key: "contact", label: "My contact" },
] as const;
type PartKey = (typeof PARTS)[number]["key"];

const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp|mkv)$/i;

/** "3 BHK Villa (4), Plot (12)" from the available units of a project */
function unitSummary(props: Row[]): string {
  const counts = new Map<string, number>();
  for (const u of props) {
    const label = [u.bedrooms ? `${u.bedrooms} BHK` : "", u.property_type || ""].filter(Boolean).join(" ") || "Unit";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return Array.from(counts, ([k, n]) => `${k} (${n})`).join(", ");
}

export function buildProjectMessage(p: Row, opts: { name?: string; units?: Row[]; parts: Set<PartKey>; me?: Row | null; withDocs: boolean }) {
  const first = (opts.name || "").trim().split(/\s+/)[0];
  const lines: string[] = [`Hello${first ? ` ${first}` : ""},`, "", `Here are the details of *${p.name}*${p.developer ? ` by ${p.developer}` : ""}:`];
  const place = [p.area_name, p.city_name].filter(Boolean).join(", ");
  if (opts.parts.has("location") && (place || p.address)) lines.push(`📍 ${[place, p.address].filter(Boolean).join(" · ")}`);
  if (opts.parts.has("price") && (p.price_min || p.price_max)) {
    lines.push(`💰 Price: ${p.price_max ? `${money(p.price_min)} – ${money(p.price_max)}` : `from ${money(p.price_min)}`}`);
  }
  if (opts.parts.has("units") && opts.units?.length) lines.push(`🏠 Available: ${unitSummary(opts.units)}`);
  if (opts.parts.has("map") && p.map_link) lines.push(`🗺️ Map: ${p.map_link}`);
  if (opts.parts.has("about") && p.description) {
    const d = String(p.description).trim();
    lines.push("", d.length > 600 ? `${d.slice(0, 600).trimEnd()}…` : d);
  }
  if (opts.parts.has("contact") && opts.me?.name) {
    lines.push("", `For a site visit or any query, call ${opts.me.name}${opts.me.mobile ? ` on ${opts.me.mobile}` : ""}.`);
  }
  if (opts.withDocs) lines.push("", "Brochure, price list and other documents:");
  return lines.join("\n");
}

type Props = { open: boolean; onClose: () => void; projectId?: number | null; lead?: Row | null };

export function ProjectShareModal(props: Props) {
  if (!props.open) return null;
  return <Inner {...props} />;
}

function Inner({ onClose, projectId, lead: fixedLead }: Props) {
  const { meta, me, can } = useAuth();
  const openWhatsApp = useWhatsApp();
  const [pid, setPid] = useState<string>(projectId ? String(projectId) : "");
  const [to, setTo] = useState<"lead" | "number">("lead");
  const [lead, setLead] = useState<Row | null>(fixedLead || null);
  const [phone, setPhone] = useState("");
  const [parts, setParts] = useState<Set<PartKey>>(new Set(PARTS.map((x) => x.key)));
  const [picked, setPicked] = useState<number[] | null>(null);  // null = default (all)
  const [days, setDays] = useState("30");
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ text: string; phone?: string } | null>(null);

  const project = useQuery({ queryKey: ["/api/projects", "detail", Number(pid)], queryFn: () => api.get(`/api/projects/${pid}`), enabled: !!pid });
  const units = useQuery({
    queryKey: ["/api/properties", { project_id: pid, availability: "Available", page_size: 0 }],
    queryFn: () => api.get<Paged<Row>>("/api/properties", { project_id: pid, availability: "Available", page_size: 0 }),
    enabled: !!pid && can("properties"),
  });
  const docs = useQuery({
    queryKey: ["/api/documents", { project_id: pid, scope: "project", page_size: 0 }],
    queryFn: () => api.get<Paged<Row>>("/api/documents", { project_id: pid, scope: "project", page_size: 0 }),
    enabled: !!pid && can("documents"),
  });
  const files = useMemo(() => (docs.data?.items || []).filter((d) => d.has_file && !d.is_expired), [docs.data]);
  const chosen = picked ?? files.filter((d) => !d.is_sensitive).map((d) => d.id as number);
  const recipient = fixedLead || (to === "lead" ? lead : null);
  const number = recipient ? recipient.mobile : phone.trim();
  const auto = project.data ? buildProjectMessage(project.data, {
    name: recipient?.name, units: units.data?.items, parts, me: me?.user, withDocs: chosen.length > 0,
  }) : "";
  const message = edited ?? auto;
  const canShareDocs = can("documents", "share");

  const togglePart = (k: PartKey) => { const n = new Set(parts); if (n.has(k)) n.delete(k); else n.add(k); setParts(n); setEdited(null); };
  const toggleDoc = (id: number) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);

  const send = async () => {
    if (!project.data) return toast.error("Select a project");
    setBusy(true);
    try {
      let text = message;
      if (chosen.length && canShareDocs) {
        const r = await api.post("/api/documents/share", {
          document_ids: chosen, channel: "whatsapp", valid_days: Number(days), message,
          lead_id: recipient?.id || undefined, recipient: recipient ? undefined : number || undefined,
        });
        text = r.message;
      } else if (recipient?.id) {
        api.post(`/api/leads/${recipient.id}/activity`, { type: "whatsapp", description: `Shared project ${project.data.name} on WhatsApp` }).catch(() => null);
      }
      setSent({ text, phone: number || undefined });
      await openWhatsApp(number || null, text);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <Modal open onClose={onClose} size="sm" title="Project shared"
        footer={<>
          <Button variant="outline" icon={<Copy className="h-4 w-4" />} onClick={() => navigator.clipboard.writeText(sent.text).then(() => toast.success("Copied"))}>Copy message</Button>
          <Button variant="success" icon={<WhatsAppLogo className="h-4 w-4" />} onClick={() => openWhatsApp(sent.phone || null, sent.text)}>Open WhatsApp again</Button>
          <Button onClick={onClose}>Done</Button>
        </>}>
        <p className="mb-2 text-sm text-slate-600">If WhatsApp did not open, tap <b>Open WhatsApp again</b> or copy the message.</p>
        <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-xs text-slate-700">{sent.text}</pre>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title="Share project on WhatsApp"
      footer={<>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button variant="success" loading={busy} disabled={!project.data} icon={<WhatsAppLogo className="h-4 w-4" />} onClick={send}>
          Send on WhatsApp
        </Button>
      </>}>
      <div className="space-y-4">
        {!projectId && (
          <Field label="Project" required>
            <Select value={pid} placeholder="Select project…" onChange={(e) => { setPid(e.target.value); setPicked(null); setEdited(null); }}
              options={(meta?.projects || []).map((p) => ({ value: p.id, label: p.name }))} />
          </Field>
        )}
        {fixedLead ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm">To <b className="font-medium">{fixedLead.name}</b> <span className="text-muted">· {fixedLead.mobile}</span></p>
        ) : (
          <Field label="Send to" hint={to === "number" ? "Leave empty to pick the chat inside WhatsApp" : undefined}>
            <div className="mb-2 grid grid-cols-2 gap-2">
              {(["lead", "number"] as const).map((v) => (
                <button key={v} type="button" onClick={() => { setTo(v); setEdited(null); }}
                  className={cn("rounded-lg border px-3 py-1.5 text-sm font-medium transition", to === v ? "border-primary bg-primary-soft text-primary" : "border-border text-slate-600 hover:bg-slate-50")}>
                  {v === "lead" ? "A lead" : "Any number"}
                </button>
              ))}
            </div>
            {to === "lead" ? <LeadPicker value={lead} onChange={(l) => { setLead(l); setEdited(null); }} />
              : <Input type="tel" inputMode="tel" placeholder="Mobile number (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />}
          </Field>
        )}
        {pid && (project.isLoading ? <Loading /> : project.data && (
          <>
            <Field label="Include">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
                {PARTS.map((x) => <Checkbox key={x.key} label={x.label} checked={parts.has(x.key)} onChange={() => togglePart(x.key)} />)}
              </div>
            </Field>
            {canShareDocs && (
              <Field label={`Documents & videos${chosen.length ? ` (${chosen.length} selected)` : ""}`}
                hint={files.length ? "Sent as secure links that open in the browser" : undefined}>
                {docs.isLoading ? <Loading /> : !files.length ? <p className="text-sm text-muted">No documents uploaded for this project yet.</p> : (
                  <>
                    <div className="max-h-48 overflow-y-auto rounded-lg border border-border">
                      {files.map((d) => (
                        <label key={d.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50">
                          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={chosen.includes(d.id)} onChange={() => toggleDoc(d.id)} />
                          {VIDEO_RE.test(d.file_name || "") ? <Film className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                          <span className="min-w-0 flex-1 truncate">{d.title}</span>
                          <span className="shrink-0 text-xs text-muted">{d.category} · {fileSize(d.size_bytes)}</span>
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                      Links valid for
                      <Select className="h-8 w-28 text-xs" value={days} onChange={(e) => setDays(e.target.value)}
                        options={[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]].map(([value, label]) => ({ value, label }))} />
                    </div>
                  </>
                )}
              </Field>
            )}
            <Field label="Message" hint={chosen.length ? "Document links are added at the end" : undefined}>
              <Textarea rows={9} value={message} onChange={(e) => setEdited(e.target.value)} />
              {edited !== null && (
                <button type="button" onClick={() => setEdited(null)} className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                  <RotateCcw className="h-3 w-3" />Reset to project details
                </button>
              )}
            </Field>
          </>
        ))}
      </div>
    </Modal>
  );
}
