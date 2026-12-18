"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, CheckCircle2, Copy, Download, Eye, Film, History, Link2, Loader2, Mail, MessageCircle, MoreHorizontal,
  Pencil, RotateCw, Search, Share2, Trash2, Upload, X,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError, type Paged, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useWhatsApp } from "./whatsapp";
import { cn, fmtDate, fmtDateTime, humanize } from "@/lib/utils";
import {
  Badge, Button, Checkbox, Empty, Field, IconButton, Input, Loading, Menu, MenuItem, Modal, Select, StatusPill,
  Textarea, useConfirm,
} from "./ui";

export const DOC_STATUSES = ["Uploaded", "Pending", "Verified", "Rejected", "Archived"];

export function fileSize(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** yyyy-mm-dd (local) → ISO UTC at end of that local day */
function expiryToIso(d: string): string | null {
  if (!d) return null;
  const dt = new Date(`${d}T23:59:59`);
  return isNaN(dt.getTime()) ? null : dt.toISOString();
}
function isoToDateInput(v?: string | null): string {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10);
}

export const previewUrl = (id: number) => `/api/documents/${id}/file?inline=1`;
export async function downloadDocument(doc: Row) {
  try { await api.download(`/api/documents/${doc.id}/file`, undefined, doc.file_name || "document"); }
  catch (e) { toast.error((e as Error).message); }
}

function invalidateDocs(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["/api/documents"] });
  qc.invalidateQueries({ queryKey: ["/api/projects"] });
}

// ── Upload ─────────────────────────────────────────────────────────────────────
type UploadProps = {
  open: boolean; onClose: () => void; projectId?: number; clientId?: number; leadId?: number; onDone?: () => void;
  /** Upload a new version of this document */
  replaceId?: number;
  /** Company of the document being replaced (backend needs it for global admins) */
  companyId?: number;
  defaultCategory?: string;
};

export function DocumentUploadModal(props: UploadProps) {
  if (!props.open) return null;
  return <UploadInner {...props} />;
}

export const UPLOAD_EXT = [".pdf", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".doc", ".docx", ".xls", ".xlsx",
  ".csv", ".ppt", ".pptx", ".txt", ".zip", ".dwg", ".mp4", ".mov", ".m4v", ".webm", ".3gp", ".mkv"];
export const MAX_UPLOAD_MB = 300;
const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp|mkv)$/i;
const ext = (name: string) => (/\.[^.]+$/.exec(name.toLowerCase())?.[0] || "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Upload one file in 4 MB pieces (Vercel caps request bodies at 4.5 MB), 3 pieces at a time, with retries. */
export async function uploadDocumentFile(file: File, fields: Record<string, unknown>, onProgress?: (sent: number) => void) {
  const base = { ...fields, file_name: file.name, size: file.size };
  const start = await api.post<{ upload_id: string; chunk_size: number; parts: number }>("/api/documents/uploads", base);
  let next = 0;
  let sent = 0;
  const worker = async () => {
    while (next < start.parts) {
      const i = next++;
      const piece = file.slice(i * start.chunk_size, (i + 1) * start.chunk_size);
      for (let attempt = 0; ; attempt++) {
        try {
          await api.putBytes(`/api/documents/uploads/${start.upload_id}/part/${i}`, piece);
          break;
        } catch (e) {
          const fatal = e instanceof ApiError && e.status >= 400 && e.status < 500 && ![408, 425, 429].includes(e.status);
          if (fatal || attempt >= 3) throw e;
          await sleep(1500 * (attempt + 1));
        }
      }
      sent += piece.size;
      onProgress?.(sent);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, start.parts) }, worker));
  return api.post("/api/documents/uploads/complete", { ...base, upload_id: start.upload_id, mime_type: file.type || undefined });
}

type Item = { file: File; status: "queued" | "uploading" | "done" | "failed"; sent: number; error?: string };

