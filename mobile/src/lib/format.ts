import { format, formatDistanceToNowStrict, isToday, isTomorrow, isYesterday } from 'date-fns';

export function toDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

/** "Today, 4:30 PM" / "Tomorrow, 10:00 AM" / "12 Oct, 11:00 AM" in the phone's timezone */
export function when(v?: string | null): string {
  const d = toDate(v);
  if (!d) return '—';
  if (isToday(d)) return `Today, ${format(d, 'h:mm a')}`;
  if (isTomorrow(d)) return `Tomorrow, ${format(d, 'h:mm a')}`;
  if (isYesterday(d)) return `Yesterday, ${format(d, 'h:mm a')}`;
  return format(d, 'd MMM yyyy, h:mm a');
}

export function ago(v?: string | null): string {
  const d = toDate(v);
  return d ? formatDistanceToNowStrict(d, { addSuffix: true }) : '—';
}

export function isPast(v?: string | null): boolean {
  const d = toDate(v);
  return !!d && d.getTime() < Date.now();
}

/** Indian style amounts: ₹1.25 Cr, ₹45 L, ₹12,500 */
export function money(v?: number | string | null): string {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (isNaN(n)) return '—';
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(n % 1e7 ? 2 : 0)} Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(n % 1e5 ? 1 : 0)} L`;
  return `₹${n.toLocaleString('en-IN')}`;
}

export function initials(name?: string | null): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
}

export function phoneForWhatsApp(p?: string | null): string {
  const d = (p || '').replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
}

export function startOfTodayISO(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function inHours(h: number): Date {
  const d = new Date(Date.now() + h * 3600_000);
  d.setSeconds(0, 0);
  return d;
}

export function tomorrowAt(hour = 10): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** Readable text colour on a coloured badge */
export function contrastText(hex?: string | null): string {
  const h = (hex || '#94a3b8').replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#0f172a' : '#ffffff';
}
