// Pure financial calculations (unit-tested). Amounts are integer centavos.
import type { Cents, Expense, ID, LocalDate, SavingsGoal, SavingsTransaction } from '../db/types';
import { addMonths, diffDays, monthKey } from './dates';
import type { PaymentMethod, WalletTx } from '../db/types';
import { NON_BALANCE_METHODS } from '../db/defaults';


const live = <T extends { deletedAt: number | null }>(xs: T[]) => xs.filter((x) => !x.deletedAt);

/** Sum expenses in the given currency (other currencies are never mixed in). */
export function totalExpenses(xs: Expense[], currency: string, filter?: (e: Expense) => boolean): Cents {
  let t = 0;
  for (const e of live(xs)) if (e.currency === currency && (!filter || filter(e))) t += e.amount;
  return t;
}
export const onDay = (d: LocalDate) => (e: { date: LocalDate }) => e.date === d;
export const inMonth = (m: string) => (e: { date: LocalDate }) => monthKey(e.date) === m;
export const inRange = (from: LocalDate | null, to: LocalDate | null) => (e: { date: LocalDate }) =>
  (!from || e.date >= from) && (!to || e.date <= to);

export function byCategory(xs: Expense[], currency: string, filter?: (e: Expense) => boolean): Map<ID | null, Cents> {
  const m = new Map<ID | null, Cents>();
  for (const e of live(xs)) if (e.currency === currency && (!filter || filter(e))) m.set(e.categoryId, (m.get(e.categoryId) ?? 0) + e.amount);
  return m;
}
export function byMonth(xs: { date: LocalDate; amount: Cents }[]): Map<string, Cents> {
  const m = new Map<string, Cents>();
  for (const e of xs) m.set(monthKey(e.date), (m.get(monthKey(e.date)) ?? 0) + e.amount);
  return m;
}
export function lastNMonths(today: LocalDate, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(addMonths(today.slice(0, 7) + '-01', -i)));
  return out;
}

/** Signed effect of a savings transaction on a specific goal. */
export function txEffect(tx: SavingsTransaction, goalId: ID): Cents {
  switch (tx.type) {
    case 'initial':
    case 'deposit': return tx.goalId === goalId ? tx.amount : 0;
    case 'withdrawal': return tx.goalId === goalId ? -tx.amount : 0;
    case 'transfer': return (tx.goalId === goalId ? tx.amount : 0) - (tx.fromGoalId === goalId ? tx.amount : 0);
  }
}
export function goalBalance(txs: SavingsTransaction[], goalId: ID, currency?: string): Cents {
  let b = 0;
  for (const t of live(txs)) if (!currency || t.currency === currency) b += txEffect(t, goalId);
  return b;
}
/** Net change to TOTAL savings. Transfers move money between goals and net to zero. */
export function txNetEffect(tx: SavingsTransaction): Cents {
  return tx.type === 'withdrawal' ? -tx.amount : tx.type === 'transfer' ? 0 : tx.amount;
}
export function totalSavings(txs: SavingsTransaction[], goals: SavingsGoal[], currency: string): Cents {
  const alive = new Set(live(goals).map((g) => g.id));
  let t = 0;
  for (const g of alive) t += goalBalance(txs, g, currency);
  return t;
}
export function netSavingsIn(txs: SavingsTransaction[], currency: string, filter: (t: SavingsTransaction) => boolean): Cents {
  let s = 0;
  for (const t of live(txs)) if (t.currency === currency && filter(t)) s += txNetEffect(t);
  return s;
}
export function goalProgress(balance: Cents, target: Cents | null): number {
  if (!target || target <= 0) return 0;
  return Math.max(0, Math.round((balance * 1000) / target) / 10);
}

/** Projection: average net monthly contribution over the last 6 months with activity. */
export function projectCompletion(txs: SavingsTransaction[], goalId: ID, target: Cents | null, today: LocalDate): { avgMonthly: Cents; date: LocalDate | null } {
  const mine = live(txs).filter((t) => t.goalId === goalId || t.fromGoalId === goalId).filter((t) => t.type !== 'initial');
  const months = new Map<string, Cents>();
  for (const t of mine) months.set(monthKey(t.date), (months.get(monthKey(t.date)) ?? 0) + txEffect(t, goalId));
  const keys = [...months.keys()].sort().slice(-6);
  if (!keys.length) return { avgMonthly: 0, date: null };
  const first = keys[0] + '-01';
  const span = Math.max(1, Math.round(diffDays(first, today) / 30.44) + (diffDays(first, today) < 30 ? 1 : 0));
  const total = keys.reduce((s, k) => s + (months.get(k) ?? 0), 0);
  const avg = Math.round(total / Math.min(6, span));
  const bal = goalBalance(txs, goalId);
  if (!target || avg <= 0) return { avgMonthly: avg, date: null };
  if (bal >= target) return { avgMonthly: avg, date: today };
  const monthsNeeded = Math.ceil((target - bal) / avg);
  return { avgMonthly: avg, date: addMonths(today, monthsNeeded) };
}