function UploadInner({ onClose, projectId, clientId, leadId, onDone, replaceId, companyId, defaultCategory }: UploadProps) {
  const { meta, me, lookup } = useAuth();
  const qc = useQueryClient();
  const [items, setItems] = useState<Item[]>([]);
  const [title, setTitle] = useState("");
  const [project, setProject] = useState<string>(projectId ? String(projectId) : "");
  const [company, setCompany] = useState<string>("");
  const [category, setCategory] = useState(defaultCategory || "General");
  const [expiry, setExpiry] = useState("");
  const [sensitive, setSensitive] = useState(!!clientId);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const hasParent = !!(projectId || clientId || leadId);
  const cats = lookup("document_category").map((l) => ({ value: l.value, label: l.name }));
  for (const c of ["Videos", category]) if (!cats.some((x) => x.value === c)) cats.push({ value: c, label: c });
  const needCompany = !!me?.is_global && !hasParent && !replaceId && !project;
  const files = items.map((i) => i.file);
  const doneCount = items.filter((i) => i.status === "done").length;
  const failed = items.filter((i) => i.status === "failed").length;

  const addFiles = (list: FileList | File[]) => {
    const picked: Item[] = [];
    for (const f of Array.from(list)) {
      if (!UPLOAD_EXT.includes(ext(f.name))) { toast.error(`${f.name}: this file type is not allowed`); continue; }
      if (f.size > MAX_UPLOAD_MB * 1024 * 1024) { toast.error(`${f.name} is larger than ${MAX_UPLOAD_MB} MB`); continue; }
      if (!f.size) { toast.error(`${f.name} is empty`); continue; }
      picked.push({ file: f, status: "queued", sent: 0 });
    }
    if (!picked.length) return;
    if (replaceId) setItems(picked.slice(0, 1));
    else {
      setItems((p) => p.concat(picked));
      // a batch of only videos goes under "Videos" unless the user picked a category already
      if (!defaultCategory && category === "General" && !items.length && picked.every((i) => VIDEO_RE.test(i.file.name))) setCategory("Videos");
    }
  };
  const patch = (idx: number, p: Partial<Item>) => setItems((list) => list.map((it, j) => (j === idx ? { ...it, ...p } : it)));

  const submit = async () => {
    if (!items.length) return toast.error("Choose at least one file");
    if (needCompany && !company) return toast.error("Select a company or project");
    const fields: Record<string, unknown> = {};
    if (replaceId) {
      fields.replace_id = replaceId;
      if (companyId) fields.company_id = companyId;
    } else {
      fields.category = category;
      if (project) fields.project_id = Number(project);
      if (clientId) fields.client_id = clientId;
      if (leadId) fields.lead_id = leadId;
      if (needCompany && company) fields.company_id = Number(company);
    }
    const exp = expiryToIso(expiry);
    if (exp) fields.expires_at = exp;
    if (sensitive) fields.is_sensitive = true;
    setBusy(true);
    let ok = 0;
    let bad = 0;
    for (const [i, it] of items.entries()) {
      if (it.status === "done") continue;
      patch(i, { status: "uploading", sent: 0, error: undefined });
      try {
        await uploadDocumentFile(it.file, { ...fields, title: items.length === 1 ? title.trim() : "" }, (sent) => patch(i, { sent }));
        patch(i, { status: "done", sent: it.file.size });
        ok++;
      } catch (e) {
        bad++;
        patch(i, { status: "failed", error: e instanceof TypeError ? "Network error, check the connection and retry" : (e as Error).message });
      }
    }
    setBusy(false);
    if (ok) {
      invalidateDocs(qc);
      if (leadId) qc.invalidateQueries({ queryKey: ["/api/leads"] });
      if (clientId) qc.invalidateQueries({ queryKey: ["/api/clients"] });
    }
    if (!bad) {
      toast.success(replaceId ? "New version uploaded" : `${ok} document${ok === 1 ? "" : "s"} uploaded`);
      onDone?.();
      onClose();
    } else {
      toast.error(`${bad} file${bad === 1 ? "" : "s"} could not be uploaded${ok ? `, ${ok} uploaded` : ""}. Tap Retry.`);
    }
  };

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={replaceId ? "Upload new version" : "Upload documents"}
      footer={<>
        <Button variant="outline" disabled={busy} onClick={onClose}>{doneCount && !busy ? "Close" : "Cancel"}</Button>
        <Button loading={busy} icon={failed && !busy ? <RotateCw className="h-4 w-4" /> : <Upload className="h-4 w-4" />} onClick={submit}>
          {busy ? `Uploading ${Math.min(doneCount + 1, items.length)}/${items.length}` : failed ? `Retry ${failed} failed` : items.length > 1 ? `Upload ${items.length} files` : "Upload"}
        </Button>
      </>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Files" required className="sm:col-span-2"
          hint={`PDF, images, videos (MP4, MOV), Office docs, ZIP. Up to ${MAX_UPLOAD_MB} MB each${replaceId ? "" : ", pick many at once"}.`}>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) addFiles(e.dataTransfer.files); }}
            className={cn("flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border bg-slate-50 px-4 py-6 text-center text-sm text-slate-500 transition hover:border-primary hover:bg-primary-soft/40",
              dragging && "border-primary bg-primary-soft/40", busy && "pointer-events-none opacity-60")}>
            <span className="flex items-center gap-2 text-slate-400"><Upload className="h-5 w-5" /><Film className="h-5 w-5" /></span>
            <span>{replaceId ? "Click to choose a file" : "Click to choose files or videos, or drop them here"}</span>
            <input type="file" multiple={!replaceId} className="hidden" accept={UPLOAD_EXT.join(",") + ",video/*"}
              onChange={(e) => { addFiles(e.target.files || []); e.target.value = ""; }} />
          </label>
          {items.length > 0 && (
            <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-border">
              {items.map((it, i) => {
                const pct = Math.round((it.sent / it.file.size) * 100);
                return (
                  <li key={i} className="px-3 py-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      {it.status === "done" ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        : it.status === "failed" ? <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                        : it.status === "uploading" ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                        : VIDEO_RE.test(it.file.name) ? <Film className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <Upload className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
                      <span className="min-w-0 flex-1 truncate" title={it.file.name}>{it.file.name}</span>
                      <span className="shrink-0 text-muted">{it.status === "uploading" ? `${pct}% · ` : ""}{fileSize(it.file.size)}</span>
                      {!busy && it.status !== "done" && (
                        <IconButton title="Remove" onClick={() => setItems(items.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5" /></IconButton>
                      )}
                    </div>
                    {it.status === "uploading" && (
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                    {it.error && <p className="mt-0.5 text-[11px] text-rose-600">{it.error}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </Field>
        {files.length <= 1 && (
          <Field label="Title" className="sm:col-span-2" hint="Defaults to the file name">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        )}
        {!replaceId && (
          <>
            {!hasParent && (
              <Field label="Project">
                <Select value={project} placeholder="No project" onChange={(e) => setProject(e.target.value)}
                  options={(meta?.projects || []).map((p) => ({ value: p.id, label: p.name }))} />
              </Field>
            )}
            {needCompany && (
              <Field label="Company" required>
                <Select value={company} placeholder="Select…" onChange={(e) => setCompany(e.target.value)}
                  options={(meta?.companies || []).map((c) => ({ value: c.id, label: c.name }))} />
              </Field>
            )}
            <Field label="Category">
              <Select value={category} options={cats} onChange={(e) => setCategory(e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Expiry date">
          <Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        </Field>
        <div className="flex items-end pb-2">
          <Checkbox label="Sensitive document" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />
        </div>
      </div>
    </Modal>
  );
}

// ── Edit ───────────────────────────────────────────────────────────────────────
export function DocumentEditModal({ doc, onClose }: { doc: Row | null; onClose: () => void }) {
  if (!doc) return null;
  return <EditInner key={doc.id} doc={doc} onClose={onClose} />;
}

function EditInner({ doc, onClose }: { doc: Row; onClose: () => void }) {
  const { lookup } = useAuth();
  const qc = useQueryClient();
  const [f, setF] = useState({
    title: doc.title || "", category: doc.category || "General", status: doc.status || "Uploaded",
    expiry: isoToDateInput(doc.expires_at), is_sensitive: !!doc.is_sensitive,
  });
  const cats = lookup("document_category").map((l) => ({ value: l.value, label: l.name }));
  if (!cats.some((c) => c.value === f.category)) cats.push({ value: f.category, label: f.category });
  const save = useMutation({
    mutationFn: () => api.patch(`/api/documents/${doc.id}`, {
      title: f.title, category: f.category, status: f.status, is_sensitive: f.is_sensitive, expires_at: expiryToIso(f.expiry),
    }),
    onSuccess: () => { toast.success("Document updated"); invalidateDocs(qc); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title="Edit document" size="sm"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => f.title.trim() ? save.mutate() : toast.error("Title is required")}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Title" required><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category"><Select value={f.category} options={cats} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
          <Field label="Status"><Select value={f.status} options={DOC_STATUSES.map((s) => ({ value: s, label: s }))} onChange={(e) => setF({ ...f, status: e.target.value })} /></Field>
        </div>
        <Field label="Expiry date"><Input type="date" value={f.expiry} onChange={(e) => setF({ ...f, expiry: e.target.value })} /></Field>
        <Checkbox label="Sensitive document" checked={f.is_sensitive} onChange={(e) => setF({ ...f, is_sensitive: e.target.checked })} />
      </div>
    </Modal>
  );
}

// ── Versions ───────────────────────────────────────────────────────────────────
export function DocumentVersionsModal({ doc, onClose }: { doc: Row | null; onClose: () => void }) {
  const { can } = useAuth();
  const [uploading, setUploading] = useState(false);
  const q = useQuery({
    queryKey: ["/api/documents", "versions", doc?.id],
    queryFn: () => api.get<Row[]>(`/api/documents/${doc!.id}/versions`),
    enabled: !!doc,
  });
  if (!doc) return null;
  return (
    <>
      <Modal open onClose={onClose} title={<>Versions · <span className="font-normal">{doc.title}</span></>} size="lg"
        footer={can("documents", "add") && can("documents", "edit")
          ? <Button icon={<Upload className="h-4 w-4" />} onClick={() => setUploading(true)}>Upload new version</Button> : undefined}>
        {q.isLoading ? <Loading /> : !q.data?.length ? <Empty title="No versions" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-slate-500">
                <th className="px-2 py-2">Version</th><th className="px-2 py-2">File</th><th className="px-2 py-2">Size</th>
                <th className="px-2 py-2">Uploaded</th><th className="px-2 py-2" />
              </tr></thead>
              <tbody>
                {q.data.map((v, i) => (
                  <tr key={v.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-2 py-2"><Badge tone={i === 0 ? "blue" : "slate"}>v{v.version}{i === 0 ? " · latest" : ""}</Badge></td>
                    <td className="max-w-[220px] truncate px-2 py-2">{v.file_name || "—"}</td>
                    <td className="px-2 py-2 text-muted">{fileSize(v.size_bytes)}</td>
                    <td className="px-2 py-2 text-xs text-muted">{fmtDateTime(v.created_at)}<br />{v.uploaded_by_name}</td>
                    <td className="px-2 py-2">
                      {v.has_file && (
                        <div className="flex justify-end gap-0.5">
                          <IconButton title="Preview" onClick={() => window.open(previewUrl(v.id), "_blank")}><Eye className="h-3.5 w-3.5" /></IconButton>
                          {can("documents", "download") && <IconButton title="Download" onClick={() => downloadDocument(v)}><Download className="h-3.5 w-3.5" /></IconButton>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
      <DocumentUploadModal open={uploading} onClose={() => setUploading(false)} replaceId={doc.id} companyId={doc.company_id}
        onDone={() => { q.refetch(); onClose(); }} />
    </>
  );
}

// ── Share history ──────────────────────────────────────────────────────────────
export function DocumentSharesModal({ doc, onClose }: { doc: Row | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["/api/documents", "shares", doc?.id],
    queryFn: () => api.get<Row[]>(`/api/documents/${doc!.id}/shares`),
    enabled: !!doc,
  });
  if (!doc) return null;
  return (
    <Modal open onClose={onClose} title={<>Share history · <span className="font-normal">{doc.title}</span></>}>
      {q.isLoading ? <Loading /> : !q.data?.length ? <Empty title="Not shared yet" /> : (
        <ul className="divide-y divide-slate-100">
          {q.data.map((s) => (
            <li key={s.id} className="flex items-start gap-3 py-2.5 text-sm">
              <ChannelIcon channel={s.channel} />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-800">{humanize(s.channel)}{s.recipient ? ` to ${s.recipient}` : ""}</p>
                <p className="text-xs text-muted">By {s.shared_by_name || "—"} · {fmtDateTime(s.created_at)}</p>
              </div>
              <span className="whitespace-nowrap text-xs text-muted">Expires {fmtDate(s.expires_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ChannelIcon({ channel }: { channel: string }) {
  const c = channel === "whatsapp" ? ["bg-emerald-50 text-emerald-600", <MessageCircle key="i" className="h-4 w-4" />]
    : channel === "email" ? ["bg-blue-50 text-blue-600", <Mail key="i" className="h-4 w-4" />]
      : ["bg-slate-100 text-slate-600", <Link2 key="i" className="h-4 w-4" />];
  return <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", c[0] as string)}>{c[1]}</span>;
}

// ── Lead picker ────────────────────────────────────────────────────────────────
export function LeadPicker({ value, onChange }: { value: Row | null; onChange: (lead: Row | null) => void }) {
  const [q, setQ] = useState("");
  const res = useQuery({
    queryKey: ["/api/leads", { q, page_size: 8, picker: 1 }],
    queryFn: () => api.get<Paged<Row>>("/api/leads", { q, page_size: 8 }),
    enabled: !value && q.trim().length >= 2,
  });
  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-slate-50 px-3 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate"><b className="font-medium">{value.name}</b> <span className="text-muted">· {value.mobile}{value.email ? ` · ${value.email}` : ""}</span></span>
        <IconButton title="Change lead" onClick={() => onChange(null)}><X className="h-3.5 w-3.5" /></IconButton>
      </div>
    );
  }
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
        <Input className="pl-8" placeholder="Search lead by name, mobile, email…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {q.trim().length >= 2 && (
        <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-border">
          {res.isFetching && !res.data ? <p className="px-3 py-2 text-xs text-muted">Searching…</p>
            : !res.data?.items.length ? <p className="px-3 py-2 text-xs text-muted">No leads found</p>
              : res.data.items.map((l) => (
                <button key={l.id} type="button" onClick={() => onChange(l)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                  <span className="truncate font-medium">{l.name}</span>
                  <span className="shrink-0 text-xs text-muted">{l.mobile}</span>
                </button>
              ))}
        </div>
      )}
    </div>
  );
}

// ── Share ──────────────────────────────────────────────────────────────────────
type ShareProps = { open: boolean; onClose: () => void; documentIds?: number[]; leadId?: number; clientId?: number };

export function DocumentShareModal(props: ShareProps) {
  if (!props.open) return null;
  return <ShareInner {...props} />;
}

function ShareInner({ onClose, documentIds, leadId, clientId }: ShareProps) {
  const [channel, setChannel] = useState<"whatsapp" | "email" | "link">("whatsapp");
  const [lead, setLead] = useState<Row | null>(null);
  const [picked, setPicked] = useState<number[]>(documentIds || []);
  const [days, setDays] = useState(7);
  const [result, setResult] = useState<Row | null>(null);
  const [message, setMessage] = useState("");
  const openWhatsApp = useWhatsApp();
  const pickDocs = !documentIds?.length;
  const candidates = useQuery({
    queryKey: ["/api/documents", "share-candidates", leadId, clientId],
    queryFn: async () => leadId
      ? api.get<Row[]>(`/api/documents/for-lead/${leadId}`)
      : (await api.get<Paged<Row>>("/api/documents", { client_id: clientId, page_size: 0 })).items,
    enabled: pickDocs && !!(leadId || clientId),
  });
  const groups = Object.entries((candidates.data || []).filter((d) => d.has_file).reduce<Record<string, Row[]>>((acc, d) => {
    (acc[d.category || "General"] ||= []).push(d);
    return acc;
  }, {})).sort(([a], [b]) => a.localeCompare(b));
  const hasRecipient = !!(leadId || clientId || lead);
  const share = useMutation({
    mutationFn: () => api.post("/api/documents/share", {
      document_ids: picked, channel, valid_days: days, message: message.trim() || undefined,
      lead_id: leadId || lead?.id || undefined, client_id: clientId || undefined,
    }),
    onSuccess: (r) => {
      setResult(r);
      if (r.whatsapp_url) openWhatsApp(r.whatsapp_phone, r.message);
      toast.success(r.emailed_to ? `Emailed to ${r.emailed_to}` : "Share links created");
    },
  });
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Copied"));
  const submit = () => {
    if (!picked.length) return toast.error("Select at least one document");
    if (channel !== "link" && !hasRecipient) return toast.error("Select a lead to share with");
    share.mutate();
  };

  const channels = [
    { v: "whatsapp" as const, label: "WhatsApp", icon: <MessageCircle className="h-4 w-4" /> },
    { v: "email" as const, label: "Email", icon: <Mail className="h-4 w-4" /> },
    { v: "link" as const, label: "Copy link", icon: <Link2 className="h-4 w-4" /> },
  ];

  if (result) {
    return (
      <Modal open onClose={onClose} title="Documents shared"
        footer={<>
          {result.whatsapp_url && <Button variant="success" icon={<MessageCircle className="h-4 w-4" />} onClick={() => openWhatsApp(result.whatsapp_phone, result.message)}>Open WhatsApp</Button>}
          <Button variant="outline" icon={<Copy className="h-4 w-4" />} onClick={() => copy(result.message)}>Copy message</Button>
          <Button onClick={onClose}>Done</Button>
        </>}>
        {result.emailed_to && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Email queued to {result.emailed_to}</p>}
        <ul className="space-y-2">
          {(result.links as Row[]).map((l) => (
            <li key={l.id} className="rounded-lg border border-border p-2.5">
              <p className="text-sm font-medium text-slate-800">{l.title}</p>
              <div className="mt-1 flex items-center gap-2">
                <Input readOnly value={l.url} className="h-8 text-xs" onFocus={(e) => e.target.select()} />
                <Button size="sm" variant="outline" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(l.url)}>Copy</Button>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Links expire in {days} day{days === 1 ? "" : "s"}.</p>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title="Share documents"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={share.isPending} icon={<Share2 className="h-4 w-4" />} onClick={submit}>Share</Button></>}>
      <div className="space-y-4">
        <Field label="Channel">
          <div className="grid grid-cols-3 gap-2">
            {channels.map((c) => (
              <button key={c.v} type="button" onClick={() => setChannel(c.v)}
                className={cn("flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition",
                  channel === c.v ? "border-primary bg-primary-soft text-primary" : "border-border text-slate-600 hover:bg-slate-50")}>
                {c.icon}<span className="hidden sm:inline">{c.label}</span>
              </button>
            ))}
          </div>
        </Field>
        {!leadId && !clientId && (
          <Field label="Lead" required={channel !== "link"} hint={channel === "link" ? "Optional – links are logged against the lead" : undefined}>
            <LeadPicker value={lead} onChange={setLead} />
          </Field>
        )}
        {pickDocs ? (
          <Field label={`Documents${picked.length ? ` (${picked.length} selected)` : ""}`} required>
            {candidates.isLoading ? <Loading /> : !groups.length ? <p className="text-sm text-muted">No uploaded documents available.</p> : (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
                {groups.map(([cat, docs]) => {
                  const ids = docs.map((d) => d.id as number);
                  const all = ids.every((i) => picked.includes(i));
                  return (
                    <div key={cat}>
                      <label className="sticky top-0 flex cursor-pointer items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600">
                        <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--primary)]" checked={all}
                          onChange={() => setPicked(all ? picked.filter((x) => !ids.includes(x)) : Array.from(new Set([...picked, ...ids])))} />
                        {cat} <span className="font-normal text-muted">({docs.length})</span>
                      </label>
                      {docs.map((d) => (
                        <label key={d.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
                          <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={picked.includes(d.id)}
                            onChange={() => setPicked(picked.includes(d.id) ? picked.filter((x) => x !== d.id) : [...picked, d.id])} />
                          <span className="min-w-0 flex-1 truncate">{d.title}</span>
                          {d.project_name && <span className="hidden truncate text-xs text-muted sm:inline">{d.project_name}</span>}
                        </label>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </Field>
        ) : <p className="text-sm text-slate-600">{picked.length} document{picked.length === 1 ? "" : "s"} selected.</p>}
        {channel !== "link" && (
          <Field label="Message" hint="Optional – links are appended automatically">
            <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Hello, please find the documents…" />
          </Field>
        )}
        <Field label="Link valid for">
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))}
            options={[1, 3, 7, 15, 30].map((n) => ({ value: n, label: `${n} day${n === 1 ? "" : "s"}` }))} />
        </Field>
      </div>
    </Modal>
  );
}

// ── Row actions (preview / download / share / versions / edit / delete) ────────
export function DocumentActions({ doc, compact }: { doc: Row; compact?: boolean }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [modal, setModal] = useState<"" | "edit" | "versions" | "share" | "shares">("");
  const close = () => setModal("");
  const remove = async () => {
    if (!(await confirm({ title: "Delete document?", message: <>“{doc.title}” will be removed.</> }))) return;
    await api.del(`/api/documents/${doc.id}`);
    toast.success("Document deleted");
    invalidateDocs(qc);
  };
  return (
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      {doc.has_file && <IconButton title="Preview" onClick={() => window.open(previewUrl(doc.id), "_blank")}><Eye className="h-3.5 w-3.5" /></IconButton>}
      {doc.has_file && can("documents", "download") && <IconButton title="Download" onClick={() => downloadDocument(doc)}><Download className="h-3.5 w-3.5" /></IconButton>}
      {!compact && doc.has_file && can("documents", "share") && <IconButton title="Share" tone="green" onClick={() => setModal("share")}><Share2 className="h-3.5 w-3.5" /></IconButton>}
      <Menu width="w-48" trigger={(t) => <IconButton title="More" onClick={t}><MoreHorizontal className="h-4 w-4" /></IconButton>}>
        {(c) => <>
          {compact && doc.has_file && can("documents", "share") && <MenuItem icon={<Share2 className="h-4 w-4" />} onClick={() => { c(); setModal("share"); }}>Share</MenuItem>}
          <MenuItem icon={<History className="h-4 w-4" />} onClick={() => { c(); setModal("versions"); }}>Versions (v{doc.version})</MenuItem>
          <MenuItem icon={<Link2 className="h-4 w-4" />} onClick={() => { c(); setModal("shares"); }}>Share history</MenuItem>
          {can("documents", "edit") && <MenuItem icon={<Pencil className="h-4 w-4" />} onClick={() => { c(); setModal("edit"); }}>Edit details</MenuItem>}
          {can("documents", "delete") && <MenuItem danger icon={<Trash2 className="h-4 w-4" />} onClick={() => { c(); remove(); }}>Delete</MenuItem>}
        </>}
      </Menu>
      <DocumentEditModal doc={modal === "edit" ? doc : null} onClose={close} />
      <DocumentVersionsModal doc={modal === "versions" ? doc : null} onClose={close} />
      <DocumentSharesModal doc={modal === "shares" ? doc : null} onClose={close} />
      <DocumentShareModal open={modal === "share"} onClose={close} documentIds={[doc.id]}
        leadId={doc.lead_id || undefined} clientId={doc.client_id || undefined} />
    </div>
  );
}

export function DocStatus({ doc }: { doc: Row }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusPill value={doc.status} />
      {doc.is_sensitive && <Badge tone="violet">Sensitive</Badge>}
    </span>
  );
}
