import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ChevronLeft, ChevronRight, Download, Filter, MoreHorizontal, Plus, Receipt, Search, Settings2, Trash2, ArrowUpDown, Columns3, Tags, Wallet, Gauge, Zap,
} from 'lucide-react';
import { CommitInput, Empty, Menu, Modal, Progress, Seg, Tween } from '../components/ui';
import { IconBadge } from '../components/Icon';
import { TemplateManager, TemplateStrip } from '../components/Templates';
import { WalletStrip, useWalletTx } from '../components/Wallets';
import { ExpenseForm } from '../components/forms';
import { BudgetManager, ExpenseCategoryManager, PaymentMethodManager } from '../components/Managers';
import { Bars, DayBars, HBars } from '../components/Charts';
import { setPrefs, useBudgets, useExpenseCategories, useExpenses, useFmt, useIsMobile, usePaymentMethods } from '../db/hooks';
import { bulkPut, patch, remove, restore } from '../db/repo';
import type { Expense, ID } from '../db/types';
import { incomeTotal, byCategory, byMonth, goalProgress, inMonth, inRange, lastNMonths, onDay, totalExpenses } from '../lib/calc';
import { addDays, addMonths, daysInMonth, diffDays, fmtMonth } from '../lib/dates';
import { centsToInput, parseMoney } from '../lib/money';
import { toCSV } from '../lib/csv';
import { cx, download } from '../lib/util';
import { confirmDialog, toast } from '../state/ui';

type View = 'daily' | 'monthly' | 'all';
const COLS = [
  { key: 'name', label: 'Name', w: 220 }, { key: 'amount', label: 'Amount', w: 120 }, { key: 'category', label: 'Category', w: 160 },
  { key: 'date', label: 'Date', w: 130 }, { key: 'payment', label: 'Paid from', w: 140 }, { key: 'notes', label: 'Notes', w: 220 },
] as const;
type ColKey = (typeof COLS)[number]['key'];

