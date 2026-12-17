import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/db';
import { ensureDefaults, createWorkspace } from '../src/db/defaults';
import { base, put, patch, remove, all } from '../src/db/repo';
import { addExpense, addSavingsTx, getPrefs, newTask, recordTemplate, setTaskDone, setTaskStatus } from '../src/db/actions';
import { applyImport, createBackup, parseBackup, BackupError, wipeAll, previewImport } from '../src/db/backup';
import { goalBalance, goalProgress, inMonth, onDay, totalExpenses, totalSavings, netSavingsIn } from '../src/lib/calc';
import { parseMoney, formatMoney } from '../src/lib/money';
import { todayIn } from '../src/lib/dates';
import { parseCSV, toCSV } from '../src/lib/csv';
import type { CustomProperty, Expense, ExpenseTemplate, SavingsGoal, SavingsTransaction, Task, UserPreferences } from '../src/db/types';

const expenses = () => all<Expense>('expenses');
const txs = () => all<SavingsTransaction>('savingsTx');

beforeEach(async () => {
  await wipeAll();
  await ensureDefaults();
});

describe('money', () => {
  it('parses decimal amounts into centavos without float error', () => {
    expect(parseMoney('12.50')).toBe(1250);
    expect(parseMoney('₱1,200')).toBe(120000);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('80')).toBe(8000);
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('1.234')).toBeNull();
    expect(formatMoney(1250, 'PHP', 'en-PH')).toContain('12.50');
    // 0.1 + 0.2 problem avoided
    expect(parseMoney('0.1')! + parseMoney('0.2')!).toBe(30);
  });
});

describe('Expenses acceptance', () => {
  it('template clicks, undo, template edits, persistence and period totals', async () => {
    const p = await getPrefs();
    const today = todayIn(p.timezone);
    const cat = (await db.expenseCategories.toArray()).find((c) => c.name === 'Transportation')!;
    const tpl: ExpenseTemplate = await put('templates', {
      ...base(), name: 'Trike', amount: 8000, categoryId: cat.id, icon: 'bike', color: '#fff', paymentMethodId: null, notes: '',
      favorite: true, variable: false, order: 0, archived: false,
    });
    const before = totalExpenses(await expenses(), 'PHP', onDay(today));
    // 1-3: two clicks => two separate transactions
    const e1 = await recordTemplate(tpl, 'click-1');
    const e2 = await recordTemplate(tpl, 'click-2');
    expect(e1.id).not.toBe(e2.id);
    expect((await expenses()).filter((e) => e.templateId === tpl.id)).toHaveLength(2);
    // retrying the SAME click does not double-record
    await recordTemplate(tpl, 'click-2');
    expect((await expenses()).filter((e) => e.templateId === tpl.id)).toHaveLength(2);
    // 4: daily total +160
    expect(totalExpenses(await expenses(), 'PHP', onDay(today)) - before).toBe(16000);
    // 5-6: undo most recent => -80
    await remove('expenses', e2.id);
    expect(totalExpenses(await expenses(), 'PHP', onDay(today)) - before).toBe(8000);
    // 7-8: edit template => history unchanged
    await patch<ExpenseTemplate>('templates', tpl.id, { amount: 10000 });
    expect((await db.expenses.get(e1.id))!.amount).toBe(8000);
    // 9: persistence — reopen the database
    db.close(); await db.open();
    expect((await expenses()).find((e) => e.id === e1.id)?.amount).toBe(8000);
    // 10: totals by actual transaction date
    await addExpense({ name: 'Old lunch', amount: 12050, date: '2025-03-14' });
    await addExpense({ name: 'Mar dinner', amount: 20000, date: '2025-03-20' });
    const ex = await expenses();
    expect(totalExpenses(ex, 'PHP', onDay('2025-03-14'))).toBe(12050);
    expect(totalExpenses(ex, 'PHP', inMonth('2025-03'))).toBe(32050);
    expect(totalExpenses(ex, 'PHP')).toBe(8000 + 32050);
  });

  it('never mixes currencies in totals', async () => {
    await addExpense({ name: 'A', amount: 1000, date: '2026-01-01' });
    await addExpense({ name: 'B', amount: 500, date: '2026-01-01', currency: 'USD' });
    expect(totalExpenses(await expenses(), 'PHP')).toBe(1000);
  });
});

