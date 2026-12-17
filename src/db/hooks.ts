import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from './db';
import { defaultPrefs, defaultProfile } from './defaults';
import type {
  Budget, CustomProperty, Expense, ExpenseCategory, ExpenseTemplate, PaymentMethod, SavedView, SavingsGoal,
  SavingsTransaction, Task, TaskCategory, UserPreferences, UserProfile, Workspace,
} from './types';
import { patch } from './repo';
import { formatMoney } from '../lib/money';
import { fmtDate, fmtTime, todayIn } from '../lib/dates';

const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;
const live = <T extends { deletedAt: number | null }>(xs: T[] | undefined) => (xs ?? []).filter((x) => !x.deletedAt);

export function usePrefs(): UserPreferences {
  const p = useLiveQuery(() => db.settings.get('prefs'), []) as UserPreferences | undefined;
  return p ? { ...defaultPrefs(), ...p } : defaultPrefs();
}
export function useProfile(): UserProfile {
  const p = useLiveQuery(() => db.settings.get('profile'), []) as UserProfile | undefined;
  return p ?? defaultProfile();
}
export const setPrefs = (c: Partial<UserPreferences>) => patch<UserPreferences>('settings', 'prefs', c);
export const setProfile = (c: Partial<UserProfile>) => patch<UserProfile>('settings', 'profile', c);

export const useExpenses = () => live(useLiveQuery(() => db.expenses.toArray(), []));
export const useTemplates = () => live(useLiveQuery(() => db.templates.toArray(), [])).sort(byOrder);
export const useExpenseCategories = () => live(useLiveQuery(() => db.expenseCategories.toArray(), [])).sort(byOrder);
export const usePaymentMethods = () => live(useLiveQuery(() => db.paymentMethods.toArray(), [])).sort(byOrder);
export const useBudgets = () => live(useLiveQuery(() => db.budgets.toArray(), [])) as Budget[];
export const useWorkspaces = () => live(useLiveQuery(() => db.workspaces.toArray(), [])).sort(byOrder) as Workspace[];
export const useTasks = () => live(useLiveQuery(() => db.tasks.toArray(), [])) as Task[];
export const useTaskCategories = () => live(useLiveQuery(() => db.taskCategories.toArray(), [])).sort(byOrder) as TaskCategory[];
export const useCustomProps = () => live(useLiveQuery(() => db.customProperties.toArray(), [])).sort(byOrder) as CustomProperty[];
export const useSavedViews = () => live(useLiveQuery(() => db.savedViews.toArray(), [])) as SavedView[];
export const useGoals = () => live(useLiveQuery(() => db.savingsGoals.toArray(), [])).sort(byOrder) as SavingsGoal[];
export const useSavingsTx = () => live(useLiveQuery(() => db.savingsTx.toArray(), [])) as SavingsTransaction[];

export type { Expense, ExpenseTemplate, ExpenseCategory, PaymentMethod };

/** Formatting helpers bound to the user's regional preferences. */
export function useFmt() {
  const p = usePrefs();
  return {
    prefs: p,
    money: (c: number, opts?: { sign?: boolean; compact?: boolean; currency?: string }) => formatMoney(c, opts?.currency ?? p.currency, p.locale, opts),
    date: (d: string | null, weekday = false) => fmtDate(d, p.dateFormat, p.locale, weekday),
    time: (t: string | null) => fmtTime(t, p.timeFormat),
    today: todayIn(p.timezone),
  };
}

export function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f); f();
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return m;
}
export const useIsMobile = () => useMedia('(max-width: 767px)');

/** Re-render at local midnight so "today" stays correct in long-lived sessions. */
export function useTick(ms = 60000) {
  const [, set] = useState(0);
  useEffect(() => { const i = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(i); }, [ms]);
}
