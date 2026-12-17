import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, Download, Minus, MoreHorizontal, Pencil, PiggyBank, Plus, Trash2, Archive } from 'lucide-react';
import { ColorPicker, Drawer, Empty, Field, IconPicker, Menu, Modal, Progress, Seg, Tween } from '../components/ui';
import { IconBadge } from '../components/Icon';
import { SavingsForm } from '../components/forms';
import { Bars } from '../components/Charts';
import { useFmt, useGoals, useSavingsTx } from '../db/hooks';
import { base, put, remove, restore } from '../db/repo';
import { addSavingsTx, deleteGoal } from '../db/actions';
import type { ID, SavingsGoal, SavingsTransaction, SavingsTxType } from '../db/types';
import { goalBalance, goalProgress, lastNMonths, netSavingsIn, projectCompletion, totalSavings, txEffect, inMonth } from '../lib/calc';
import { centsToInput, parseMoney } from '../lib/money';
import { monthKey } from '../lib/dates';
import { toCSV } from '../lib/csv';
import { cx, download } from '../lib/util';
import { confirmDialog, toast } from '../state/ui';

const TYPE_LABEL: Record<SavingsTxType, string> = { initial: 'Initial balance', deposit: 'Deposit', withdrawal: 'Withdrawal', transfer: 'Transfer' };

