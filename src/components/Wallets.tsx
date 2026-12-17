// Wallets: how much money you have, money coming in, and transfers.
import { useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, Trash2, Wallet as WalletIcon } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Field, Modal, Seg, Tween } from './ui';
import { haptic } from '../lib/motion';
import { db } from '../db/db';
import { setPrefs, useExpenses, useFmt, usePaymentMethods, useSavingsTx, useTasks, useWorkspaces } from '../db/hooks';
import { useNavigate } from 'react-router-dom';
import { addIncome, setWalletBalance, transferWallets } from '../db/actions';
import { remove, restore } from '../db/repo';
import type { ID, PaymentMethod, WalletTx } from '../db/types';
import { lastSet, moneyLeft, pendingPay, resolveDefaultWallet, tracksBalance, walletBalance, walletsStarted, type WalletCtx } from '../lib/calc';
import { centsToInput, parseMoney } from '../lib/money';
import { cx } from '../lib/util';
import { toast } from '../state/ui';

export const useWalletTx = () => (useLiveQuery(() => db.walletTx.toArray(), []) ?? []).filter((t) => !t.deletedAt) as WalletTx[];

/** Everything needed to compute balances, live-updating. */
export function useWallets() {
  const { prefs } = useFmt();
  const wallets = usePaymentMethods();
  const expenses = useExpenses();
  const savingsTx = useSavingsTx();
  const walletTx = useWalletTx();
  const ctx: WalletCtx = { wallets, expenses, walletTx, savingsTx, defaultWalletId: prefs.defaultWalletId, currency: prefs.currency };
  const tracked = wallets.filter(tracksBalance);
  const defaultWalletId = resolveDefaultWallet(wallets, prefs.defaultWalletId);
  return {
    ctx, wallets, tracked, defaultWalletId, walletTx,
    started: walletsStarted(walletTx),
    total: moneyLeft(ctx),
    balance: (id: ID) => walletBalance(id, ctx),
  };
}

/** Compact strip at the top of Expenses: total + per-wallet balances. */
export function WalletStrip() {
  const { money } = useFmt();
  const w = useWallets();
  const [modal, setModal] = useState<null | { kind: 'setup' } | { kind: 'wallet'; id: ID } | { kind: 'in' }>(null);
  const tasks = useTasks();
  const workspaces = useWorkspaces();
  const pending = pendingPay(tasks, workspaces);
  const nav = useNavigate();
  const openPending = () => {
    const ws = workspaces.find((x) => x.payout && !x.archived);
    if (ws) try { sessionStorage.setItem('bord.ws', ws.id); } catch { /* ignore */ }
    nav('/pendings');
  };
  // Show wallets that have been used (a check-in, income, or a non-zero balance).
  const shown = w.tracked.filter((x) => w.balance(x.id) !== 0 || w.walletTx.some((t) => t.walletId === x.id || t.fromWalletId === x.id));

  return (
    <>
      {!w.started ? (
        <div className="card row wrap" style={{ marginBottom: 12, justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0 }}>
            <b>How much money do you have right now?</b>
            <div className="faint small">Set it once. Spending and money coming in will update it, so you'll always see what's left.</div>
          </div>
          <button className="btn primary" onClick={() => setModal({ kind: 'setup' })}><WalletIcon size={15} /> Set my money</button>
        </div>
      ) : (
        <div className="tpl-strip" style={{ marginBottom: 12 }} aria-label="Wallets">
          <div className="tpl" style={{ cursor: 'default' }} aria-label={`Money left ${money(w.total)}`}>
            <span className="ico-badge" style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}><WalletIcon size={15} /></span>
            <div className="tpl-text"><span className="tpl-name">Money left</span><span className={cx('tpl-amt', w.total < 0 && 'neg')}><Tween value={w.total} format={(v) => money(v)} /></span></div>
          </div>
          {shown.map((x) => {
            const b = w.balance(x.id);
            return (
              <button key={x.id} className="tpl" onClick={() => setModal({ kind: 'wallet', id: x.id })} title={`${x.name}: ${money(b)}`}>
                <div className="tpl-text" style={{ paddingLeft: 8 }}><span className="tpl-name">{x.name}</span><span className={cx('tpl-amt', b < 0 && 'neg')}><Tween value={b} format={(v) => money(v)} /></span></div>
              </button>
            );
          })}
          {pending > 0 && (
            <button className="tpl" onClick={openPending} title="Unpaid work — tick Paid in Pendings to move it into your wallet">
              <div className="tpl-text" style={{ paddingLeft: 8 }}><span className="tpl-name">Pending</span><span className="tpl-amt warn"><Tween value={pending} format={(v) => money(v)} /></span></div>
            </button>
          )}
          <button className="tpl add" onClick={() => setModal({ kind: 'in' })}><Plus size={15} /> Money in</button>
          <button className="tpl add" onClick={() => setModal({ kind: 'setup' })}>Set balances</button>
        </div>
      )}
      {modal?.kind === 'setup' && <WalletSetup onClose={() => setModal(null)} />}
      {modal?.kind === 'in' && <Modal title="Money in" onClose={() => setModal(null)}><MoneyInForm onDone={() => setModal(null)} /></Modal>}
      {modal?.kind === 'wallet' && <WalletSheet walletId={modal.id} onClose={() => setModal(null)} />}
    </>
  );
}

