import type { LocalDate } from '../db/types';

export function todayIn(tz = 'Asia/Manila', d = new Date()): LocalDate {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return toISO(d);
  }
}
export function nowTimeIn(tz = 'Asia/Manila', d = new Date()): string {
  try {
    const s = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    return s;
  } catch {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}
export function toISO(d: Date): LocalDate {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Parse YYYY-MM-DD as a local-noon Date (avoids DST/timezone edge issues). */
export function fromISO(s: LocalDate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
}
export function addDays(s: LocalDate, n: number): LocalDate {
  const d = fromISO(s); d.setDate(d.getDate() + n); return toISO(d);
}
export function addMonths(s: LocalDate, n: number): LocalDate {
  const d = fromISO(s); const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
}
export const monthKey = (s: LocalDate) => s.slice(0, 7);
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86400000);
}

export type DateFmt = 'medium' | 'short' | 'iso';
export function fmtDate(s: LocalDate | null, f: DateFmt = 'medium', locale = 'en-PH', withWeekday = false): string {
  if (!s) return '';
  if (f === 'iso') return s;
  const d = fromISO(s);
  return d.toLocaleDateString(locale, f === 'short'
    ? { month: 'numeric', day: 'numeric', year: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric', ...(withWeekday ? { weekday: 'short' } : {}) });
}
export function fmtMonth(month: string, locale = 'en-PH'): string {
  return fromISO(month + '-01').toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}
export function fmtTime(t: string | null, f: '12h' | '24h' = '12h'): string {
  if (!t) return '';
  if (f === '24h') return t;
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export function relativeDay(s: LocalDate, today: LocalDate): string {
  const n = diffDays(today, s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n < 0) return `${-n}d overdue`;
  if (n < 7) return `In ${n}d`;
  return '';
}

/** Best-effort parse of dates from CSV imports (Notion exports "November 3, 2026" etc). */
export function parseLooseDate(input: string): LocalDate | null {
  const s = input.trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const first = s.split('→')[0].trim().replace(/\s+\d{1,2}:\d{2}.*$/, '');
  const t = Date.parse(first);
  if (!isNaN(t)) return toISO(new Date(t));
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (mdy) {
    const y = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    return toISO(new Date(y, Number(mdy[1]) - 1, Number(mdy[2]), 12));
  }
  return null;
}
