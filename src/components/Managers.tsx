import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { ColorPicker, CommitInput, Field, IconPicker, Modal, Menu, Switch } from './ui';
import { Icon } from './Icon';
import { base, bulkPut, put, remove } from '../db/repo';
import type { Budget, ExpenseCategory, ID, PaymentMethod, TaskCategory } from '../db/types';
import type { DataTable } from '../db/db';
import { cx, moveItem, SWATCHES } from '../lib/util';
import { resolveDefaultWallet, tracksBalance } from '../lib/calc';
import { useBudgets, useExpenseCategories, useFmt, usePaymentMethods, setPrefs, useTaskCategories } from '../db/hooks';
import { centsToInput, parseMoney } from '../lib/money';
import { confirmDialog, toast } from '../state/ui';

type Item = { id: ID; name: string; order: number; color?: string; icon?: string; deletedAt: number | null; createdAt: number; updatedAt: number };

function ListEditor<T extends Item>({ table, items, make, withColor, withIcon, deleteNote, extra }: {
  table: DataTable; items: T[]; make: (name: string, order: number) => T; withColor?: boolean; withIcon?: boolean; deleteNote: string;
  extra?: (it: T) => React.ReactNode;
}) {
  const [name, setName] = useState('');
  const [styling, setStyling] = useState<T | null>(null);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await put(table, make(name.trim(), items.length));
    setName('');
  };
  const move = (i: number, d: number) => bulkPut(table, moveItem(items, i, i + d).map((x, order) => ({ ...x, order })));
  return (
    <div>
      {items.map((it, i) => (
        <div key={it.id} className="list-row" style={{ minHeight: 44 }}>
          {(withColor || withIcon) && (
            <button className="btn ghost icon sm" aria-label={`Style ${it.name}`} onClick={() => setStyling(it)} style={{ color: it.color }}>
              {withIcon ? <Icon name={it.icon ?? 'circle'} /> : <span className="dot" style={{ background: it.color, width: 12, height: 12 }} />}
            </button>
          )}
          <div className="main-col"><CommitInput value={it.name} aria-label="Name" onCommit={(v) => v.trim() && put(table, { ...it, name: v.trim() })} /></div>
          {extra?.(it)}
          <button className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
          <button className="btn ghost icon sm" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
          <button className="btn ghost icon sm" aria-label={`Delete ${it.name}`} onClick={async () => {
            if (await confirmDialog({ title: `Delete "${it.name}"?`, body: deleteNote, confirm: 'Delete', danger: true })) remove(table, it.id);
          }}><Trash2 size={14} /></button>
        </div>
      ))}
      <form className="row" style={{ marginTop: 10 }} onSubmit={add}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Add new…" maxLength={60} />
        <button className="btn" disabled={!name.trim()}><Plus size={15} /> Add</button>
      </form>
      {styling && (
        <Modal title={styling.name} onClose={() => setStyling(null)} footer={<button className="btn primary" onClick={() => { put(table, styling); setStyling(null); }}>Done</button>}>
          <div className="stack">
            {withColor && <Field label="Color"><ColorPicker value={styling.color ?? '#A3A3A3'} onChange={(color) => setStyling({ ...styling, color })} /></Field>}
            {withIcon && <Field label="Icon"><IconPicker value={styling.icon ?? 'circle'} color={styling.color} onChange={(icon) => setStyling({ ...styling, icon })} /></Field>}
          </div>
        </Modal>
      )}
    </div>
  );
}