/** One field per wallet: "I have ₱X in Cash, ₱Y in GCash…" */
export function WalletSetup({ onClose }: { onClose: () => void }) {
  const { prefs } = useFmt();
  const w = useWallets();
  const [vals, setVals] = useState<Record<ID, string>>({});
  const [err, setErr] = useState('');
  async function save() {
    const entries = Object.entries(vals).filter(([, v]) => v.trim() !== '');
    for (const [, v] of entries) if (parseMoney(v) == null) return setErr('Check the amounts — use numbers like 1500 or 1500.50');
    if (!entries.length) return setErr('Enter at least one amount (0 is fine)');
    for (const [id, v] of entries) await setWalletBalance(id, parseMoney(v)!);
    toast('Balances saved');
    onClose();
  }
  return (
    <Modal title="How much money do you have now?" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <p className="faint small" style={{ marginTop: 0 }}>Count what you actually have today. Leave a wallet blank to skip it. You can update any wallet later — it just becomes the new starting point.</p>
      <div className="stack">
        {w.tracked.map((x) => (
          <div key={x.id} className="row">
            <span style={{ flex: 1 }}>{x.name}<span className="faint small">{w.walletTx.some((t) => t.walletId === x.id) ? ` · now ${centsToInput(w.balance(x.id))}` : ''}</span></span>
            <input className="input money num" style={{ width: 150 }} inputMode="decimal" placeholder={prefs.currency} aria-label={`${x.name} amount`}
              value={vals[x.id] ?? ''} onChange={(e) => setVals({ ...vals, [x.id]: e.target.value })} />
          </div>
        ))}
        {err && <div className="neg small" role="alert">{err}</div>}
        <p className="faint small" style={{ margin: 0 }}>Credit cards aren't counted as money you have. Change which wallets count in Profile → Wallets & payment methods.</p>
      </div>
    </Modal>
  );
}

