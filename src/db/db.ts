import Dexie, { type Table } from 'dexie';
import type {
  Attachment, Budget, CustomProperty, Expense, ExpenseCategory, ExpenseTemplate, OutboxEntry,
  PaymentMethod, SavedView, SavingsGoal, SavingsTransaction, Settings, SyncMetadata, Task,
  TaskCategory, WalletTx, Workspace,
} from './types';

export const SCHEMA_VERSION = 2;
const DEMO_KEY = 'bord.demo';

export function isDemo(): boolean {
  try { return localStorage.getItem(DEMO_KEY) === '1'; } catch { return false; }
}
export function setDemo(on: boolean) {
  try { on ? localStorage.setItem(DEMO_KEY, '1') : localStorage.removeItem(DEMO_KEY); } catch { /* ignore */ }
}

export class BordDB extends Dexie {
  expenses!: Table<Expense, string>;
  templates!: Table<ExpenseTemplate, string>;
  expenseCategories!: Table<ExpenseCategory, string>;
  paymentMethods!: Table<PaymentMethod, string>;
  budgets!: Table<Budget, string>;
  workspaces!: Table<Workspace, string>;
  tasks!: Table<Task, string>;
  taskCategories!: Table<TaskCategory, string>;
  customProperties!: Table<CustomProperty, string>;
  savedViews!: Table<SavedView, string>;
  savingsGoals!: Table<SavingsGoal, string>;
  savingsTx!: Table<SavingsTransaction, string>;
  walletTx!: Table<WalletTx, string>;
  attachments!: Table<Attachment, string>;
  settings!: Table<Settings, string>;
  outbox!: Table<OutboxEntry, string>;
  syncMeta!: Table<SyncMetadata, string>;

  constructor(name: string) {
    super(name);
    // Schema v1. Future migrations: add this.version(2).stores({...}).upgrade(tx => ...)
    this.version(1).stores({
      expenses: 'id, date, categoryId, templateId, updatedAt',
      templates: 'id, order, updatedAt',
      expenseCategories: 'id, order, updatedAt',
      paymentMethods: 'id, order, updatedAt',
      budgets: 'id, updatedAt',
      workspaces: 'id, order, updatedAt',
      tasks: 'id, workspaceId, date, updatedAt',
      taskCategories: 'id, workspaceId, updatedAt',
      customProperties: 'id, workspaceId, updatedAt',
      savedViews: 'id, workspaceId, updatedAt',
      savingsGoals: 'id, order, updatedAt',
      savingsTx: 'id, goalId, fromGoalId, date, updatedAt',
      attachments: 'id, updatedAt',
      settings: 'id',
      outbox: 'key',
      syncMeta: 'id',
    });
    // v2: wallets — money coming in, balance check-ins, transfers. Existing data is untouched.
    this.version(2).stores({ walletTx: 'id, walletId, fromWalletId, date, updatedAt' });
  }
}

export const db = new BordDB(isDemo() ? 'bord-demo' : 'bord');

/** Tables whose records are synced and included in backups (attachments: backup only). */
export const DATA_TABLES = [
  'expenses', 'templates', 'expenseCategories', 'paymentMethods', 'budgets', 'workspaces', 'tasks',
  'taskCategories', 'customProperties', 'savedViews', 'savingsGoals', 'savingsTx', 'settings', 'walletTx',
] as const;
export type DataTable = (typeof DATA_TABLES)[number];
