import { db } from './db';
import { base, bulkPut, put } from './repo';
import type {
  CustomProperty, DashboardWidget, ExpenseCategory, ExpenseTemplate, PaymentMethod, TaskCategory, UserPreferences, UserProfile, Workspace,
} from './types';

export const DEFAULT_ACCENT = '#E53935';
export const DEFAULT_INCOME_SOURCES = ['Allowance', 'Salary', 'Freelance', 'Gift', 'Refund', 'Other'];
/** Payment methods that are debt or unknown don't count toward "Money left" unless switched on. */
export const NON_BALANCE_METHODS = ['Credit Card', 'Other'];

export const DEFAULT_DASHBOARD: DashboardWidget[] = [
  { id: 'summary', visible: true, size: 'full' },
  { id: 'deadlines', visible: true, size: 'half' },
  { id: 'recentExpenses', visible: true, size: 'half' },
  { id: 'templates', visible: true, size: 'full' },
  { id: 'goals', visible: true, size: 'half' },
  { id: 'budget', visible: false, size: 'half' },
];

export function defaultPrefs(): UserPreferences {
  return {
    ...base('prefs'), id: 'prefs', createdAt: 0, updatedAt: 0,
    theme: 'dark', accent: DEFAULT_ACCENT, fontSize: 'md', density: 'comfortable', reducedMotion: false,
    sidebarCollapsed: false, landing: 'home', defaultWorkspaceId: null,
    currency: 'PHP', locale: 'en-PH', timezone: 'Asia/Manila', dateFormat: 'medium', timeFormat: '12h',
    showBudgets: false, defaultWalletId: null, incomeSources: [...DEFAULT_INCOME_SOURCES], dashboard: DEFAULT_DASHBOARD, homeGoalIds: [], homeWorkspaceIds: [],
    expenseColumns: { hidden: [], widths: {} },
    notifications: { deadlines: false, overdue: false, recurring: false, budget: false, savings: false, savingsDay: 15 },
  };
}
export function defaultProfile(): UserProfile {
  return { ...base('profile'), id: 'profile', createdAt: 0, updatedAt: 0, displayName: '', avatar: null, greeting: true };
}