export function MoneyInForm({ onDone, walletId }: { onDone: () => void; walletId?: ID }) {
  const { prefs, today, money } = useFmt();
  const w = useWallets();
  const sources = prefs.incomeSources.length ? prefs.incomeSources : ['Allowance', 'Other'];
  const [source, setSource] = useState(sources[0]);
  const lastAmount = (src: string) => [...w.walletTx].filter((t) => t.type === 'income' && t.source === src).sort((a, b) => b.createdAt - a.createdAt)[0]?.amount;
  const [amount, setAmount] = useState(() => { const a = lastAmount(sources[0]); return a ? centsToInput(a) : ''; });
  const [wallet, setWallet] = useState<ID>(walletId ?? '');
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [newSource, setNewSource] = useState('');
  const [err, setErr] = useState('');
  const target = wallet || w.defaultWalletId || w.tracked[0]?.id || '';
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const c = parseMoney(amount);
    if (!c || c <= 0) return setErr('Enter how much came in');
    if (!target) return setErr('Add a wallet first (Profile → Wallets & payment methods)');
    const rec = await addIncome({ walletId: target, amount: c, source, date, notes });
    haptic('success');
    toast(`${source} — ${money(c, { compact: true })} added`, { undo: () => remove('walletTx', rec.id) });
    onDone();
  }
  return (
    <form className="stack" onSubmit={submit}>
      <div className="row wrap" style={{ gap: 6 }} role="radiogroup" aria-label="Source">
        {sources.map((s) => (
          <button type="button" key={s} role="radio" aria-checked={source === s} className={cx('btn sm', source !== s && 'ghost')}
            onClick={() => { setSource(s); const a = lastAmount(s); if (a) setAmount(centsToInput(a)); }}>{s}</button>
        ))}
        <input className="input" style={{ width: 120, height: 28 }} placeholder="+ New source" value={newSource} aria-label="New source" maxLength={30}
          onChange={(e) => setNewSource(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && newSource.trim()) { e.preventDefault(); const s = newSource.trim(); void setPrefs({ incomeSources: [...sources.filter((x) => x !== s), s] }); setSource(s); setNewSource(''); } }} />
      </div>
      <input className="input big num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-label="Amount" autoFocus />
      <div className="grid2">
        <Field label="Goes into">
          <select className="select" value={target} onChange={(e) => setWallet(e.target.value)}>
            {w.tracked.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="e.g. from Mom" /></Field>
      {err && <div className="neg small" role="alert">{err}</div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onDone}>Cancel</button>
        <button className="btn primary">Add money</button>
      </div>
    </form>
  );
}