export default function Expenses() {
  const { prefs, money, date, today, time } = useFmt();
  const [params, setParams] = useSearchParams();
  const mobile = useIsMobile();
  const all = useExpenses();
  const cats = useExpenseCategories();
  const methods = usePaymentMethods();
  const budgets = useBudgets();
  const view = (params.get('view') as View) || 'daily';
  const setView = (v: View) => { params.set('view', v); setParams(params, { replace: true }); };
  const [tab, setTab] = useState<'overview' | 'insights'>('overview');
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [catFilter, setCatFilter] = useState<string>('');
  const [pmFilter, setPmFilter] = useState<string>('');
  const [sort, setSort] = useState<{ key: ColKey; dir: 1 | -1 }>({ key: 'date', dir: -1 });
  const [sel, setSel] = useState<Set<ID>>(new Set());
  const [modal, setModal] = useState<null | 'add' | 'templates' | 'cats' | 'methods' | 'budgets' | 'bulkcat'>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const drag = useRef<{ key: string; x: number; w: number } | null>(null);
  const savedWidths = JSON.stringify(prefs.expenseColumns.widths);
  useEffect(() => setWidths(JSON.parse(savedWidths)), [savedWidths]);

  const cur = prefs.currency;
  const walletTx = useWalletTx();
  const periodFilter = view === 'daily' ? onDay(day) : view === 'monthly' ? inMonth(month) : inRange(from || null, to || null);
  const period = all.filter(periodFilter);
  const otherCurrency = period.filter((e) => e.currency !== cur).length;
  const total = totalExpenses(period, cur);
  const catMap = byCategory(period, cur);
  const catRows = [...catMap.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => {
    const c = cats.find((x) => x.id === id);
    return { key: id ?? 'none', label: c?.name ?? 'Uncategorized', value: v, color: c?.color ?? '#737373' };
  });
  const catName = (id: ID | null) => cats.find((c) => c.id === id)?.name ?? '';
  const pmName = (id: ID | null) => methods.find((m) => m.id === id)?.name ?? '';

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = period.filter((e) => (!s || e.name.toLowerCase().includes(s) || e.notes.toLowerCase().includes(s)) &&
      (!catFilter || (catFilter === 'none' ? !e.categoryId : e.categoryId === catFilter)) && (!pmFilter || e.paymentMethodId === pmFilter));
    const val = (e: Expense): string | number => sort.key === 'amount' ? e.amount : sort.key === 'date' ? e.date + (e.time ?? '') + e.createdAt
      : sort.key === 'category' ? catName(e.categoryId) : sort.key === 'payment' ? pmName(e.paymentMethodId) : sort.key === 'notes' ? e.notes : e.name.toLowerCase();
    return list.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [period, q, catFilter, pmFilter, sort, cats, methods]); // eslint-disable-line

  const selected = rows.filter((r) => sel.has(r.id));
  async function bulkDelete(ids: ID[]) {
    if (ids.length > 1 && !(await confirmDialog({ title: `Delete ${ids.length} expenses?`, body: 'You can undo this right after.', confirm: 'Delete', danger: true }))) return;
    await remove('expenses', ids);
    setSel(new Set());
    toast(`${ids.length} expense${ids.length > 1 ? 's' : ''} deleted`, { undo: () => restore('expenses', ids) });
  }
  function exportCSV(list = rows) {
    download(`bord-expenses-${today}.csv`, toCSV(['Name', 'Amount', 'Currency', 'Category', 'Date', 'Time', 'Payment method', 'Notes'],
      list.map((e) => [e.name, centsToInput(e.amount), e.currency, catName(e.categoryId), e.date, e.time ?? '', pmName(e.paymentMethodId), e.notes])), 'text/csv');
    toast('CSV exported');
  }

  // ----- stats per view -----
  let stats: { label: string; value: string; sub?: string; primary?: boolean; cents?: number }[];
  if (view === 'daily') {
    stats = [
      { label: day === today ? 'Spent today' : 'Spent', value: money(total), primary: true, cents: total },
      { label: 'Transactions', value: String(period.length) },
      { label: 'Top category', value: catRows[0]?.label ?? '—', sub: catRows[0] ? money(catRows[0].value) : undefined },
    ];
  } else if (view === 'monthly') {
    const days = month === today.slice(0, 7) ? Number(today.slice(8)) : daysInMonth(month);
    const income = incomeTotal(walletTx, cur, inMonth(month));
    stats = [
      { label: 'Money in', value: money(income) },
      { label: 'Spent', value: money(total), primary: true, cents: total },
      { label: 'Net', value: money(income - total, { sign: true }), sub: income ? undefined : 'No money in recorded' },
      { label: 'Daily average', value: money(Math.round(total / Math.max(1, days))) },
      { label: 'Highest category', value: catRows[0]?.label ?? '—', sub: catRows[0] ? money(catRows[0].value) : undefined },
    ];
  } else {
    const ms = byMonth(period.filter((e) => e.currency === cur));
    stats = [
      { label: from || to ? 'Spent in range' : 'Spent all time', value: money(total), primary: true, cents: total },
      { label: 'Transactions', value: String(period.length) },
      { label: 'Monthly average', value: money(Math.round(total / Math.max(1, ms.size))), sub: `${ms.size} month${ms.size === 1 ? '' : 's'} with spending` },
    ];
  }
  // ----- hero: this month's spending, daily bars, change vs the same days last month -----
  const thisMonth = today.slice(0, 7);
  const todayDay = Number(today.slice(8));
  const heroMonth = totalExpenses(all, cur, inMonth(thisMonth));
  const heroDays = Array.from({ length: daysInMonth(thisMonth) }, (_, i) => totalExpenses(all, cur, onDay(`${thisMonth}-${String(i + 1).padStart(2, '0')}`)));
  const lastMonth = addMonths(thisMonth + '-01', -1).slice(0, 7);
  const lastMTD = totalExpenses(all, cur, (e) => inMonth(lastMonth)(e) && Number(e.date.slice(8)) <= todayDay);
  const heroDelta = lastMTD > 0 ? Math.round(((heroMonth - lastMTD) * 1000) / lastMTD) / 10 : null;
  const listKey = [view, day, month, from, to, catFilter, pmFilter].join('|');
  const isNew = (e: Expense) => Date.now() - e.createdAt < 1500;
  const quickAdd = (
    <>
      <div className="section-head"><h2>Quick Add<span className="slash">/</span></h2><button className="btn ghost sm" onClick={() => setModal('templates')}>Manage</button></div>
      <TemplateStrip onManage={() => setModal('templates')} grid />
    </>
  );
  const relevantBudgets = prefs.showBudgets ? budgets.filter((b) => (view === 'daily' ? b.scope === 'daily' : view === 'monthly' ? b.scope === 'monthly' : false)) : [];

  return (
    <div className="page">
      <div className="hero">
        <h1 className="eyebrow hero-eyebrow">Expenses<span className="slash">/</span></h1>
        <div className="hero-figure">
          <div className="hero-amount"><Tween value={heroMonth} format={(v) => money(v)} /></div>
          <div className="hero-sub">Total spent this month</div>
        </div>
        <div className="row hero-actions">
          <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon" aria-label="Expense settings" onClick={o}><Settings2 size={16} /></button>} items={[
            { label: 'Manage templates', icon: <Zap size={14} />, onClick: () => setModal('templates') },
            { label: 'Categories', icon: <Tags size={14} />, onClick: () => setModal('cats') },
            { label: 'Wallets & payment methods', icon: <Wallet size={14} />, onClick: () => setModal('methods') },
            { label: 'Budgets', icon: <Gauge size={14} />, onClick: () => setModal('budgets') },
            { sep: true, label: '' },
            { label: 'Export CSV (current view)', icon: <Download size={14} />, onClick: () => exportCSV() },
            { label: 'Export CSV (all expenses)', icon: <Download size={14} />, onClick: () => exportCSV(all) },
          ]} />
          <button className="btn primary lg" onClick={() => setModal('add')}><Plus size={18} /> <span>Add</span></button>
        </div>
        {heroMonth > 0 && <div className="hero-chart">
          <DayBars values={heroDays} today={Number(today.slice(8))} label={`Daily spending this month, ${money(heroMonth)} so far`} />
          {heroDelta != null && (
            <div className="hero-delta"><b className={heroDelta > 0 ? 'neg' : 'pos'}>{heroDelta > 0 ? '+' : ''}{heroDelta}%</b>vs. last month</div>
          )}
        </div>}
      </div>

      <WalletStrip />

      <div className="row wrap" style={{ margin: '20px 0 12px', justifyContent: 'space-between' }}>
        <Seg<View> label="Period" value={view} onChange={(v) => { setView(v); setSel(new Set()); }} options={[{ value: 'daily', label: 'Daily' }, { value: 'monthly', label: 'Monthly' }, { value: 'all', label: 'All Time' }]} />
        <Seg quiet label="Section" value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Overview' }, { value: 'insights', label: 'Insights' }]} />
      </div>

      <div className="row wrap" style={{ marginBottom: 14 }}>
        {view === 'daily' && <>
          <button className="btn icon" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}><ChevronLeft size={16} /></button>
          <input type="date" className="input" style={{ width: 170 }} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Date" />
          <button className="btn icon" aria-label="Next day" onClick={() => setDay(addDays(day, 1))}><ChevronRight size={16} /></button>
          <span className="muted">{day === today ? 'Today' : date(day, true)}</span>
          {day !== today && <button className="btn ghost sm" onClick={() => setDay(today)}>Today</button>}
        </>}
        {view === 'monthly' && <>
          <button className="btn icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month + '-01', -1).slice(0, 7))}><ChevronLeft size={16} /></button>
          <input type="month" className="input" style={{ width: 170 }} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
          <button className="btn icon" aria-label="Next month" onClick={() => setMonth(addMonths(month + '-01', 1).slice(0, 7))}><ChevronRight size={16} /></button>
          <span className="muted">{fmtMonth(month, prefs.locale)}</span>
        </>}
        {view === 'all' && <>
          <span className="muted small">From</span><input type="date" className="input" style={{ width: 160 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <span className="muted small">to</span><input type="date" className="input" style={{ width: 160 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
          {(from || to) && <button className="btn ghost sm" onClick={() => { setFrom(''); setTo(''); }}>Clear range</button>}
        </>}
      </div>

      {otherCurrency > 0 && <div className="banner">{otherCurrency} record{otherCurrency > 1 ? 's' : ''} in other currencies {otherCurrency > 1 ? 'are' : 'is'} listed but not included in {cur} totals.</div>}

      {tab === 'overview' ? <>
        <div className="stats" style={{ gridTemplateColumns: mobile ? undefined : 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          {stats.map((s) => <div key={s.label} className={cx('stat', s.primary && 'primary')}><div className="stat-label">{s.label}</div><div className={cx('stat-value', !/\d/.test(s.value) && 'is-text')}>{s.cents != null ? <Tween value={s.cents} format={(v) => money(v)} /> : s.value}</div>{s.sub && <div className="stat-sub">{s.sub}</div>}</div>)}
        </div>

        {quickAdd}

        {relevantBudgets.length > 0 && (
          <div className="card" style={{ marginTop: 12 }}>
            {relevantBudgets.map((b) => {
              const spent = totalExpenses(period, cur, (e) => !b.categoryId || e.categoryId === b.categoryId);
              const pct = goalProgress(spent, b.amount);
              const left = b.amount - spent;
              return (
                <div key={b.id} style={{ padding: '6px 0' }}>
                  <div className="row small" style={{ marginBottom: 5 }}>
                    <span style={{ flex: 1 }}>{b.scope === 'daily' ? 'Daily' : 'Monthly'} budget · {catName(b.categoryId) || 'All spending'}</span>
                    <span className={cx('num', left < 0 ? 'neg' : 'muted')}>{left < 0 ? `${money(-left)} over` : `${money(left)} left`} · {pct}%</span>
                  </div>
                  <Progress value={pct} color={pct >= 100 ? 'var(--danger)' : pct >= 80 ? 'var(--warning)' : 'var(--success)'} />
                </div>
              );
            })}
          </div>
        )}

        {catRows.length > 1 && view !== 'all' && (
          <details className="card" style={{ marginTop: 12 }}>
            <summary className="card-title" style={{ cursor: 'pointer' }}>By category</summary>
            <div style={{ marginTop: 8 }}><HBars rows={catRows} format={(v) => money(v)} total={total} /></div>
          </details>
        )}

        <div className="section-head"><h2>Transactions<span className="slash">/</span></h2></div>
        <div className="toolbar" style={{ marginTop: 0 }}>
          <div className="search"><Search size={14} /><input className="input" placeholder="Search expenses" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search expenses" /></div>
          <Menu trigger={(o, r) => <button ref={r} className={cx('btn sm', !(catFilter || pmFilter) && 'ghost')} onClick={o}><Filter size={14} /> Filter{catFilter || pmFilter ? ' •' : ''}</button>} items={() => [
            { heading: true, label: 'Category' },
            { label: 'Any', checked: !catFilter, onClick: () => setCatFilter('') },
            { label: 'Uncategorized', checked: catFilter === 'none', onClick: () => setCatFilter('none') },
            ...cats.map((c) => ({ label: c.name, checked: catFilter === c.id, onClick: () => setCatFilter(c.id) })),
            { heading: true, label: 'Paid from' },
            { label: 'Any', checked: !pmFilter, onClick: () => setPmFilter('') },
            ...methods.map((m) => ({ label: m.name, checked: pmFilter === m.id, onClick: () => setPmFilter(m.id) })),
          ]} />
          {mobile && <Menu trigger={(o, r) => <button ref={r} className="btn ghost sm" onClick={o}><ArrowUpDown size={14} /> Sort</button>} items={() =>
            ([['date', 'Date'], ['amount', 'Amount'], ['name', 'Name'], ['category', 'Category']] as [ColKey, string][]).flatMap(([k, l]) => [
              { label: `${l} ↓`, checked: sort.key === k && sort.dir === -1, onClick: () => setSort({ key: k, dir: -1 }) },
              { label: `${l} ↑`, checked: sort.key === k && sort.dir === 1, onClick: () => setSort({ key: k, dir: 1 }) },
            ])} />}
          {!mobile && <Menu trigger={(o, r) => <button ref={r} className="btn ghost sm" onClick={o}><Columns3 size={14} /> Columns</button>} items={() => COLS.filter((c) => c.key !== 'name').map((c) => ({
            label: c.label, checked: !prefs.expenseColumns.hidden.includes(c.key),
            onClick: () => { const h = prefs.expenseColumns.hidden; setPrefs({ expenseColumns: { ...prefs.expenseColumns, hidden: h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key] } }); },
          }))} />}
          <span className="spacer" />
          <span className="faint small num">{rows.length} shown · {money(totalExpenses(rows, cur))}</span>
        </div>

        {selected.length > 0 && (
          <div className="bulkbar">
            <b>{selected.length} selected</b><span className="spacer" />
            <button className="btn sm" onClick={() => setModal('bulkcat')}>Set category</button>
            <Menu trigger={(o, r) => <button ref={r} className="btn sm" onClick={o}>Set paid from</button>} items={methods.map((m) => ({ label: m.name, onClick: () => bulkPut('expenses', selected.map((e) => ({ ...e, paymentMethodId: m.id }))) }))} />
            <button className="btn sm" onClick={() => exportCSV(selected)}>Export</button>
            <button className="btn sm danger" onClick={() => bulkDelete(selected.map((e) => e.id))}><Trash2 size={14} /> Delete</button>
            <button className="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button>
          </div>
        )}

        {!rows.length ? (
          <div className="card"><Empty icon={<Receipt size={18} />} title={all.length ? 'No expenses here' : 'Create your first expense'}
            body={all.length ? 'Nothing matches this period or filter.' : 'Tap a template above or add one manually.'}
            action={<button className="btn primary" onClick={() => setModal('add')}>Add expense</button>} /></div>
        ) : mobile ? (
          <div key={listKey} className="view-fade">{mobileList(rows, sort.key === 'date', setEditing)}</div>
        ) : (
          <div key={listKey} className="view-fade">{expenseTable(rows, setEditing, (id) => bulkDelete([id]))}</div>
        )}
      </> : <>{quickAdd}{insights()}</>}

      {modal === 'add' && <Modal title="Add expense" onClose={() => setModal(null)}><ExpenseForm initial={{ date: view === 'daily' ? day : undefined }} onDone={() => setModal(null)} /></Modal>}
      {editing && (
        <Modal title="Expense" onClose={() => setEditing(null)}>
          <ExpenseForm initial={editing} onDone={() => setEditing(null)} />
          <div className="row" style={{ marginTop: 10, borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
            <span className="faint small">Recorded {date(editing.date)} {time(editing.time)}{editing.templateId ? ' · from template' : ''}</span><span className="spacer" />
            <button className="btn ghost sm danger" onClick={() => { const id = editing.id; setEditing(null); void bulkDelete([id]); }}><Trash2 size={14} /> Delete</button>
          </div>
        </Modal>
      )}
      {modal === 'templates' && <TemplateManager onClose={() => setModal(null)} />}
      {modal === 'cats' && <ExpenseCategoryManager onClose={() => setModal(null)} />}
      {modal === 'methods' && <PaymentMethodManager onClose={() => setModal(null)} />}
      {modal === 'budgets' && <BudgetManager onClose={() => setModal(null)} />}
      {modal === 'bulkcat' && (
        <Modal title={`Set category for ${selected.length}`} onClose={() => setModal(null)}>
          {[{ id: null, name: 'Uncategorized', color: '#737373', icon: 'circle' }, ...cats].map((c) => (
            <button key={c.id ?? 'none'} className="list-row" onClick={async () => { await bulkPut('expenses', selected.map((e) => ({ ...e, categoryId: c.id }))); setModal(null); toast('Updated'); }}>
              <IconBadge icon={c.icon} color={c.color} size={26} /><span className="main-col">{c.name}</span>
            </button>
          ))}
        </Modal>
      )}
    </div>
  );

  function mobileList(rows: Expense[], sortByDate: boolean, onOpen: (e: Expense) => void) {
    const groups = new Map<string, Expense[]>();
    for (const e of rows) { const k = sortByDate ? e.date : '_'; groups.set(k, [...(groups.get(k) ?? []), e]); }
    return (
      <div className="card" style={{ padding: '0 12px' }}>
        {[...groups.entries()].map(([d, list]) => (
          <div key={d}>
            {sortByDate && <div className="group-label"><span>{d === today ? 'Today' : date(d, true)}</span><span className="num">{money(totalExpenses(list, cur))}</span></div>}
            {list.map((e) => {
              const c = cats.find((x) => x.id === e.categoryId);
              return (
                <button key={e.id} className={cx('list-row', isNew(e) && 'row-new')} onClick={() => onOpen(e)}>
                  <IconBadge icon={c?.icon ?? 'circle'} color={c?.color ?? '#737373'} />
                  <div className="main-col"><div className="title">{e.name}</div><div className="meta">{[c?.name, pmName(e.paymentMethodId), time(e.time)].filter(Boolean).join(' · ')}</div></div>
                  <span className="amt">{money(e.amount, { currency: e.currency })}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    );
  }

  function expenseTable(rows: Expense[], onOpen: (e: Expense) => void, onDelete: (id: ID) => void) {
    const visible = COLS.filter((c) => !prefs.expenseColumns.hidden.includes(c.key));
    const w = (k: string, d: number) => widths[k] ?? d;
    const allSel = rows.length > 0 && rows.every((r) => sel.has(r.id));
    const startResize = (e: React.PointerEvent, key: string, cur: number) => {
      e.preventDefault(); e.stopPropagation();
      drag.current = { key, x: e.clientX, w: cur };
      let latest = widths;
      const move = (ev: PointerEvent) => { if (!drag.current) return; latest = { ...latest, [key]: Math.max(70, drag.current.w + ev.clientX - drag.current.x) }; setWidths(latest); };
      const up = () => { drag.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setPrefs({ expenseColumns: { ...prefs.expenseColumns, widths: latest } }); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    };
    return (
      <div className="table-wrap">
        <table className="db" style={{ minWidth: 40 + 44 + visible.reduce((s, c) => s + w(c.key, c.w), 0) }}>
          <colgroup><col style={{ width: 40 }} />{visible.map((c) => <col key={c.key} style={{ width: w(c.key, c.w) }} />)}<col style={{ width: 44 }} /></colgroup>
          <thead><tr>
            <th><input type="checkbox" className="check sel" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="Select all" /></th>
            {visible.map((c) => (
              <th key={c.key} className={c.key === 'amount' ? 'num' : undefined} aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                <button className="sort" onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (-sort.dir as 1 | -1) : c.key === 'amount' || c.key === 'date' ? -1 : 1 })}>
                  {c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                </button>
                <span className="resizer" onPointerDown={(e) => startResize(e, c.key, w(c.key, c.w))} role="separator" aria-label={`Resize ${c.label}`} />
              </th>
            ))}
            <th />
          </tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className={cx(sel.has(e.id) && 'selected', isNew(e) && 'row-new')}>
                <td><input type="checkbox" className="check sel" checked={sel.has(e.id)} aria-label={`Select ${e.name}`}
                  onChange={() => { const s = new Set(sel); s.has(e.id) ? s.delete(e.id) : s.add(e.id); setSel(s); }} /></td>
                {visible.map((c) => <td key={c.key} className={cx('edit', c.key === 'amount' && 'num')}>{cell(e, c.key)}</td>)}
                <td>
                  <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Row actions" onClick={o}><MoreHorizontal size={15} /></button>} items={[
                    { label: 'Open details', onClick: () => onOpen(e) },
                    { label: 'Delete', danger: true, icon: <Trash2 size={14} />, onClick: () => onDelete(e.id) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function cell(e: Expense, k: ColKey) {
    switch (k) {
      case 'name': return <CommitInput value={e.name} aria-label="Name" onCommit={(v) => v.trim() && patch<Expense>('expenses', e.id, { name: v.trim() })} />;
      case 'amount': return <CommitInput value={centsToInput(e.amount)} aria-label="Amount" inputMode="decimal" className="cell-input num" style={{ textAlign: 'right' }}
        onCommit={(v) => { const c = parseMoney(v); if (c && c > 0) patch<Expense>('expenses', e.id, { amount: c }); else toast('Invalid amount', { tone: 'error' }); }} />;
      case 'category': return (
        <select className="cell-input" value={e.categoryId ?? ''} aria-label="Category" onChange={(ev) => patch<Expense>('expenses', e.id, { categoryId: ev.target.value || null })}>
          <option value="">—</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>);
      case 'date': return <input type="date" className="cell-input" value={e.date} aria-label="Date" onChange={(ev) => ev.target.value && patch<Expense>('expenses', e.id, { date: ev.target.value })} />;
      case 'payment': return (
        <select className="cell-input" value={e.paymentMethodId ?? ''} aria-label="Payment method" onChange={(ev) => patch<Expense>('expenses', e.id, { paymentMethodId: ev.target.value || null })}>
          <option value="">—</option>{methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>);
      case 'notes': return <CommitInput value={e.notes} aria-label="Notes" placeholder="" onCommit={(v) => patch<Expense>('expenses', e.id, { notes: v })} />;
    }
  }

  function insights() {
    const months = lastNMonths(today, 12);
    const mine = all.filter((e) => e.currency === cur);
    const bm = byMonth(mine);
    const thisM = bm.get(today.slice(0, 7)) ?? 0;
    const lastM = bm.get(addMonths(today, -1).slice(0, 7)) ?? 0;
    const allCats = [...byCategory(all, cur).entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => {
      const c = cats.find((x) => x.id === id);
      return { key: id ?? 'none', label: c?.name ?? 'Uncategorized', value: v, color: c?.color ?? '#737373' };
    });
    const last30 = totalExpenses(mine, cur, (e) => diffDays(e.date, today) >= 0 && diffDays(e.date, today) < 30);
    const change = lastM ? Math.round(((thisM - lastM) * 100) / lastM) : null;
    return (
      <div className="stack">
        <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <div className="stat"><div className="stat-label">This month</div><div className="stat-value">{money(thisM)}</div>
            <div className="stat-sub">{change == null ? 'No data for last month' : `${change > 0 ? '+' : ''}${change}% vs last month`}</div></div>
          <div className="stat"><div className="stat-label">Last month</div><div className="stat-value">{money(lastM)}</div></div>
          <div className="stat"><div className="stat-label">30-day daily average</div><div className="stat-value">{money(Math.round(last30 / 30))}</div></div>
        </div>
        <div className="card"><div className="card-head"><h3 className="card-title">Monthly spending</h3></div>
          <Bars highlight={today.slice(0, 7)} format={(v) => money(v)} data={months.map((m) => ({ key: m, label: new Date(m + '-15').toLocaleDateString(prefs.locale, { month: 'short' }), value: bm.get(m) ?? 0 }))} />
        </div>
        <div className="card"><div className="card-head"><h3 className="card-title">All-time by category</h3></div>
          {allCats.length ? <HBars rows={allCats} format={(v) => money(v)} total={totalExpenses(all, cur)} /> : <p className="faint">No data yet.</p>}
        </div>
      </div>
    );
  }
}
