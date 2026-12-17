import { createBackup } from '../db/backup';
import { db, setDemo } from '../db/db';
import { base, bulkPut } from '../db/repo';
import { addStarterTemplates, createWorkspace } from '../db/defaults';
import { addSavingsTx, getPrefs, newTask } from '../db/actions';
import type { Expense, SavingsGoal } from '../db/types';
import { addDays, todayIn } from '../lib/dates';
import { download } from '../lib/util';
import { toast } from '../state/ui';

export async function exportBackupFile(label = 'backup') {
  const b = await createBackup();
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  download(`bord-${label}-${stamp}.json`, JSON.stringify(b), 'application/json');
  toast(label === 'backup' ? 'Backup exported' : 'Recovery backup downloaded');
}

/** Fills the isolated demo database ('bord-demo') with sample records. Never touches real data. */
export async function seedDemo() {
  const p = await getPrefs();
  const today = todayIn(p.timezone);
  if ((await db.expenses.count()) > 0) return;
  await addStarterTemplates();
  const cats = await db.expenseCategories.toArray();
  const cat = (n: string) => cats.find((c) => c.name === n)?.id ?? null;
  const sample: [string, number, string, number][] = [
    ['Trike', 8000, 'Transportation', 0], ['Lunch', 12000, 'Food and Drinks', 0], ['Coffee', 5500, 'Food and Drinks', 1],
    ['Printing', 3500, 'School', 1], ['Jeepney', 1500, 'Transportation', 2], ['Spotify', 6900, 'Subscriptions', 5], ['Groceries', 84250, 'Shopping', 9],
    ['Lunch', 13500, 'Food and Drinks', 12], ['Load', 5000, 'Bills', 20], ['Movie', 35000, 'Entertainment', 34], ['Lunch', 11000, 'Food and Drinks', 40],
  ];
  await bulkPut<Expense>('expenses', sample.map(([name, amount, c, ago]) => ({
    ...base(), name, amount, currency: p.currency, categoryId: cat(c), date: addDays(today, -ago), time: '12:00', paymentMethodId: null, notes: '', attachmentId: null, templateId: null,
  })));
  const school = await createWorkspace('School', 'School', 1);
  const work = await createWorkspace('Work', 'Work', 2);
  const scats = await db.taskCategories.where('workspaceId').equals(school.id).toArray();
  const wcats = await db.taskCategories.where('workspaceId').equals(work.id).toArray();
  await bulkPut('tasks', [
    newTask(school.id, { name: 'Research paper draft', date: addDays(today, 2), categoryId: scats.find((c) => c.name === 'Assignment')?.id ?? null, status: 'In progress' }),
    newTask(school.id, { name: 'Midterm exam review', date: addDays(today, 6), categoryId: scats.find((c) => c.name === 'Exam')?.id ?? null, status: 'Not started' }),
    newTask(school.id, { name: 'Group presentation slides', categoryId: scats.find((c) => c.name === 'Group Work')?.id ?? null, status: 'Not started' }),
    newTask(work.id, { name: 'Client revision v2', date: addDays(today, 1), categoryId: wcats.find((c) => c.name === 'Client Revision')?.id ?? null, status: 'In progress' }),
    newTask(work.id, { name: 'Send invoice', date: addDays(today, -1), categoryId: wcats.find((c) => c.name === 'Administrative')?.id ?? null, status: 'Not started' }),
  ]);
  const goals: SavingsGoal[] = [
    { ...base(), name: 'Emergency Fund', target: 3000000, targetDate: null, description: '', icon: 'shield', color: '#22C55E', order: 0, archived: false },
    { ...base(), name: 'Camera Equipment', target: 4500000, targetDate: null, description: '', icon: 'camera', color: '#E53935', order: 1, archived: false },
  ];
  await bulkPut('savingsGoals', goals);
  await addSavingsTx({ type: 'initial', goalId: goals[0].id, fromGoalId: null, amount: 1000000, date: addDays(today, -60), notes: '' });
  await addSavingsTx({ type: 'deposit', goalId: goals[1].id, fromGoalId: null, amount: 500000, date: addDays(today, -30), notes: '' });
  await addSavingsTx({ type: 'deposit', goalId: goals[1].id, fromGoalId: null, amount: 250000, date: addDays(today, -3), notes: '' });
}

export function enterDemo() { setDemo(true); sessionStorage.setItem('bord.seedDemo', '1'); location.reload(); }
export function exitDemo() { setDemo(false); location.reload(); }
