import { useState } from 'react';
import { Field, Modal, Seg } from './ui';
import { useCustomProps, useExpenseCategories, useFmt, useGoals, usePaymentMethods, useSavingsTx, useTaskCategories, useWorkspaces } from '../db/hooks';
import { addExpense, addSavingsTx, newTask } from '../db/actions';
import { base, patch, put } from '../db/repo';
import { db } from '../db/db';
import type { Attachment, Expense, ID, SavingsTransaction, SavingsTxType, Task } from '../db/types';
import { centsToInput, parseMoney } from '../lib/money';
import { nowTimeIn, todayIn } from '../lib/dates';
import { changeTaskProp } from './payout';
import { goalBalance, resolveDefaultWallet, tracksBalance } from '../lib/calc';
import { haptic } from '../lib/motion';
import { toast } from '../state/ui';
import { remove, restore } from '../db/repo';

export const MAX_ATTACHMENT = 8 * 1024 * 1024;
export async function saveAttachment(file: File): Promise<Attachment> {
  if (file.size > MAX_ATTACHMENT) throw new Error('Attachments must be 8 MB or smaller');
  const a: Attachment = { ...base(), name: file.name.slice(0, 200), mime: file.type || 'application/octet-stream', size: file.size, blob: file };
  await db.attachments.put(a);
  return a;
}
export async function openAttachment(id: ID) {
  const a = await db.attachments.get(id);
  if (!a) { toast('Attachment is stored on another device', { tone: 'error' }); return; }
  const url = URL.createObjectURL(a.blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ---------------- Expense ---------------- */
export function ExpenseForm({ initial, onDone }: { initial?: Partial<Expense>; onDone: () => void }) {
  const { prefs, today } = useFmt();
  const cats = useExpenseCategories();
  const methods = usePaymentMethods();
  const editing = !!initial?.id;
  const [name, setName] = useState(initial?.name ?? '');
  const [amount, setAmount] = useState(initial?.amount != null ? centsToInput(initial.amount) : '');
  const [categoryId, setCat] = useState<ID | ''>(initial?.categoryId ?? '');
  const [date, setDate] = useState(initial?.date ?? today);
  const [time, setTime] = useState(initial?.time ?? (editing ? '' : nowTimeIn(prefs.timezone)));
  const [pm, setPm] = useState<ID | ''>(initial?.paymentMethodId ?? '');
  const defaultWallet = resolveDefaultWallet(methods, prefs.defaultWalletId);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (!name.trim()) return setErr('Give this expense a name');
    if (cents == null || cents <= 0) return setErr('Enter a valid amount, e.g. 12.50');
    if (!date) return setErr('Choose a date');
    setBusy(true);
    try {
      const fields = { name: name.trim(), amount: cents, categoryId: categoryId || null, date, time: time || null, paymentMethodId: pm || null, notes };
      if (editing) { await patch<Expense>('expenses', initial!.id!, fields); toast('Expense updated'); }
      else {
        const rec = await addExpense(fields);
        haptic('success');
        toast(`${rec.name} — ${fmtStatic(cents, prefs.currency, prefs.locale)} added`, { undo: () => remove('expenses', rec.id) });
      }
      onDone();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="grid2">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Lunch" autoFocus maxLength={120} /></Field>
        <Field label={`Amount (${prefs.currency})`}><input className="input money num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></Field>
      </div>
      <div className="grid2">
        <Field label="Category">
          <select className="select" value={categoryId} onChange={(e) => setCat(e.target.value)}>
            <option value="">Uncategorized</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Paid from">
          <select className="select" value={pm} onChange={(e) => setPm(e.target.value)}>
            <option value="">{defaultWallet ? `Default (${methods.find((m) => m.id === defaultWallet)?.name})` : '—'}</option>
            {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid2">
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Time (optional)"><input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      <Field label="Notes"><textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} /></Field>
      {err && <div className="neg small" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button className="btn primary" disabled={busy}>{editing ? 'Save' : 'Add expense'}</button>
      </div>
    </form>
  );
}
function fmtStatic(c: number, cur: string, loc: string) {
  try { return new Intl.NumberFormat(loc, { style: 'currency', currency: cur }).format(c / 100); } catch { return String(c / 100); }
}

/* ---------------- Task (quick) ---------------- */
export function TaskQuickForm({ workspaceId, onDone, preset }: { workspaceId?: ID | null; onDone: (t?: Task) => void; preset?: Partial<Task> }) {
  const { prefs } = useFmt();
  const workspaces = useWorkspaces().filter((w) => !w.archived);
  const allCats = useTaskCategories();
  const [ws, setWs] = useState<ID>(workspaceId ?? prefs.defaultWorkspaceId ?? workspaces[0]?.id ?? '');
  const wsId = workspaces.some((w) => w.id === ws) ? ws : workspaces[0]?.id ?? '';
  const cats = allCats.filter((c) => c.workspaceId === wsId);
  const [name, setName] = useState('');
  const [date, setDate] = useState(preset?.date ?? '');
  const [time, setTime] = useState('');
  const [cat, setCat] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');
  // Paid-work workspaces (e.g. Video Tracker): ask for price, start date and paid right here
  const selWs = workspaces.find((x) => x.id === wsId);
  const payout = selWs?.payout ?? null;
  const startedProp = useCustomProps().find((p) => p.workspaceId === wsId && p.type === 'date' && /start/i.test(p.name));
  const [price, setPrice] = useState('');
  const [started, setStarted] = useState(todayIn(prefs.timezone));
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setErr('Name the task');
    if (!wsId) return setErr('Create a workspace first');
    const cents = price.trim() ? parseMoney(price) : null;
    if (payout && price.trim() && (cents == null || cents <= 0)) return setErr('Enter a valid price, e.g. 900');
    const props: Task['props'] = {};
    if (payout && cents) props[payout.amountPropId] = cents;
    if (payout && startedProp && started) props[startedProp.id] = started;
    const t = newTask(wsId, { name: name.trim(), date: date || null, time: time || null, categoryId: cat || null, notes: notes ? `<p>${notes.replace(/[<>&]/g, '')}</p>` : '', status: selWs?.statuses[0] ?? null, props });
    await put('tasks', t);
    if (payout && alreadyPaid) await changeTaskProp(t, selWs, payout.paidPropId, true); // sends the price to the wallet
    else toast(payout ? 'Video added' : 'Task created', { undo: () => remove('tasks', t.id) });
    onDone(t);
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Field label="Task"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Submit reaction paper" autoFocus maxLength={300} /></Field>
      <div className="grid2">
        <Field label="Workspace">
          <select className="select" value={wsId} onChange={(e) => { setWs(e.target.value); setCat(''); }}>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        {(!payout || cats.length > 0) && <Field label="Category">
          <select className="select" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">None</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>}
      </div>
      {payout ? (
        <>
          <div className="grid2">
            <Field label={`Price (${prefs.currency})`}><input className="input money num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></Field>
            {startedProp && <Field label="Date started"><input className="input" type="date" value={started} onChange={(e) => setStarted(e.target.value)} /></Field>}
          </div>
          <label className="row" style={{ cursor: 'pointer' }}>
            <input type="checkbox" className="check" checked={alreadyPaid} onChange={(e) => setAlreadyPaid(e.target.checked)} />
            <span>Already paid <span className="faint small">— sends the price to your wallet now</span></span>
          </label>
        </>
      ) : (
        <div className="grid2">
          <Field label="Due date (optional)"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Time (optional)"><input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={!date} /></Field>
        </div>
      )}
      <Field label="Notes"><textarea className="textarea" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      {err && <div className="neg small" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={() => onDone()}>Cancel</button>
        <button className="btn primary">Create task</button>
      </div>
    </form>
  );
}

/* ---------------- Savings transaction ---------------- */
export function SavingsForm({ initial, defaultType = 'deposit', goalId, onDone }: { initial?: SavingsTransaction; defaultType?: SavingsTxType; goalId?: ID; onDone: () => void }) {
  const { prefs, today, money } = useFmt();
  const goals = useGoals().filter((g) => !g.archived);
  const txs = useSavingsTx();
  const [type, setType] = useState<SavingsTxType>(initial?.type ?? defaultType);
  const [goalSel, setGoal] = useState<ID>(initial?.goalId ?? goalId ?? '');
  const [fromSel, setFrom] = useState<ID>(initial?.fromGoalId ?? '');
  // goals load asynchronously: fall back to sensible defaults until the user picks
  const goal = goals.some((g) => g.id === goalSel) ? goalSel : goals[0]?.id ?? '';
  const from = goals.some((g) => g.id === fromSel) ? fromSel : goals.find((g) => g.id !== goal)?.id ?? '';
  const [amount, setAmount] = useState(initial ? centsToInput(initial.amount) : '');
  const [date, setDate] = useState(initial?.date ?? today);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [err, setErr] = useState('');
  const wallets = usePaymentMethods().filter(tracksBalance);
  const [walletSel, setWalletSel] = useState<ID | ''>(initial ? initial.walletId ?? '' : 'default');
  const walletId = walletSel === 'default' ? resolveDefaultWallet(wallets, prefs.defaultWalletId) ?? '' : walletSel;
  if (!goals.length) return <p className="muted">Create a savings goal first.</p>;
  const srcId = type === 'transfer' ? from : goal;
  const available = goalBalance(txs.filter((t) => t.id !== initial?.id), srcId, prefs.currency);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (cents == null || cents <= 0) return setErr('Enter a valid amount');
    if (!goal) return setErr('Choose a goal');
    if (type === 'transfer' && (!from || from === goal)) return setErr('Choose two different goals');
    if ((type === 'withdrawal' || type === 'transfer') && cents > available) {
      return setErr(`Only ${money(available)} is available in that goal`);
    }
    try {
      const fields = { type, goalId: goal, fromGoalId: type === 'transfer' ? from : null, amount: cents, date, notes,
        walletId: type === 'deposit' || type === 'withdrawal' ? walletId || null : null };
      if (initial) { await patch<SavingsTransaction>('savingsTx', initial.id, fields); toast('Savings updated'); }
      else {
        const tx = await addSavingsTx(fields);
        haptic('success');
        const g = goals.find((x) => x.id === goal)?.name;
        toast(type === 'deposit' || type === 'initial' ? `${money(cents)} added to ${g}` : type === 'withdrawal' ? `${money(cents)} withdrawn from ${g}` : `Transferred ${money(cents)}`, { undo: () => remove('savingsTx', tx.id) });
      }
      onDone();
    } catch (x) { setErr((x as Error).message); }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Seg label="Transaction type" value={type} onChange={setType} options={[
        { value: 'deposit', label: 'Add' }, { value: 'withdrawal', label: 'Withdraw' }, { value: 'transfer', label: 'Transfer' }, { value: 'initial', label: 'Initial balance' },
      ]} />
      <input className="input big num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Amount" autoFocus />
      <div className="grid2">
        {type === 'transfer' && (
          <Field label="From">
            <select className="select" value={from} onChange={(e) => setFrom(e.target.value)}>
              {goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={type === 'transfer' ? 'To' : 'Goal'}>
          <select className="select" value={goal} onChange={(e) => setGoal(e.target.value)}>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {(type === 'deposit' || type === 'withdrawal') && (
          <Field label={type === 'deposit' ? 'Taken from' : 'Goes into'}>
            <select className="select" value={walletId} onChange={(e) => setWalletSel(e.target.value)}>
              <option value="">Not from a wallet</option>
              {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      {(type === 'withdrawal' || type === 'transfer') && <div className="faint small">Available: {money(available)}</div>}
      <Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></Field>
      {err && <div className="neg small" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button className="btn primary">{initial ? 'Save' : 'Record'}</button>
      </div>
    </form>
  );
}

/** Variable-amount template entry. */
export function AmountPrompt({ title, initial, onSubmit, onClose }: { title: string; initial?: number; onSubmit: (c: number) => void; onClose: () => void }) {
  const [v, setV] = useState(initial ? centsToInput(initial) : '');
  const [err, setErr] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const c = parseMoney(v); if (!c || c <= 0) return setErr('Enter a valid amount'); onSubmit(c); }}>
        <input className="input big num" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="0.00" autoFocus aria-label="Amount" />
        {err && <div className="neg small">{err}</div>}
        <button className="btn primary">Add</button>
      </form>
    </Modal>
  );
}

export { restore };