export default function Savings() {
  const { prefs, money, date, today } = useFmt();
  const [params, setParams] = useSearchParams();
  const goals = useGoals();
  const txs = useSavingsTx();
  const active = goals.filter((g) => !g.archived);
  const [tab, setTab] = useState<'goals' | 'history' | 'insights'>('goals');
  const [modal, setModal] = useState<null | { kind: 'goal'; goal?: SavingsGoal } | { kind: 'tx'; type: SavingsTxType; goalId?: ID; tx?: SavingsTransaction }>(null);
  const [showArchived, setShowArchived] = useState(false);
  const openGoal = params.get('goal');
  const setOpenGoal = (id: string | null) => { if (id) params.set('goal', id); else params.delete('goal'); setParams(params, { replace: true }); };

  const cur = prefs.currency;
  const total = totalSavings(txs, goals, cur);
  const netMonth = netSavingsIn(txs, cur, inMonth(today.slice(0, 7)));
  const goalName = (id: ID | null) => goals.find((g) => g.id === id)?.name ?? 'Deleted goal';
  const shown = showArchived ? goals.filter((g) => g.archived) : active;

  return (
    <div className="page">
      <div className="hero">
        <h1 className="eyebrow hero-eyebrow">Savings<span className="slash">/</span></h1>
        <div className="hero-figure">
          <div className="hero-amount"><Tween value={total} format={(v) => money(v)} /></div>
          <div className="hero-sub">Total savings across {active.length} goal{active.length === 1 ? '' : 's'}</div>
        </div>
        <div className="row wrap hero-actions">
          {active.length > 1 && <button className="btn ghost desk-only" onClick={() => setModal({ kind: 'tx', type: 'transfer' })}><ArrowLeftRight size={15} /> Transfer</button>}
          {active.length > 0 && <button className="btn primary lg" onClick={() => setModal({ kind: 'tx', type: 'deposit' })}><Plus size={18} /> Add</button>}
          <button className={cx('btn', active.length ? 'ghost' : 'primary lg')} onClick={() => setModal({ kind: 'goal' })}><PiggyBank size={15} /> New goal</button>
        </div>
      </div>

      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <div className="stat primary"><div className="stat-label">Net added this month</div><div className="stat-value"><Tween value={netMonth} format={(v) => money(v, { sign: true })} /></div></div>
        <div className="stat"><div className="stat-label">Active goals</div><div className="stat-value">{active.length}</div></div>
      </div>

      <div className="row" style={{ margin: '20px 0 12px', justifyContent: 'space-between' }}>
        <Seg quiet label="Section" value={tab} onChange={setTab} options={[{ value: 'goals', label: 'Goals' }, { value: 'history', label: 'History' }, { value: 'insights', label: 'Insights' }]} />
        {tab === 'goals' && goals.some((g) => g.archived) && <button className="btn ghost sm" onClick={() => setShowArchived((s) => !s)}>{showArchived ? 'Active goals' : 'Archived'}</button>}
      </div>

      {tab === 'goals' && (!shown.length ? (
        <div className="card"><Empty icon={<PiggyBank size={18} />} title={showArchived ? 'No archived goals' : 'Set a savings goal'} body="Track an emergency fund, a laptop fund, or general savings." action={!showArchived && <button className="btn primary" onClick={() => setModal({ kind: 'goal' })}>New goal</button>} /></div>
      ) : (
        <div className="goal-grid">
          {shown.map((g) => {
            const bal = goalBalance(txs, g.id, cur);
            const pct = goalProgress(bal, g.target);
            return (
              <button key={g.id} className="goal" onClick={() => setOpenGoal(g.id)}>
                <div className="row"><IconBadge icon={g.icon} color={g.color} /><b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</b>
                  {g.target ? <span className={cx('small num', pct >= 100 ? 'pos' : 'muted')}>{pct}%</span> : null}</div>
                <div><span className="stat-value" style={{ fontSize: 20 }}><Tween value={bal} format={(v) => money(v)} /></span>{g.target ? <span className="faint num"> / {money(g.target)}</span> : null}</div>
                {g.target ? <>
                  <Progress value={pct} color={pct >= 100 ? 'var(--success)' : g.color} />
                  <span className="faint small">{bal >= g.target ? (bal > g.target ? `${money(bal - g.target)} over target` : 'Target reached') : `${money(g.target - bal)} to go`}{g.targetDate ? ` · by ${date(g.targetDate)}` : ''}</span>
                </> : <span className="faint small">General savings</span>}
              </button>
            );
          })}
        </div>
      ))}

      {tab === 'history' && <History txs={txs} goals={goals} goalName={goalName} onEdit={(tx) => setModal({ kind: 'tx', type: tx.type, tx })} />}
      {tab === 'insights' && <Insights txs={txs} goals={active} />}

      {modal?.kind === 'goal' && <GoalEditor goal={modal.goal} onClose={() => setModal(null)} />}
      {modal?.kind === 'tx' && (
        <Modal title={modal.tx ? 'Edit transaction' : 'Savings'} onClose={() => setModal(null)}>
          <SavingsForm initial={modal.tx} defaultType={modal.type} goalId={modal.goalId} onDone={() => setModal(null)} />
        </Modal>
      )}
      {openGoal && goals.find((g) => g.id === openGoal) && (
        <GoalDetail goal={goals.find((g) => g.id === openGoal)!} txs={txs} goalName={goalName} onClose={() => setOpenGoal(null)}
          onTx={(type, tx) => setModal({ kind: 'tx', type, goalId: openGoal, tx })} onEdit={() => setModal({ kind: 'goal', goal: goals.find((g) => g.id === openGoal) })} />
      )}
    </div>
  );
}

