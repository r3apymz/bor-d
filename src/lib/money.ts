import type { Cents } from '../db/types';

/** Parse user input like "12.50", "₱1,200", "80" into integer centavos. Returns null if invalid. */
export function parseMoney(input: string | number): Cents | null {
  const s = String(input).trim().replace(/[,\s]/g, '').replace(/^[^\d.-]+/, '');
  if (!/^\d*(\.\d{0,2})?$/.test(s) || s === '' || s === '.') return null;
  const [whole, frac = ''] = s.split('.');
  const cents = parseInt(whole || '0', 10) * 100 + parseInt((frac + '00').slice(0, 2), 10);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Format centavos for display. Integer math; division only at display time. */
export function formatMoney(cents: Cents, currency = 'PHP', locale = 'en-PH', opts: { sign?: boolean; compact?: boolean } = {}): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  let out: string;
  try {
    const nf = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // Build from string to avoid float artifacts on very large values
    out = nf.format(Number(`${whole}.${String(frac).padStart(2, '0')}`));
    if (opts.compact && frac === 0) out = out.replace(/[.,]00(?=\D*$)/, '');
  } catch {
    out = `${currency} ${whole.toLocaleString()}.${String(frac).padStart(2, '0')}`;
  }
  if (neg) return '−' + out;
  return opts.sign && cents > 0 ? '+' + out : out;
}

export function centsToInput(c: Cents): string {
  const frac = c % 100;
  return frac === 0 ? String(c / 100) : `${Math.floor(c / 100)}.${String(frac).padStart(2, '0')}`;
}

export function sumCents(values: Cents[]): Cents {
  let t = 0;
  for (const v of values) t += v;
  return t;
}

/** Percentage (0-100+) with one decimal, integer-safe. */
export function percent(part: Cents, whole: Cents): number {
  if (!whole) return 0;
  return Math.round((part * 1000) / whole) / 10;
}