describe('Pendings acceptance', () => {
  it('views, completion/status consistency, custom properties, persistence', async () => {
    const ws = await createWorkspace('School', 'School', 1);
    const cat = (await db.taskCategories.where('workspaceId').equals(ws.id).toArray()).find((c) => c.name === 'Exam')!;
    const a = await put<Task>('tasks', newTask(ws.id, { name: 'Midterm', date: '2026-12-10', categoryId: cat.id, status: ws.statuses[0] }));
    const b = await put<Task>('tasks', newTask(ws.id, { name: 'Read chapter', status: ws.statuses[0] }));
    const view = async (tab: string) => {
      const ts = (await all<Task>('tasks')).filter((t) => t.workspaceId === ws.id && !t.archived);
      return ts.filter((t) => tab === 'all' || (tab === 'open' && !t.done) || (tab === 'done' && t.done) || (tab === 'unscheduled' && !t.done && !t.date)).map((t) => t.name).sort();
    };
    expect(await view('all')).toEqual(['Midterm', 'Read chapter']);
    expect(await view('unscheduled')).toEqual(['Read chapter']);
    expect(await view('open')).toEqual(['Midterm', 'Read chapter']);
    await setTaskDone(a, true);
    expect(await view('done')).toEqual(['Midterm']);
    expect((await db.tasks.get(a.id))!.status).toBe('Done');
    await setTaskDone((await db.tasks.get(a.id))!, false);
    expect(await view('open')).toEqual(['Midterm', 'Read chapter']);
    expect((await db.tasks.get(a.id))!.status).toBe('Not started');
    // status -> Done ticks the checkbox
    await setTaskStatus(b, 'Done', ws.statuses);
    expect((await db.tasks.get(b.id))!.done).toBe(true);
    // custom property
    const prop = await put<CustomProperty>('customProperties', { ...base(), workspaceId: ws.id, name: 'Room', type: 'text', options: [], order: 0, hidden: false });
    await patch<Task>('tasks', a.id, { props: { [prop.id]: 'B204' } });
    await patch<CustomProperty>('customProperties', prop.id, { name: 'Classroom' });
    db.close(); await db.open();
    expect((await db.customProperties.get(prop.id))!.name).toBe('Classroom');
    expect((await db.tasks.get(a.id))!.props[prop.id]).toBe('B204');
  });

  it('recurring tasks schedule the next occurrence once', async () => {
    const ws = await createWorkspace('Work', 'Work', 1);
    const t = await put<Task>('tasks', newTask(ws.id, { name: 'Weekly report', date: '2026-12-04', recurrence: 'weekly' }));
    await setTaskDone(t, true);
    await setTaskDone({ ...(await db.tasks.get(t.id))!, done: false }, false);
    await setTaskDone((await db.tasks.get(t.id))!, true);
    const next = (await all<Task>('tasks')).filter((x) => x.name === 'Weekly report' && x.date === '2026-12-11');
    expect(next).toHaveLength(1);
  });
});

