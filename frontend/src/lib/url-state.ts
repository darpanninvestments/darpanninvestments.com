"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

export type UrlPatch = Record<string, string | number | null | undefined>;

/**
 * Page state (filters, tabs, page, sort, search) kept in the URL query string.
 * - It survives back / forward and reloads, so applied filters stay until the user removes them.
 * - Nothing is applied that is not in the link: no hidden filters remembered from an old visit.
 * Updates use history.replaceState (Next keeps useSearchParams in sync), so changing a filter
 * does not add a back-button step.
 */
export function useUrlState() {
  const params = useSearchParams();
  const set = useCallback((patch: UrlPatch, opts?: { keepPage?: boolean }) => {
    const sp = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === "") sp.delete(k);
      else sp.set(k, String(v));
    }
    // any other change sends the list back to page 1
    if (!opts?.keepPage && !Object.keys(patch).some((k) => k === "page" || k.endsWith("_page"))) sp.delete("page");
    const qs = sp.toString();
    const url = window.location.pathname + (qs ? `?${qs}` : "");
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, []);
  /** Replace the whole query string: keep only `keep` keys, then apply `patch` (e.g. switching tabs). */
  const reset = useCallback((patch: UrlPatch = {}, keep: readonly string[] = []) => {
    const cur = new URLSearchParams(window.location.search);
    const sp = new URLSearchParams();
    keep.forEach((k) => { const v = cur.get(k); if (v) sp.set(k, v); });
    for (const [k, v] of Object.entries(patch)) if (v != null && v !== "") sp.set(k, String(v));
    const qs = sp.toString();
    const url = window.location.pathname + (qs ? `?${qs}` : "");
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
  }, []);
  const get = useCallback((k: string, fallback = "") => params.get(k) ?? fallback, [params]);
  /** All present values among `keys`, as a record. */
  const pick = useCallback((keys: readonly string[]) => {
    const out: Record<string, string> = {};
    keys.forEach((k) => { const v = params.get(k); if (v) out[k] = v; });
    return out;
  }, [params]);
  return { params, get, set, reset, pick };
}

/** A search box bound to a URL key: typing is instant, the URL (and so the query) updates after a pause. */
export function useUrlSearch(key = "q", delay = 300) {
  const { get, set } = useUrlState();
  const value = get(key);
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) { setSeen(value); setText(value); }  // back / forward / "Clear" changed the URL
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => set({ [key]: text.trim() ? text : null }), delay);
    return () => clearTimeout(t);
  }, [text, value, key, set, delay]);
  return [text, setText, value] as const;
}

type Next<T> = T | ((cur: T) => T);

/** Drop-in for useState(fallback) whose value lives in the URL (?key=value). The fallback is not written. */
export function useUrlParam(key: string, fallback = ""): [string, (v: Next<string>) => void] {
  const { get, set } = useUrlState();
  const value = get(key, fallback);
  const setValue = useCallback((v: Next<string>) => {
    const cur = new URLSearchParams(window.location.search).get(key) ?? fallback;
    const nv = typeof v === "function" ? v(cur) : v;
    set({ [key]: nv === fallback ? null : nv });
  }, [key, fallback, set]);
  return [value, setValue];
}

/** Numeric useUrlParam, e.g. page / page size. */
export function useUrlNumber(key: string, fallback: number): [number, (v: Next<number>) => void] {
  const [raw, setRaw] = useUrlParam(key, String(fallback));
  const value = Number(raw) || fallback;
  const setValue = useCallback((v: Next<number>) => {
    setRaw((cur) => String(typeof v === "function" ? v(Number(cur) || fallback) : v));
  }, [setRaw, fallback]);
  return [value, setValue];
}

/** A record of filters, one URL key each. */
export function useUrlRecord(keys: readonly string[]): [Record<string, string>, (v: Next<Record<string, string>>) => void] {
  const { pick, set } = useUrlState();
  const keyStr = keys.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const value = useMemo(() => pick(keys), [pick, keyStr]);
  const setValue = useCallback((v: Next<Record<string, string>>) => {
    const ks = keyStr.split(",").filter(Boolean);
    const sp = new URLSearchParams(window.location.search);
    const cur: Record<string, string> = {};
    ks.forEach((k) => { const x = sp.get(k); if (x) cur[k] = x; });
    const nv = typeof v === "function" ? v(cur) : v;
    set({ ...Object.fromEntries(ks.map((k) => [k, null])), ...nv });
  }, [keyStr, set]);
  return [value, setValue];
}
