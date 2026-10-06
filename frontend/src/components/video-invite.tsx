"use client";

/** Send the Darpann Meet guest link to a lead/client: copy, WhatsApp or email. */
import { useEffect, useRef, useState } from "react";
import { Copy, Loader2, Mail, MessageCircle, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Invite = { url: string; message: string; whatsapp_url?: string; emailed_to?: string };

export function VideoInvite({ meetingId, dark, className }: { meetingId: number; dark?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const send = async (channel: "link" | "whatsapp" | "email") => {
    setBusy(channel);
    // open the WhatsApp tab synchronously so pop-up blockers allow it
    const wa = channel === "whatsapp" ? window.open("", "_blank") : null;
    try {
      const r = await api.post<Invite>(`/api/meetings/${meetingId}/video/invite`, { channel });
      if (channel === "link") {
        await navigator.clipboard.writeText(r.message);
        toast.success("Invite copied. Paste it in any chat.");
      } else if (channel === "whatsapp") {
        if (r.whatsapp_url && wa) wa.location.href = r.whatsapp_url;
        else { wa?.close(); await navigator.clipboard.writeText(r.message); toast.info("No mobile number on this meeting's lead. Invite copied instead."); }
      } else {
        toast.success(`Invite emailed to ${r.emailed_to}`);
      }
      setOpen(false);
    } catch (e) {
      wa?.close();
      toast.error((e as Error).message);
    } finally { setBusy(""); }
  };

  const item = "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-50";
  return (
    <div ref={ref} className={cn("relative", className)}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold",
          dark ? "border border-white/20 text-white hover:bg-white/10" : "border border-border bg-white text-slate-700 hover:bg-slate-50")}>
        <UserPlus className="h-3.5 w-3.5" />Invite
      </button>
      {open ? (
        <div onClick={(e) => e.stopPropagation()} className="absolute right-0 z-50 mt-1.5 w-56 rounded-lg border border-border bg-white p-1 shadow-xl">
          <button className={item} disabled={!!busy} onClick={() => send("whatsapp")}>
            {busy === "whatsapp" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4 text-green-600" />}Send on WhatsApp
          </button>
          <button className={item} disabled={!!busy} onClick={() => send("email")}>
            {busy === "email" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4 text-blue-600" />}Send by email
          </button>
          <button className={item} disabled={!!busy} onClick={() => send("link")}>
            {busy === "link" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4 text-slate-500" />}Copy invite link
          </button>
        </div>
      ) : null}
    </div>
  );
}
