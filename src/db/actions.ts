// Domain operations shared by UI, command palette and tests.
import { db } from './db';
import { base, patch, put, remove } from './repo';
import { defaultPrefs } from './defaults';
import type { Expense, ExpenseTemplate, ID, SavingsTransaction, Task, UserPreferences, WalletTx, Workspace } from './types';
import { addDays, addMonths, nowTimeIn, todayIn } from '../lib/dates';
import { uid } from '../lib/util';

export async function getPrefs(): Promise<UserPreferences> {
  const p = (await db.settings.get('prefs')) as UserPreferences | undefined;
  return p ? { ...defaultPrefs(), ...p } : defaultPrefs();
}

export async function addExpense(e: Partial<Expense> & { name: string; amount: number }): Promise<Expense> {
  const p = await getPrefs();
  const rec: Expense = {
    ...base(e.id), categoryId: null, paymentMethodId: null, notes: '', attachmentId: null, templateId: null,
    date: todayIn(p.timezone), time: nowTimeIn(p.timezone), currency: p.currency, ...e,
  } as Expense;
  // Idempotency: if a record with this id already exists (network/UI retry), don't create another.
  const existing = await db.expenses.get(rec.id);
  if (existing) return existing;
  return put('expenses', rec);
}

/**
 * Record a transaction from a template. `clickId` must be unique per intentional click;
 * retries of the same click reuse it, so they can never double-record.
 */
export async function recordTemplate(t: ExpenseTemplate, clickId: string = uid(), amount?: number): Promise<Expense> {
  return addExpense({
    id: clickId, name: t.name, amount: amount ?? t.amount, categoryId: t.categoryId,
    paymentMethodId: t.paymentMethodId, notes: t.notes, templateId: t.id,
  });
}

export async function setTaskDone(task: Task, done: boolean, statuses?: string[]): Promise<void> {
  const st = statuses ?? (await db.workspaces.get(task.workspaceId))?.statuses ?? [];
  const doneStatus = st[st.length - 1] ?? null;
  await patch<Task>('tasks', task.id, {
    done, completedAt: done ? Date.now() : null,
    status: done ? doneStatus : task.status === doneStatus ? (st[0] ?? null) : task.status,
  });
  if (done && task.recurrence !== 'none' && task.date) {
    const next = task.recurrence === 'daily' ? addDays(task.date, 1) : task.recurrence === 'weekly' ? addDays(task.date, 7) : addMonths(task.date, 1);
    const dupe = (await db.tasks.where('workspaceId').equals(task.workspaceId).toArray())
      .find((x) => !x.deletedAt && x.name === task.name && x.date === next);
    if (!dupe) {
      await put<Task>('tasks', {
        ...task, ...base(), done: false, completedAt: null, date: next, status: st[0] ?? null,
        subtasks: task.subtasks.map((s) => ({ ...s, id: uid(), done: false })),
      });
    }
  }
}

/** Keep checkbox and status consistent when status changes. */
export async function setTaskStatus(task: Task, status: string | null, statuses: string[]): Promise<void> {
  const doneStatus = statuses[statuses.length - 1];
  const done = status === doneStatus;
  if (done !== task.done) await setTaskDone({ ...task }, done, statuses);
  await patch<Task>('tasks', task.id, { status });
}

export function newTask(workspaceId: ID, fields: Partial<Task> = {}): Task {
  return {
    ...base(), workspaceId, name: '', done: false, completedAt: null, date: null, time: null, categoryId: null,
    status: null, priority: 0, notes: '', subtasks: [], recurrence: 'none', reminderMinutes: null,
    attachmentIds: [], archived: false, order: Date.now(), props: {}, ...fields,
  };
}

export async function addSavingsTx(tx: Omit<SavingsTransaction, keyof ReturnType<typeof base> | 'currency'> & { id?: string; currency?: string }): Promise<SavingsTransaction> {
  if (!(tx.amount > 0)) throw new Error('Amount must be greater than zero');
  if (tx.type === 'transfer' && (!tx.fromGoalId || tx.fromGoalId === tx.goalId)) throw new Error('Choose two different goals');
  const p = await getPrefs();
  return put<SavingsTransaction>('savingsTx', { ...base(tx.id), currency: tx.currency ?? p.currency, ...tx } as SavingsTransaction);
}

export async function deleteGoal(id: ID) {
  const txs = (await db.savingsTx.toArray()).filter((t) => !t.deletedAt && (t.goalId === id || t.fromGoalId === id));
  await remove('savingsTx', txs.map((t) => t.id));
  await remove('savingsGoals', id);
}