describe('Savings acceptance', () => {
  it('progress, withdrawals, transfers and accounting rules', async () => {
    const g1 = await put<SavingsGoal>('savingsGoals', { ...base(), name: 'Camera', target: 1000000, targetDate: null, description: '', icon: 'camera', color: '#f00', order: 0, archived: false });
    const g2 = await put<SavingsGoal>('savingsGoals', { ...base(), name: 'Emergency', target: null, targetDate: null, description: '', icon: 'shield', color: '#0f0', order: 1, archived: false });
    const expBefore = totalExpenses(await expenses(), 'PHP');
    await addSavingsTx({ type: 'deposit', goalId: g1.id, fromGoalId: null, amount: 200000, date: '2026-12-01', notes: '' });
    expect(goalProgress(goalBalance(await txs(), g1.id), g1.target)).toBe(20);
    await addSavingsTx({ type: 'withdrawal', goalId: g1.id, fromGoalId: null, amount: 50000, date: '2026-12-01', notes: '' });
    expect(goalBalance(await txs(), g1.id)).toBe(150000);
    expect(goalProgress(goalBalance(await txs(), g1.id), g1.target)).toBe(15);
    const goals = await all<SavingsGoal>('savingsGoals');
    const totalBefore = totalSavings(await txs(), goals, 'PHP');
    await addSavingsTx({ type: 'transfer', goalId: g2.id, fromGoalId: g1.id, amount: 30000, date: '2026-12-01', notes: '' });
    expect(totalSavings(await txs(), goals, 'PHP')).toBe(totalBefore);
    expect(goalBalance(await txs(), g1.id)).toBe(120000);
    expect(goalBalance(await txs(), g2.id)).toBe(30000);
    expect(netSavingsIn(await txs(), 'PHP', () => true)).toBe(150000);
    // savings never inflate expenses
    expect(totalExpenses(await expenses(), 'PHP')).toBe(expBefore);
    await expect(addSavingsTx({ type: 'transfer', goalId: g1.id, fromGoalId: g1.id, amount: 1, date: '2026-12-01', notes: '' })).rejects.toThrow();
    // goals may exceed target
    await addSavingsTx({ type: 'deposit', goalId: g1.id, fromGoalId: null, amount: 2000000, date: '2026-12-02', notes: '' });
    expect(goalProgress(goalBalance(await txs(), g1.id), g1.target)).toBeGreaterThan(100);
  });
});

describe('Portability acceptance', () => {
  it('export → clean import → merge again without duplicates; corrupted files rejected', async () => {
    await addExpense({ name: 'Lunch', amount: 12000, date: '2026-11-30' });
    const ws = await createWorkspace('School', 'School', 1);
    await put<Task>('tasks', newTask(ws.id, { name: 'Essay' }));
    const g = await put<SavingsGoal>('savingsGoals', { ...base(), name: 'Laptop', target: 5000000, targetDate: null, description: '', icon: 'laptop', color: '#00f', order: 0, archived: false });
    await addSavingsTx({ type: 'deposit', goalId: g.id, fromGoalId: null, amount: 100000, date: '2026-11-30', notes: '' });
    await patch<UserPreferences>('settings', 'prefs', { accent: '#3B82F6' });
    const text = JSON.stringify(await createBackup(false));

    await wipeAll(); // clean instance
    expect(await db.expenses.count()).toBe(0);
    const b = parseBackup(text);
    await applyImport(b, 'merge');
    expect((await expenses()).map((e) => e.name)).toEqual(['Lunch']);
    expect((await all<Task>('tasks')).map((t) => t.name)).toEqual(['Essay']);
    expect(goalBalance(await txs(), g.id)).toBe(100000);
    expect((await getPrefs()).accent).toBe('#3B82F6');

    const counts = async () => [await db.expenses.count(), await db.tasks.count(), await db.savingsTx.count(), await db.workspaces.count()];
    const c1 = await counts();
    await applyImport(parseBackup(text), 'merge');
    expect(await counts()).toEqual(c1);
    const prev = await previewImport(parseBackup(text));
    expect(prev.every((s) => s.added === 0)).toBe(true);

    expect(() => parseBackup('{not json')).toThrow(BackupError);
    expect(() => parseBackup('{"format":"other"}')).toThrow(BackupError);
    const bad = JSON.parse(text); bad.tables.expenses[0].amount = 12.5;
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/invalid amount/);
    const bad2 = JSON.parse(text); delete bad2.tables.tasks[0].id;
    expect(() => parseBackup(JSON.stringify(bad2))).toThrow(BackupError);
  });

  it('CSV round-trips quotes, commas and newlines and guards formulas', () => {
    const csv = toCSV(['a', 'b'], [['x, "y"', 'line1\nline2'], ['=SUM(A1)', '-5']]);
    const rows = parseCSV(csv);
    expect(rows[1]).toEqual(['x, "y"', 'line1\nline2']);
    expect(rows[2][0]).toBe("'=SUM(A1)");
    expect(rows[2][1]).toBe('-5');
  });
});