function TxRow({ tx, goalId, goalName, onEdit }: { tx: SavingsTransaction; goalId?: ID; goalName: (id: ID | null) => string; onEdit: () => void }) {
  const { money, date } = useFmt();
  const signed = goalId ? txEffect(tx, goalId) : tx.type === 'withdrawal' ? -tx.amount : tx.type === 'transfer' ? 0 : tx.amount;
  return (
    <div className={cx('list-row', Date.now() - tx.createdAt < 1500 && 'row-new')}>
      <div className="main-col">
        <div className="title">{tx.type === 'transfer' ? `${goalName(tx.fromGoalId)} → ${goalName(tx.goalId)}` : goalId ? TYPE_LABEL[tx.type] : goalName(tx.goalId)}</div>
        <div className="meta">{date(tx.date)} · {TYPE_LABEL[tx.type]}{tx.notes ? ` · ${tx.notes}` : ''}</div>
      </div>
      <span className={cx('amt', signed > 0 && 'pos', signed < 0 && 'neg')}>{tx.type === 'transfer' && !goalId ? money(tx.amount, { currency: tx.currency }) : money(signed, { sign: true, currency: tx.currency })}</span>
      <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Transaction actions" onClick={o}><MoreHorizontal size={15} /></button>} items={[
        { label: 'Edit', icon: <Pencil size={14} />, onClick: onEdit },
        { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onClick: async () => { await remove('savingsTx', tx.id); toast('Transaction deleted', { undo: () => restore('savingsTx', tx.id) }); } },
      ]} />
    </div>
  );
}

