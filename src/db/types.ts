// Bor/d data models. All money is stored as integer minor units (centavos).
export type ID = string;
export type Cents = number;
/** Local calendar date, YYYY-MM-DD (kept separate from technical timestamps). */
export type LocalDate = string;

export interface Base {
  id: ID;
  createdAt: number;
  updatedAt: number;
  /** Tombstone for sync deletion propagation. */
  deletedAt: number | null;
}

export interface Expense extends Base {
  name: string;
  amount: Cents;
  currency: string;
  categoryId: ID | null;
  date: LocalDate;
  time: string | null; // HH:mm local
  paymentMethodId: ID | null;
  notes: string;
  attachmentId: ID | null;
  templateId: ID | null;
}

export interface ExpenseTemplate extends Base {
  name: string;
  amount: Cents;
  categoryId: ID | null;
  icon: string;
  color: string;
  paymentMethodId: ID | null;
  notes: string;
  favorite: boolean;
  variable: boolean;
  order: number;
  archived: boolean;
}

export interface ExpenseCategory extends Base {
  name: string;
  color: string;
  icon: string;
  order: number;
}

/** Payment methods double as wallets ("Paid from"). */
export interface PaymentMethod extends Base {
  name: string;
  order: number;
  /** Counts toward "Money left". Undefined = default by name (off for Credit Card / Other). */
  tracksBalance?: boolean;
}

export type WalletTxType = 'set' | 'income' | 'transfer';
/** Money coming in, balance check-ins ("I have ₱X now") and transfers between wallets. */
export interface WalletTx extends Base {
  type: WalletTxType;
  walletId: ID; // destination wallet (or the wallet being set)
  fromWalletId: ID | null; // transfer source
  amount: Cents; // set: the balance typed; income/transfer: positive amount
  currency: string;
  date: LocalDate;
  time: string | null;
  source: string; // income source, e.g. "Allowance"
  notes: string;
  /** Set when this income came from ticking "Paid" on a task (id is then `pay:<taskId>`). */
  taskId?: ID | null;
}

export interface Budget extends Base {
  scope: 'daily' | 'monthly';
  categoryId: ID | null; // null = overall
  amount: Cents;
}

export type TaskLayout = 'table' | 'list' | 'calendar' | 'kanban';
export type TaskTab = 'all' | 'open' | 'done' | 'unscheduled' | 'category';

export interface Workspace extends Base {
  name: string;
  icon: string;
  order: number;
  archived: boolean;
  statuses: string[];
  layout: TaskLayout | null; // null = device default (table desktop / list mobile)
  sort: { key: string; dir: 'asc' | 'desc' };
  hiddenColumns: string[];
  /** Optional "Paid → wallet" link: ticking the paid checkbox sends the amount to a wallet as income. */
  payout?: WorkspacePayout | null;
}

export interface WorkspacePayout {
  amountPropId: ID; // a 'money' property
  paidPropId: ID; // a 'checkbox' property
  walletId: ID; // destination wallet (payment method)
  source: string; // income source, e.g. "Salary"
}

export interface Subtask { id: ID; text: string; done: boolean }

export type CustomPropertyValue = string | number | boolean | string[] | null;

export interface Task extends Base {
  workspaceId: ID;
  name: string;
  done: boolean;
  completedAt: number | null;
  date: LocalDate | null;
  time: string | null;
  categoryId: ID | null;
  status: string | null;
  priority: 0 | 1 | 2 | 3;
  notes: string; // sanitized HTML
  subtasks: Subtask[];
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  reminderMinutes: number | null;
  attachmentIds: ID[];
  archived: boolean;
  order: number;
  props: Record<ID, CustomPropertyValue>;
}

export interface TaskCategory extends Base {
  workspaceId: ID;
  name: string;
  color: string;
  order: number;
}

export type PropType = 'text' | 'number' | 'money' | 'checkbox' | 'date' | 'select' | 'multiselect' | 'url';
export interface CustomProperty extends Base {
  workspaceId: ID;
  name: string;
  type: PropType;
  options: string[];
  order: number;
  hidden: boolean;
}

export interface SavedView extends Base {
  workspaceId: ID; // '__all' for consolidated
  name: string;
  tab: TaskTab;
  layout: TaskLayout;
  search: string;
  categoryId: ID | null;
}

export interface SavingsGoal extends Base {
  name: string;
  target: Cents | null;
  targetDate: LocalDate | null;
  description: string;
  icon: string;
  color: string;
  order: number;
  archived: boolean;
}

export type SavingsTxType = 'initial' | 'deposit' | 'withdrawal' | 'transfer';
export interface SavingsTransaction extends Base {
  type: SavingsTxType;
  goalId: ID; // destination (or the goal itself)
  fromGoalId: ID | null; // only for transfer
  amount: Cents; // always positive
  currency: string;
  date: LocalDate;
  notes: string;
  /** Wallet the money came from (deposit) or went to (withdrawal). Absent on older records. */
  walletId?: ID | null;
}

export interface Attachment extends Base {
  name: string;
  mime: string;
  size: number;
  blob: Blob;
}

export type WidgetKind = 'summary' | 'deadlines' | 'recentExpenses' | 'goals' | 'templates' | 'budget';
export interface DashboardWidget { id: WidgetKind; visible: boolean; size: 'half' | 'full' }

export interface UserProfile extends Base {
  id: 'profile';
  displayName: string;
  avatar: string | null; // data URL
  greeting: boolean;
}

export interface UserPreferences extends Base {
  id: 'prefs';
  theme: 'dark' | 'light' | 'system';
  accent: string;
  fontSize: 'sm' | 'md' | 'lg';
  density: 'comfortable' | 'compact';
  reducedMotion: boolean;
  /** Motion level. Falls back to reducedMotion for preferences saved before this existed. */
  motion?: 'full' | 'reduced' | 'off';
  /** Light vibration on Android for meaningful actions. */
  haptics?: boolean;
  sidebarCollapsed: boolean;
  landing: 'home' | 'expenses' | 'pendings' | 'savings' | 'profile';
  defaultWorkspaceId: ID | null;
  currency: string;
  locale: string;
  timezone: string;
  dateFormat: 'medium' | 'short' | 'iso';
  timeFormat: '12h' | '24h';
  showBudgets: boolean;
  /** Wallet used when an expense has no "Paid from". null = Cash / first tracked wallet. */
  defaultWalletId: ID | null;
  incomeSources: string[];
  dashboard: DashboardWidget[];
  homeGoalIds: ID[]; // empty = all
  homeWorkspaceIds: ID[]; // empty = all
  expenseColumns: { hidden: string[]; widths: Record<string, number> };
  notifications: { deadlines: boolean; overdue: boolean; recurring: boolean; budget: boolean; savings: boolean; savingsDay: number };
}

export type Settings = UserProfile | UserPreferences;

export interface OutboxEntry { key: string; table: string; id: ID }

export interface SyncMetadata {
  id: 'sync';
  userId: string | null;
  cursor: number | null; // server change sequence (Bor/d Cloud)
  lastSyncedAt: number | null;
  lastError: string | null;
}
