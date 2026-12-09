"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { phoneDigits, waLink } from "@/lib/utils";
import { Modal } from "./ui";

// Android hands wa.me links straight to whichever WhatsApp is the default (often Business) without asking.
// On Android we ask "WhatsApp or WhatsApp Business?" and open that exact app with an intent URL;
// if it is not installed, Chrome falls back to the normal wa.me link. Other devices keep wa.me.
const APPS = {
  personal: { pkg: "com.whatsapp", label: "WhatsApp" },
  business: { pkg: "com.whatsapp.w4b", label: "WhatsApp Business" },
} as const;
type App = keyof typeof APPS;

const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export function whatsappIntent(app: App, phone?: string | null, text = ""): string {
  const digits = phoneDigits(phone);
  // encodeURIComponent (%20), not URLSearchParams (+): WhatsApp would show "+" instead of spaces
  const q = [digits && `phone=${digits}`, text && `text=${encodeURIComponent(text)}`].filter(Boolean).join("&");
  const fallback = encodeURIComponent(waLink(phone, text));
  return `intent://send/?${q}#Intent;scheme=whatsapp;package=${APPS[app].pkg};S.browser_fallback_url=${fallback};end`;
}

// WhatsApp brand glyph (simple-icons); the Business mark swaps the handset for a "B".
const WA_PATH = "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z";

export function WhatsAppLogo({ business, className }: { business?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label={business ? "WhatsApp Business" : "WhatsApp"}>
      <path d={WA_PATH} fill="#25D366" />
      {business && (<>
        <circle cx="12.05" cy="11.9" r="9.35" fill="#fff" />
        <text x="12.2" y="16.4" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontSize="12.5" fill="#25D366">B</text>
      </>)}
    </svg>
  );
}

type Req = { phone?: string | null; text: string; resolve: (opened: boolean) => void };
const Ctx = createContext<(phone?: string | null, text?: string) => Promise<boolean>>(async () => false);

export function WhatsAppProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<Req | null>(null);
  const openWhatsApp = useCallback((phone?: string | null, text = "") => {
    if (!isAndroid()) {
      window.open(waLink(phone, text), "_blank", "noopener");
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => setReq({ phone, text, resolve }));
  }, []);
  const cancel = () => { req?.resolve(false); setReq(null); };
  const choose = (app: App) => {
    if (!req) return;
    const url = whatsappIntent(app, req.phone, req.text);
    req.resolve(true);
    setReq(null);
    window.location.href = url;
  };
  return (
    <Ctx.Provider value={openWhatsApp}>
      {children}
      <Modal open={!!req} onClose={cancel} title="Open with" size="sm">
        <div className="grid grid-cols-2 gap-3 pb-1">
          <button type="button" onClick={() => choose("personal")}
            className="flex flex-col items-center gap-2 rounded-2xl border border-border p-4 text-sm font-semibold text-slate-800 active:bg-slate-50">
            <WhatsAppLogo className="h-14 w-14" />
            WhatsApp
          </button>
          <button type="button" onClick={() => choose("business")}
            className="flex flex-col items-center gap-2 rounded-2xl border border-border p-4 text-sm font-semibold text-slate-800 active:bg-slate-50">
            <WhatsAppLogo business className="h-14 w-14" />
            WhatsApp Business
          </button>
        </div>
        {req?.phone && <p className="mt-2 text-center text-xs text-muted">Chat with {req.phone}</p>}
      </Modal>
    </Ctx.Provider>
  );
}

/** Opens a WhatsApp chat (asks which app on Android). Resolves false if the user cancelled. */
export const useWhatsApp = () => useContext(Ctx);