function History({ txs, goals, goalName, onEdit }: { txs: SavingsTransaction[]; goals: SavingsGoal[]; goalName: (id: ID | null) => string; onEdit: (t: SavingsTransaction) => void }) {
  const { today } = useFmt();
  const [period, setPeriod] = useState<'daily' | 'monthly' | 'all'>('all');
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [goal, setGoal] = useState('');
  const [type, setType] = useState('');
  const list = txs.filter((t) => (period === 'all' || (period === 'daily' ? t.date === day : monthKey(t.date) === month)) &&
    (!goal || t.goalId === goal || t.fromGoalId === goal) && (!type || t.type === type))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const exportCSV = () => {
    download(`bord-savings-${today}.csv`, toCSV(['Date', 'Goal', 'From goal', 'Type', 'Amount', 'Currency', 'Notes'],
      list.map((t) => [t.date, goalName(t.goalId), t.fromGoalId ? goalName(t.fromGoalId) : '', TYPE_LABEL[t.type], centsToInput(t.amount), t.currency, t.notes])), 'text/csv');
    toast('CSV exported');
  };
  return (
    <>
      <div className="toolbar">
        <Seg label="Period" value={period} onChange={setPeriod} options={[{ value: 'daily', label: 'Daily' }, { value: 'monthly', label: 'Monthly' }, { value: 'all', label: 'All Time' }]} />
        {period === 'daily' && <input type="date" className="input" style={{ width: 160 }} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" />}
        {period === 'monthly' && <input type="month" className="input" style={{ width: 160 }} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />}
        <select className="select" style={{ width: 'auto' }} value={goal} onChange={(e) => setGoal(e.target.value)} aria-label="Goal"><option value="">All goals</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <select className="select" style={{ width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">All types</option>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={exportCSV}><Download size={14} /> CSV</button>
      </div>
      {!list.length ? <div className="card"><Empty icon={<PiggyBank size={18} />} title="No transactions" body="Deposits, withdrawals and transfers appear here." /></div> :
        <div className="card" style={{ padding: '0 12px' }}>{list.map((t) => <TxRow key={t.id} tx={t} goalName={goalName} onEdit={() => onEdit(t)} />)}</div>}
    </>
  );
}

function Insights({ txs, goals }: { txs: SavingsTransaction[]; goals: SavingsGoal[] }) {
  const { prefs, money, date, today } = useFmt();
  const months = lastNMonths(today, 12);
  const mine = txs.filter((t) => t.currency === prefs.currency);
  const net = new Map<string, number>();
  for (const t of mine) net.set(monthKey(t.date), (net.get(monthKey(t.date)) ?? 0) + (t.type === 'withdrawal' ? -t.amount : t.type === 'transfer' ? 0 : t.amount));
  const contribMonths = months.filter((m) => net.has(m));
  const avg = contribMonths.length ? Math.round(contribMonths.reduce((s, m) => s + (net.get(m) ?? 0), 0) / contribMonths.length) : 0;
  return (
    <div className="stack">
      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <div className="stat"><div className="stat-label">Avg. net per active month</div><div className="stat-value">{money(avg)}</div><div className="stat-sub">last 12 months</div></div>
        <div className="stat"><div className="stat-label">Net this month</div><div className="stat-value">{money(net.get(today.slice(0, 7)) ?? 0, { sign: true })}</div></div>
      </div>
      <div className="card"><div className="card-head"><h3 className="card-title">Monthly net savings</h3></div>
        <Bars highlight={today.slice(0, 7)} format={(v) => money(v)} data={months.map((m) => ({ key: m, label: new Date(m + '-15').toLocaleDateString(prefs.locale, { month: 'short' }), value: Math.max(0, net.get(m) ?? 0) }))} />
        <p className="faint small" style={{ marginBottom: 0 }}>Months with net withdrawals show as zero.</p>
      </div>
      <div className="card">
        <div className="card-head"><h3 className="card-title">Goals</h3><span className="faint small">Completion dates are projections</span></div>
        {goals.filter((g) => g.target).map((g) => {
          const bal = goalBalance(txs, g.id, prefs.currency);
          const p = projectCompletion(txs, g.id, g.target, today);
          return (
            <div key={g.id} className="list-row">
              <IconBadge icon={g.icon} color={g.color} size={28} />
              <div className="main-col"><div className="title">{g.name}</div>
                <div className="meta">{bal >= g.target! ? 'Target reached' : `${money(g.target! - bal)} remaining`} · avg {money(p.avgMonthly)}/mo</div></div>
              <span className="small muted" style={{ textAlign: 'right' }}>{bal >= g.target! ? '—' : p.date ? <>Projected<br />{date(p.date)}</> : 'Not enough history'}</span>
            </div>
          );
        })}
        {!goals.some((g) => g.target) && <p className="faint">Add a target amount to a goal to see projections.</p>}
      </div>
    </div>
  );
}

function GoalDetail({ goal, txs, goalName, onClose, onTx, onEdit }: {
  goal: SavingsGoal; txs: SavingsTransaction[]; goalName: (id: ID | null) => string; onClose: () => void;
  onTx: (type: SavingsTxType, tx?: SavingsTransaction) => void; onEdit: () => void;
}) {
  const { prefs, money, date } = useFmt();
  const bal = goalBalance(txs, goal.id, prefs.currency);
  const pct = goalProgress(bal, goal.target);
  const mine = txs.filter((t) => t.goalId === goal.id || t.fromGoalId === goal.id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  return (
    <Drawer onClose={onClose} label={goal.name}>
      <div style={{ padding: 16 }} className="stack">
        <div className="row">
          <IconBadge icon={goal.icon} color={goal.color} size={40} />
          <div style={{ flex: 1, minWidth: 0 }}><h2 style={{ margin: 0, fontSize: 18 }}>{goal.name}</h2>{goal.description && <div className="faint small">{goal.description}</div>}</div>
          <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Goal actions" onClick={o}><MoreHorizontal size={16} /></button>} items={[
            { label: 'Edit goal', icon: <Pencil size={14} />, onClick: onEdit },
            { label: goal.archived ? 'Unarchive' : 'Archive', icon: <Archive size={14} />, onClick: () => put('savingsGoals', { ...goal, archived: !goal.archived }) },
            { sep: true, label: '' },
            { label: 'Delete goal…', icon: <Trash2 size={14} />, danger: true, onClick: async () => {
              if (await confirmDialog({ title: `Delete "${goal.name}"?`, body: `This also deletes its ${mine.length} transaction${mine.length === 1 ? '' : 's'} and reduces total savings by ${money(bal)}. Consider archiving instead.`, confirm: 'Delete', danger: true })) { await deleteGoal(goal.id); onClose(); }
            } },
          ]} />
          <button className="btn ghost sm" onClick={onClose}>Close</button>
        </div>
        <div>
          <div className="stat-value" style={{ fontSize: 28 }}><Tween value={bal} format={(v) => money(v)} /></div>
          {goal.target ? <div className="faint num">of {money(goal.target)} · {pct}%{goal.targetDate ? ` · target ${date(goal.targetDate)}` : ''}</div> : <div className="faint">General savings</div>}
        </div>
        {goal.target ? <Progress value={pct} color={pct >= 100 ? 'var(--success)' : goal.color} /> : null}
        {goal.target ? <div className="faint small">{bal >= goal.target ? (bal > goal.target ? `${money(bal - goal.target)} above target` : 'Target reached') : `${money(goal.target - bal)} remaining`}</div> : null}
        <div className="row wrap">
          <button className="btn primary" onClick={() => onTx('deposit')}><Plus size={15} /> Add</button>
          <button className="btn" onClick={() => onTx('withdrawal')}><Minus size={15} /> Withdraw</button>
          <button className="btn ghost" onClick={() => onTx('transfer')}><ArrowLeftRight size={15} /> Transfer</button>
        </div>
        <h3 className="section-title" style={{ marginTop: 8 }}>History</h3>
        {mine.length ? <div>{mine.map((t) => <TxRow key={t.id} tx={t} goalId={goal.id} goalName={goalName} onEdit={() => onTx(t.type, t)} />)}</div> : <p className="faint">No transactions yet.</p>}
      </div>
    </Drawer>
  );
}

function GoalEditor({ goal, onClose }: { goal?: SavingsGoal; onClose: () => void }) {
  const { prefs, today } = useFmt();
  const goals = useGoals();
  const [g, setG] = useState<SavingsGoal>(goal ?? { ...base(), name: '', target: null, targetDate: null, description: '', icon: 'piggy', color: '#E53935', order: goals.length, archived: false });
  const [target, setTarget] = useState(goal?.target ? centsToInput(goal.target) : '');
  const [start, setStart] = useState('');
  const [err, setErr] = useState('');
  const set = (c: Partial<SavingsGoal>) => setG((x) => ({ ...x, ...c }));
  async function save() {
    if (!g.name.trim()) return setErr('Name the goal');
    const t = target.trim() ? parseMoney(target) : null;
    if (target.trim() && (!t || t <= 0)) return setErr('Target must be a positive amount');
    const s = start.trim() ? parseMoney(start) : 0;
    if (s == null || s < 0) return setErr('Starting balance must be a valid amount');
    const saved = await put('savingsGoals', { ...g, name: g.name.trim(), target: t });
    if (!goal && s > 0) await addSavingsTx({ type: 'initial', goalId: saved.id, fromGoalId: null, amount: s, date: today, notes: 'Starting balance' });
    toast(goal ? 'Goal updated' : 'Goal created');
    onClose();
  }
  return (
    <Modal title={goal ? 'Edit goal' : 'New savings goal'} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <div className="stack">
        <Field label="Name"><input className="input" value={g.name} onChange={(e) => set({ name: e.target.value })} placeholder="Laptop Fund" maxLength={60} /></Field>
        <div className="grid2">
          <Field label={`Target (${prefs.currency})`} hint="Leave blank for general savings"><input className="input money num" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Optional" /></Field>
          <Field label="Target date"><input type="date" className="input" value={g.targetDate ?? ''} onChange={(e) => set({ targetDate: e.target.value || null })} /></Field>
        </div>
        {!goal && <Field label="Starting balance" hint="Recorded as an initial balance — not counted as spending"><input className="input money num" inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} placeholder="0.00" /></Field>}
        <Field label="Description"><input className="input" value={g.description} onChange={(e) => set({ description: e.target.value })} maxLength={300} /></Field>
        <Field label="Color"><ColorPicker value={g.color} onChange={(color) => set({ color })} /></Field>
        <Field label="Icon"><IconPicker value={g.icon} color={g.color} onChange={(icon) => set({ icon })} /></Field>
        {err && <div className="neg small" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