const EXPENSE_CATS: [string, string, string][] = [
  ['Transportation', '#3B82F6', 'car'], ['Food and Drinks', '#F97316', 'utensils'], ['School', '#8B5CF6', 'school'],
  ['Work', '#14B8A6', 'briefcase'], ['Shopping', '#EC4899', 'bag'], ['Subscriptions', '#EAB308', 'repeat'],
  ['Entertainment', '#A855F7', 'film'], ['Bills', '#EF4444', 'receipt'], ['Health', '#22C55E', 'heart'], ['Other', '#A3A3A3', 'circle'],
];
const PAYMENT_METHODS = ['Cash', 'GCash', 'Maya', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Other'];

export const TASK_PRESETS: Record<string, [string, string][]> = {
  School: [['Project', '#3B82F6'], ['Assignment', '#8B5CF6'], ['Quiz', '#EAB308'], ['Exam', '#E53935'], ['Activity', '#22C55E'], ['Group Work', '#14B8A6']],
  Work: [['Video Editing', '#E53935'], ['Client Revision', '#F97316'], ['Meeting', '#3B82F6'], ['Deliverable', '#22C55E'], ['Administrative', '#A3A3A3']],
  Personal: [['Errand', '#3B82F6'], ['Home', '#22C55E'], ['Health', '#EC4899'], ['Other', '#A3A3A3']],
  'Video Tracker': [],
  Blank: [],
};
export const VIDEO_STATUSES = ['Not started', 'Waiting Revision', 'Done'];
export const DEFAULT_STATUSES = ['Not started', 'In progress', 'Done'];

/** First-run setup: only configuration (categories, methods, one workspace). No fictional records. */
export async function ensureDefaults() {
  const seeded = await db.settings.get('prefs');
  if (seeded) return;
  await db.transaction('rw', db.tables, async () => {
    await put('settings', { ...defaultPrefs(), createdAt: Date.now() });
    await put('settings', { ...defaultProfile(), createdAt: Date.now() });
    await bulkPut<ExpenseCategory>('expenseCategories', EXPENSE_CATS.map(([name, color, icon], i) => ({ ...base(), name, color, icon, order: i })));
    await bulkPut<PaymentMethod>('paymentMethods', PAYMENT_METHODS.map((name, i) => ({ ...base(), name, order: i, tracksBalance: !NON_BALANCE_METHODS.includes(name) })));
    await createWorkspace('Personal', 'Personal', 0);
  });
}

export async function createWorkspace(name: string, preset: keyof typeof TASK_PRESETS | string, order: number): Promise<Workspace> {
  const ws: Workspace = {
    ...base(), name, icon: 'folder', order, archived: false, statuses: [...DEFAULT_STATUSES],
    layout: null, sort: { key: 'date', dir: 'asc' }, hiddenColumns: ['priority'],
  };
  if (preset === 'Video Tracker') await setupVideoTracker(ws);
  else await put('workspaces', ws);
  const cats = TASK_PRESETS[preset] ?? [];
  await bulkPut<TaskCategory>('taskCategories', cats.map(([n, color], i) => ({ ...base(), workspaceId: ws.id, name: n, color, order: i })));
  return ws;
}

export const STARTER_TEMPLATES: { name: string; amount: number; cat: string; icon: string }[] = [
  { name: 'Trike', amount: 8000, cat: 'Transportation', icon: 'bike' },
  { name: 'Lunch', amount: 12000, cat: 'Food and Drinks', icon: 'utensils' },
  { name: 'Coffee', amount: 5500, cat: 'Food and Drinks', icon: 'coffee' },
  { name: 'Mobile Load', amount: 5000, cat: 'Bills', icon: 'phone' },
  { name: 'Jeepney', amount: 1500, cat: 'Transportation', icon: 'bus' },
];
export async function addStarterTemplates() {
  const cats = await db.expenseCategories.toArray();
  const cash = (await db.paymentMethods.toArray()).find((p) => p.name === 'Cash' && !p.deletedAt);
  const existing = (await db.templates.toArray()).filter((t) => !t.deletedAt).length;
  await bulkPut<ExpenseTemplate>('templates', STARTER_TEMPLATES.map((t, i) => {
    const c = cats.find((x) => x.name === t.cat && !x.deletedAt);
    return {
      ...base(), name: t.name, amount: t.amount, categoryId: c?.id ?? null, icon: t.icon, color: c?.color ?? '#A3A3A3',
      paymentMethodId: cash?.id ?? null, notes: '', favorite: i < 3, variable: false, order: existing + i, archived: false,
    };
  }));
}

/** Video Tracker preset: Price (money), Date started, Paid; ticking Paid sends the price to GoTyme as Salary. */
async function setupVideoTracker(ws: Workspace) {
  const methods = (await db.paymentMethods.toArray()).filter((m) => !m.deletedAt);
  let wallet = methods.find((m) => m.name.toLowerCase().replace(/\s+/g, '') === 'gotyme');
  if (!wallet) wallet = await put<PaymentMethod>('paymentMethods', { ...base(), name: 'GoTyme', order: methods.length, tracksBalance: true });
  const price: CustomProperty = { ...base(), workspaceId: ws.id, name: 'Price', type: 'money', options: [], order: 0, hidden: false };
  const started: CustomProperty = { ...base(), workspaceId: ws.id, name: 'Date started', type: 'date', options: [], order: 1, hidden: false };
  const paid: CustomProperty = { ...base(), workspaceId: ws.id, name: 'Paid', type: 'checkbox', options: [], order: 2, hidden: false };
  await bulkPut<CustomProperty>('customProperties', [price, started, paid]);
  await put<Workspace>('workspaces', {
    ...ws, icon: 'film', statuses: [...VIDEO_STATUSES], hiddenColumns: ['priority', 'date', 'category'],
    sort: { key: started.id, dir: 'asc' },
    payout: { amountPropId: price.id, paidPropId: paid.id, walletId: wallet.id, source: 'Salary' },
  });
}