export async function deleteWorkspace(id: ID) {
  const tasks = await db.tasks.where('workspaceId').equals(id).toArray();
  await remove('tasks', tasks.map((t) => t.id));
  for (const tn of ['taskCategories', 'customProperties', 'savedViews'] as const) {
    const rows = await db.table(tn).where('workspaceId').equals(id).toArray();
    await remove(tn, rows.map((r: { id: string }) => r.id));
  }
  await remove('workspaces', id);
}

// ---------------- Wallets ----------------

async function walletBase(fields: Partial<WalletTx>): Promise<WalletTx> {
  const p = await getPrefs();
  return {
    ...base(), type: 'income', walletId: '', fromWalletId: null, amount: 0, currency: p.currency,
    date: todayIn(p.timezone), time: nowTimeIn(p.timezone), source: '', notes: '', ...fields,
  } as WalletTx;
}
/** "I have ₱X in this wallet right now." Later activity counts on top of it. */
export async function setWalletBalance(walletId: ID, amount: number, notes = '') {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Enter a valid amount');
  return put<WalletTx>('walletTx', await walletBase({ type: 'set', walletId, amount, notes }));
}
export async function addIncome(f: { walletId: ID; amount: number; source: string; date?: string; notes?: string }) {
  if (!(f.amount > 0)) throw new Error('Amount must be greater than zero');
  return put<WalletTx>('walletTx', await walletBase({ type: 'income', walletId: f.walletId, amount: f.amount, source: f.source, notes: f.notes ?? '', ...(f.date ? { date: f.date } : {}) }));
}
export async function transferWallets(fromWalletId: ID, toWalletId: ID, amount: number, notes = '') {
  if (!(amount > 0)) throw new Error('Amount must be greater than zero');
  if (fromWalletId === toWalletId) throw new Error('Choose two different wallets');
  return put<WalletTx>('walletTx', await walletBase({ type: 'transfer', walletId: toWalletId, fromWalletId, amount, notes }));
}

// ---------------- Paid work → wallet ----------------
export const payIncomeId = (taskId: ID) => `pay:${taskId}`;
export type PayoutResult = { status: 'paid' | 'unpaid' | 'no-amount' | 'none'; amount?: number; walletId?: ID };

/**
 * Bring the linked income record in line with the task: Paid + amount → one income
 * (`pay:<taskId>`, idempotent across clicks and devices); not paid → that income removed.
 */
export async function syncTaskPayout(task: Task, ws: Workspace): Promise<PayoutResult> {
  const po = ws.payout;
  if (!po) return { status: 'none' };
  const paid = !!task.props[po.paidPropId];
  const raw = task.props[po.amountPropId];
  const amount = typeof raw === 'number' ? raw : Number(raw ?? 0);
  const id = payIncomeId(task.id);
  const existing = await db.walletTx.get(id);
  if (paid && Number.isSafeInteger(amount) && amount > 0) {
    const live = existing && !existing.deletedAt;
    if (live && existing.amount === amount && existing.walletId === po.walletId && existing.notes === task.name && existing.source === po.source) {
      return { status: 'paid', amount, walletId: po.walletId };
    }
    const p = await getPrefs();
    const now = Date.now();
    await put<WalletTx>('walletTx', {
      id, createdAt: live ? existing.createdAt : now, updatedAt: now, deletedAt: null,
      type: 'income', walletId: po.walletId, fromWalletId: null, amount,
      currency: live ? existing.currency : p.currency,
      date: live ? existing.date : todayIn(p.timezone), time: live ? existing.time : nowTimeIn(p.timezone),
      source: po.source, notes: task.name, taskId: task.id,
    });
    return { status: 'paid', amount, walletId: po.walletId };
  }
  if (existing && !existing.deletedAt) await remove('walletTx', id);
  return { status: paid ? 'no-amount' : 'unpaid' };
}

/** Set a custom property; keeps the payout income in sync when the paid/amount property changes. */
export async function setTaskProp(task: Task, ws: Workspace | undefined, propId: ID, value: Task['props'][string]): Promise<PayoutResult> {
  const updated = await patch<Task>('tasks', task.id, { props: { ...task.props, [propId]: value } });
  if (!updated || !ws?.payout || (propId !== ws.payout.paidPropId && propId !== ws.payout.amountPropId)) return { status: 'none' };
  return syncTaskPayout(updated, ws);
}