function WalletSheet({ walletId, onClose }: { walletId: ID; onClose: () => void }) {
  const { money, date } = useFmt();
  const w = useWallets();
  const wallet = w.wallets.find((x) => x.id === walletId);
  const [mode, setMode] = useState<'history' | 'set' | 'in' | 'transfer'>('history');
  const [val, setVal] = useState('');
  const [other, setOther] = useState<ID>('');
  const [err, setErr] = useState('');
  const bal = w.balance(walletId);
  const cut = lastSet(w.walletTx, walletId, w.ctx.currency);

  const history = useMemo(() => {
    type Row = { key: string; date: string; created: number; label: string; amount: number | null; tx?: WalletTx };
    const rows: Row[] = [];
    const name = (id: ID | null) => w.wallets.find((x) => x.id === id)?.name ?? 'wallet';
    for (const t of w.walletTx) {
      if (t.walletId !== walletId && t.fromWalletId !== walletId) continue;
      if (t.type === 'set') rows.push({ key: t.id, date: t.date, created: t.createdAt, label: 'Balance set', amount: null, tx: t });
      else if (t.type === 'income') rows.push({ key: t.id, date: t.date, created: t.createdAt, label: t.source || 'Money in', amount: t.amount, tx: t });
      else rows.push({ key: t.id, date: t.date, created: t.createdAt, label: t.walletId === walletId ? `From ${name(t.fromWalletId)}` : `To ${name(t.walletId)}`, amount: t.walletId === walletId ? t.amount : -t.amount, tx: t });
    }
    for (const e of w.ctx.expenses) if ((e.paymentMethodId ?? w.defaultWalletId) === walletId) rows.push({ key: e.id, date: e.date, created: e.createdAt, label: e.name, amount: -e.amount });
    for (const s of w.ctx.savingsTx) if (s.walletId === walletId) rows.push({ key: s.id, date: s.date, created: s.createdAt, label: s.type === 'withdrawal' ? 'From savings' : 'To savings', amount: s.type === 'withdrawal' ? s.amount : -s.amount });
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created).slice(0, 50);
  }, [w.walletTx, w.ctx.expenses, w.ctx.savingsTx, walletId, w.wallets, w.defaultWalletId]);

  if (!wallet) return null;
  async function doSet() {
    const c = parseMoney(val);
    if (c == null) return setErr('Enter a valid amount');
    await setWalletBalance(walletId, c); toast(`${wallet!.name} set to ${money(c)}`); setMode('history'); setVal('');
  }
  async function doTransfer() {
    const c = parseMoney(val);
    const from = other || w.tracked.find((x) => x.id !== walletId)?.id || '';
    if (!c || c <= 0) return setErr('Enter a valid amount');
    if (!from) return setErr('You need another wallet to transfer from');
    const t = await transferWallets(from, walletId, c);
    toast(`Moved ${money(c)} to ${wallet!.name}`, { undo: () => remove('walletTx', t.id) }); setMode('history'); setVal('');
  }
  return (
    <Modal title={wallet.name} onClose={onClose}>
      <div className="stat-value" style={{ fontSize: 28 }}>{money(bal)}</div>
      <div className="faint small" style={{ marginBottom: 12 }}>{cut ? `Counted from your check-in on ${date(cut.date)}` : 'No balance set yet — counting from zero'}</div>
      <Seg label="Action" value={mode} onChange={(m) => { setMode(m); setErr(''); setVal(m === 'set' ? centsToInput(Math.max(0, bal)) : ''); }} options={[
        { value: 'history', label: 'History' }, { value: 'set', label: 'Set balance' }, { value: 'in', label: 'Money in' }, { value: 'transfer', label: 'Transfer in' },
      ]} />
      <div style={{ marginTop: 12 }}>
        {mode === 'in' && <MoneyInForm walletId={walletId} onDone={() => setMode('history')} />}
        {(mode === 'set' || mode === 'transfer') && (
          <div className="stack">
            {mode === 'set' && <p className="faint small" style={{ margin: 0 }}>Type what you actually have in {wallet.name} right now. Earlier records stay in your history.</p>}
            {mode === 'transfer' && (
              <Field label="From">
                <select className="select" value={other || w.tracked.find((x) => x.id !== walletId)?.id || ''} onChange={(e) => setOther(e.target.value)}>
                  {w.tracked.filter((x) => x.id !== walletId).map((x) => <option key={x.id} value={x.id}>{x.name} ({money(w.balance(x.id))})</option>)}
                </select>
              </Field>
            )}
            <input className="input big num" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} placeholder="0.00" aria-label="Amount" autoFocus />
            {err && <div className="neg small" role="alert">{err}</div>}
            <button className="btn primary" onClick={mode === 'set' ? doSet : doTransfer}>{mode === 'set' ? 'Save balance' : <><ArrowLeftRight size={15} /> Transfer</>}</button>
          </div>
        )}
        {mode === 'history' && (!history.length ? <p className="faint">Nothing yet.</p> : history.map((r) => (
          <div key={r.key} className="list-row" style={{ minHeight: 44 }}>
            <div className="main-col"><div className="title">{r.label}</div><div className="meta">{date(r.date)}{r.tx?.type === 'set' ? ` · ${money(r.tx.amount)}` : ''}</div></div>
            {r.amount != null && <span className={cx('amt', r.amount > 0 ? 'pos' : '')}>{money(r.amount, { sign: true })}</span>}
            {r.tx && <button className="btn ghost icon sm" aria-label="Delete entry" onClick={async () => { const id = r.tx!.id; await remove('walletTx', id); toast('Entry deleted', { undo: () => restore('walletTx', id) }); }}><Trash2 size={14} /></button>}
          </div>
        )))}
      </div>
    </Modal>
  );
}

export function walletLabel(m: PaymentMethod | undefined) { return m?.name ?? ''; }