// ---------------- Wallets ("Money left") ----------------

export interface WalletCtx {
  wallets: PaymentMethod[];
  expenses: Expense[];
  walletTx: WalletTx[];
  savingsTx: SavingsTransaction[];
  defaultWalletId: ID | null;
  currency: string;
}

export const tracksBalance = (w: PaymentMethod) => w.tracksBalance ?? !NON_BALANCE_METHODS.includes(w.name);

/** The wallet an expense with no "Paid from" is charged to: the chosen default, else Cash, else the first tracked wallet. */
export function resolveDefaultWallet(wallets: PaymentMethod[], preferred: ID | null): ID | null {
  const live = wallets.filter((w) => !w.deletedAt);
  if (preferred && live.some((w) => w.id === preferred)) return preferred;
  return live.find((w) => w.name === 'Cash')?.id ?? live.find(tracksBalance)?.id ?? null;
}

/** Events after a balance check-in count on top of it. Same-day ties are ordered by when they were recorded. */
const after = (ev: { date: LocalDate; createdAt: number }, cut: { date: LocalDate; createdAt: number } | null) =>
  !cut || ev.date > cut.date || (ev.date === cut.date && ev.createdAt > cut.createdAt);

export function lastSet(walletTx: WalletTx[], walletId: ID, currency: string): WalletTx | null {
  let best: WalletTx | null = null;
  for (const t of live(walletTx)) {
    if (t.type !== 'set' || t.walletId !== walletId || t.currency !== currency) continue;
    if (!best || t.date > best.date || (t.date === best.date && t.createdAt > best.createdAt)) best = t;
  }
  return best;
}

export function walletBalance(walletId: ID, c: WalletCtx): Cents {
  const def = resolveDefaultWallet(c.wallets, c.defaultWalletId);
  const cut = lastSet(c.walletTx, walletId, c.currency);
  let b = cut?.amount ?? 0;
  for (const t of live(c.walletTx)) {
    if (t.currency !== c.currency || t.type === 'set' || !after(t, cut)) continue;
    if (t.type === 'income' && t.walletId === walletId) b += t.amount;
    if (t.type === 'transfer') { if (t.walletId === walletId) b += t.amount; if (t.fromWalletId === walletId) b -= t.amount; }
  }
  for (const e of live(c.expenses)) {
    if (e.currency !== c.currency || !after(e, cut)) continue;
    if ((e.paymentMethodId ?? def) === walletId) b -= e.amount;
  }
  for (const s of live(c.savingsTx)) {
    if (s.currency !== c.currency || !s.walletId || s.walletId !== walletId || !after(s, cut)) continue;
    if (s.type === 'deposit' || s.type === 'initial') b -= s.amount;
    if (s.type === 'withdrawal') b += s.amount;
  }
  return b;
}

/** Total money on hand across wallets that track a balance. */
export function moneyLeft(c: WalletCtx): Cents {
  let t = 0;
  for (const w of live(c.wallets)) if (tracksBalance(w)) t += walletBalance(w.id, c);
  return t;
}

/** Has the user told Bor/d how much money they have (or logged any money coming in)? */
export const walletsStarted = (walletTx: WalletTx[]) => live(walletTx).length > 0;

export function incomeTotal(walletTx: WalletTx[], currency: string, filter?: (t: { date: LocalDate }) => boolean): Cents {
  let s = 0;
  for (const t of live(walletTx)) if (t.type === 'income' && t.currency === currency && (!filter || filter(t))) s += t.amount;
  return s;
}

// ---------------- Paid work ----------------
/** Unpaid amounts across workspaces with a payout link (what you're still owed). */
export function pendingPay(tasks: { workspaceId: ID; props: Record<string, unknown>; deletedAt: number | null; archived: boolean }[],
  workspaces: { id: ID; payout?: { amountPropId: ID; paidPropId: ID } | null; deletedAt: number | null; archived: boolean }[], onlyWorkspace?: ID): Cents {
  let t = 0;
  for (const ws of workspaces) {
    if (!ws.payout || ws.deletedAt || ws.archived || (onlyWorkspace && ws.id !== onlyWorkspace)) continue;
    for (const k of tasks) {
      if (k.workspaceId !== ws.id || k.deletedAt || k.archived || k.props[ws.payout.paidPropId]) continue;
      const a = k.props[ws.payout.amountPropId];
      if (typeof a === 'number' && Number.isSafeInteger(a) && a > 0) t += a;
    }
  }
  return t;
}