export function ExpenseCategoryManager({ onClose }: { onClose: () => void }) {
  const items = useExpenseCategories();
  return (
    <Modal title="Expense categories" onClose={onClose}>
      <ListEditor<ExpenseCategory> table="expenseCategories" items={items} withColor withIcon deleteNote="Expenses in this category become Uncategorized."
        make={(name, order) => ({ ...base(), name, order, color: SWATCHES[order % SWATCHES.length], icon: 'circle' })} />
    </Modal>
  );
}
export function PaymentMethodManager({ onClose }: { onClose: () => void }) {
  const items = usePaymentMethods();
  const { prefs } = useFmt();
  const def = resolveDefaultWallet(items, prefs.defaultWalletId);
  return (
    <Modal title="Wallets & payment methods" onClose={onClose}>
      <p className="faint small" style={{ marginTop: 0 }}>
        <b>Counts</b> = included in Money left (switch off for credit cards). <b>Default</b> = used when an expense has no "Paid from".
      </p>
      <ListEditor<PaymentMethod> table="paymentMethods" items={items} deleteNote="Existing expenses keep their amounts; the wallet label will show as blank."
        make={(name, order) => ({ ...base(), name, order, tracksBalance: true })}
        extra={(it) => (
          <>
            <label className="row small faint" style={{ gap: 4 }} title="Counts toward Money left">
              <Switch checked={tracksBalance(it)} onChange={(v) => put<PaymentMethod>('paymentMethods', { ...it, tracksBalance: v })} label={`${it.name} counts toward Money left`} />
              <span className="desk-only">Counts</span>
            </label>
            <button className={cx('btn sm', def === it.id ? '' : 'ghost')} aria-pressed={def === it.id} onClick={() => setPrefs({ defaultWalletId: it.id })} title="Default wallet">
              {def === it.id ? '★ Default' : 'Default'}
            </button>
          </>
        )} />
    </Modal>
  );
}
export function TaskCategoryManager({ workspaceId, onClose }: { workspaceId: ID; onClose: () => void }) {
  const items = useTaskCategories().filter((c) => c.workspaceId === workspaceId);
  return (
    <Modal title="Task categories" onClose={onClose}>
      <ListEditor<TaskCategory> table="taskCategories" items={items} withColor deleteNote="Tasks in this category become uncategorized."
        make={(name, order) => ({ ...base(), workspaceId, name, order, color: SWATCHES[order % SWATCHES.length] })} />
    </Modal>
  );
}

export function BudgetManager({ onClose }: { onClose: () => void }) {
  const budgets = useBudgets();
  const cats = useExpenseCategories();
  const { prefs, money } = useFmt();
  const [scope, setScope] = useState<Budget['scope']>('monthly');
  const [cat, setCat] = useState('');
  const [amount, setAmount] = useState('');
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = parseMoney(amount);
    if (!c || c <= 0) return toast('Enter a valid amount', { tone: 'error' });
    const existing = budgets.find((b) => b.scope === scope && (b.categoryId ?? '') === cat);
    await put<Budget>('budgets', existing ? { ...existing, amount: c } : { ...base(), scope, categoryId: cat || null, amount: c });
    setAmount('');
    if (!prefs.showBudgets) await setPrefs({ showBudgets: true });
  };
  return (
    <Modal title="Budgets" onClose={onClose}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="muted">Show budget tracking</span>
        <Switch checked={prefs.showBudgets} onChange={(v) => setPrefs({ showBudgets: v })} label="Show budget tracking" />
      </div>
      {budgets.map((b) => (
        <div key={b.id} className="list-row" style={{ minHeight: 44 }}>
          <div className="main-col"><div className="title">{b.scope === 'daily' ? 'Daily' : 'Monthly'} · {cats.find((c) => c.id === b.categoryId)?.name ?? 'All spending'}</div></div>
          <CommitInput className="input money num" style={{ width: 120 }} value={centsToInput(b.amount)} aria-label="Limit" onCommit={(v) => { const c = parseMoney(v); if (c && c > 0) put('budgets', { ...b, amount: c }); }} />
          <button className="btn ghost icon sm" aria-label="Delete budget" onClick={() => remove('budgets', b.id)}><Trash2 size={14} /></button>
        </div>
      ))}
      {!budgets.length && <p className="faint">No limits yet. Budgets are optional.</p>}
      <form className="stack" style={{ marginTop: 12 }} onSubmit={add}>
        <div className="grid2">
          <Field label="Period"><select className="select" value={scope} onChange={(e) => setScope(e.target.value as Budget['scope'])}><option value="monthly">Monthly</option><option value="daily">Daily</option></select></Field>
          <Field label="Applies to"><select className="select" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All spending</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <div className="row"><input className="input money num" inputMode="decimal" placeholder={`Limit, e.g. ${money(500000, { compact: true })}`} value={amount} onChange={(e) => setAmount(e.target.value)} /><button className="btn primary">Set limit</button></div>
      </form>
    </Modal>
  );
}

export { Menu };
