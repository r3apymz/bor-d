import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, CalendarClock, Eye, EyeOff, LayoutGrid, Plus, Receipt, RotateCcw, Columns2 } from 'lucide-react';
import { Empty, Menu, Progress, Tween } from '../components/ui';
import { IconBadge } from '../components/Icon';
import { TemplateStrip } from '../components/Templates';
import { TemplateManager } from '../components/Templates';
import { useWallets } from '../components/Wallets';
import {
  setPrefs, useBudgets, useExpenseCategories, useExpenses, useFmt, useGoals, useProfile, useSavingsTx, useTasks, useWorkspaces, useTick,
} from '../db/hooks';
import { DEFAULT_DASHBOARD } from '../db/defaults';
import { goalBalance, goalProgress, inMonth, onDay, totalExpenses, totalSavings, pendingPay } from '../lib/calc';
import { relativeDay } from '../lib/dates';
import { cx, moveItem } from '../lib/util';
import { openQuickAdd, openTask } from '../state/ui';
import { setTaskDone } from '../db/actions';
import type { DashboardWidget, WidgetKind } from '../db/types';

const LABELS: Record<WidgetKind, string> = {
  summary: 'Summary', deadlines: 'Upcoming deadlines', recentExpenses: 'Recent expenses', goals: 'Savings goals', templates: 'Quick expenses', budget: 'Budget',
};

function greeting(h: number) { return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }

export default function Home() {
  useTick();
  const { prefs, money, date, today } = useFmt();
  const profile = useProfile();
  const expenses = useExpenses();
  const tasks = useTasks();
  const goals = useGoals().filter((g) => !g.archived);
  const txs = useSavingsTx();
  const workspaces = useWorkspaces();
  const cats = useExpenseCategories();
  const budgets = useBudgets();
  const wallets = useWallets();
  const pending = pendingPay(tasks, workspaces);
  const [editing, setEditing] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  const [manageTpl, setManageTpl] = useState(false);

  const layout: DashboardWidget[] = [
    ...prefs.dashboard.filter((w) => LABELS[w.id]),
    ...DEFAULT_DASHBOARD.filter((d) => !prefs.dashboard.some((w) => w.id === d.id)),
  ];
  const setLayout = (l: DashboardWidget[]) => setPrefs({ dashboard: l });

  const wsFilter = (id: string) => !prefs.homeWorkspaceIds.length || prefs.homeWorkspaceIds.includes(id);
  const activeWs = new Set(workspaces.filter((w) => !w.archived).map((w) => w.id));
  const openTasks = tasks.filter((t) => !t.done && !t.archived && activeWs.has(t.workspaceId) && wsFilter(t.workspaceId));
  const upcoming = openTasks.filter((t) => t.date).sort((a, b) => (a.date! + (a.time ?? '')).localeCompare(b.date! + (b.time ?? ''))).slice(0, 5);
  const recent = [...expenses].sort((a, b) => (b.date + (b.time ?? '') + b.createdAt).localeCompare(a.date + (a.time ?? '') + a.createdAt)).slice(0, 5);
  const shownGoals = (prefs.homeGoalIds.length ? goals.filter((g) => prefs.homeGoalIds.includes(g.id)) : goals).slice(0, 4);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: prefs.timezone }).format(new Date()));
  const todayTotal = totalExpenses(expenses, prefs.currency, onDay(today));
  const monthTotal = totalExpenses(expenses, prefs.currency, inMonth(today.slice(0, 7)));

  const widgets: Record<WidgetKind, () => JSX.Element | null> = {
    summary: () => (
      <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Stat primary label="Money left" cents={wallets.started ? wallets.total : undefined} value={wallets.started ? money(wallets.total) : 'Set up'} sub={wallets.started ? (pending > 0 ? `+${money(pending)} pending` : undefined) : 'Tell Bor/d how much you have'} subTone="muted" to="/expenses" />
        <Stat label="Spent today" cents={todayTotal} value={money(todayTotal)} to="/expenses" />
        <Stat label="Spent this month" cents={monthTotal} value={money(monthTotal)} to="/expenses?view=monthly" />
        <Stat label="Outstanding tasks" value={String(openTasks.length)} sub={openTasks.filter((t) => t.date && t.date < today).length ? `${openTasks.filter((t) => t.date && t.date < today).length} overdue` : undefined} to="/pendings" />
        <Stat label="Total savings" cents={totalSavings(txs, goals, prefs.currency)} value={money(totalSavings(txs, goals, prefs.currency))} to="/savings" />
      </div>
    ),
    deadlines: () => (
      <Card title="Upcoming deadlines" to="/pendings">
        {!upcoming.length ? <Empty icon={<CalendarClock size={18} />} title="Nothing due" body="Tasks with due dates show up here." action={<button className="btn sm" onClick={() => openQuickAdd('task')}>Create a task</button>} /> :
          upcoming.map((t) => {
            const rel = relativeDay(t.date!, today);
            return (
              <div key={t.id} className="list-row" style={{ minHeight: 44 }}>
                <input type="checkbox" className="check" checked={t.done} onChange={() => setTaskDone(t, true)} aria-label={`Complete ${t.name}`} />
                <div className="main-col"><button className="link-btn title" onClick={() => openTask(t.id)}>{t.name}</button>
                  <div className="meta">{workspaces.find((w) => w.id === t.workspaceId)?.name}</div></div>
                <span className={cx('small', t.date! < today ? 'neg' : t.date === today ? 'warn' : 'faint')}>{rel || date(t.date)}</span>
              </div>
            );
          })}
      </Card>
    ),
    recentExpenses: () => (
      <Card title="Recent expenses" to="/expenses">
        {!recent.length ? <Empty icon={<Receipt size={18} />} title="Create your first expense" action={<button className="btn sm" onClick={() => openQuickAdd('expense')}>Add expense</button>} /> :
          recent.map((e) => {
            const c = cats.find((x) => x.id === e.categoryId);
            return (
              <div key={e.id} className={cx('list-row', Date.now() - e.createdAt < 1500 && 'row-new')} style={{ minHeight: 44 }}>
                <IconBadge icon={c?.icon ?? 'circle'} color={c?.color ?? '#A3A3A3'} size={28} />
                <div className="main-col"><div className="title">{e.name}</div><div className="meta">{e.date === today ? 'Today' : date(e.date)}{c ? ` · ${c.name}` : ''}</div></div>
                <span className="amt">{money(e.amount, { currency: e.currency })}</span>
              </div>
            );
          })}
      </Card>
    ),
    goals: () => (
      <Card title="Savings goals" to="/savings">
        {!shownGoals.length ? <Empty icon={<LayoutGrid size={18} />} title="Set a savings goal" action={<Link className="btn sm" to="/savings">Open Savings</Link>} /> :
          shownGoals.map((g) => {
            const bal = goalBalance(txs, g.id, prefs.currency);
            const pct = goalProgress(bal, g.target);
            return (
              <div key={g.id} style={{ padding: '8px 0' }}>
                <div className="row" style={{ marginBottom: 6 }}><IconBadge icon={g.icon} color={g.color} size={24} /><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                  <span className="num small">{money(bal)}{g.target ? <span className="faint"> / {money(g.target, { compact: true })}</span> : null}</span></div>
                {g.target ? <Progress value={pct} color={pct >= 100 ? 'var(--success)' : g.color} /> : null}
              </div>
            );
          })}
      </Card>
    ),
    templates: () => (
      <div className="card">
        <div className="card-head"><h3 className="card-title">Quick expenses</h3><Link to="/expenses" className="btn ghost sm">View all</Link></div>
        <TemplateStrip favoritesOnly onManage={() => setManageTpl(true)} grid />
      </div>
    ),
    budget: () => {
      const rows = budgets.slice(0, 4);
      return (
        <Card title="Budget" to="/expenses">
          {!rows.length ? <p className="faint small" style={{ margin: 0 }}>No budgets set. Add limits from Expenses → Budgets.</p> : rows.map((b) => {
            const f = b.scope === 'daily' ? onDay(today) : inMonth(today.slice(0, 7));
            const spent = totalExpenses(expenses, prefs.currency, (e) => f(e) && (!b.categoryId || e.categoryId === b.categoryId));
            const pct = goalProgress(spent, b.amount);
            return (
              <div key={b.id} style={{ padding: '6px 0' }}>
                <div className="row small" style={{ marginBottom: 4 }}><span style={{ flex: 1 }}>{b.scope === 'daily' ? 'Today' : 'This month'} · {cats.find((c) => c.id === b.categoryId)?.name ?? 'All'}</span>
                  <span className={cx('num', pct >= 100 && 'neg')}>{money(spent)} / {money(b.amount, { compact: true })}</span></div>
                <Progress value={pct} color={pct >= 100 ? 'var(--danger)' : pct >= 80 ? 'var(--warning)' : 'var(--success)'} />
              </div>
            );
          })}
        </Card>
      );
    },
  };

  const name = profile.displayName.trim();
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{profile.greeting ? `${greeting(hour)}${name ? `, ${name}` : ''}` : 'Home'}<span className="slash">/</span></h1>
          <p className="page-sub">{date(today, true)}</p>
        </div>
        <div className="row">
          <button className={cx('btn', editing ? 'primary' : 'ghost')} onClick={() => setEditing((e) => !e)}>{editing ? 'Done' : 'Edit dashboard'}</button>
          {!editing && <Menu align="right" trigger={(o, r) => <button ref={r} className="btn primary" onClick={o}><Plus size={15} /> Quick add</button>} items={[
            { label: 'Expense', onClick: () => openQuickAdd('expense') },
            { label: 'Money in', onClick: () => openQuickAdd('income') },
            { label: 'Pending task', onClick: () => openQuickAdd('task') },
            { label: 'Savings contribution', onClick: () => openQuickAdd('savings') },
          ]} />}
        </div>
      </div>

      {editing && <DashboardEditor layout={layout} setLayout={setLayout} />}

      <div className="dash">
        {layout.filter((w) => w.visible || editing).map((w, i) => (
          <div key={w.id} className={cx((w.size === 'full' || w.id === 'summary') && 'full', editing && 'widget-edit', moved === w.id && 'widget-moved')} onAnimationEnd={() => moved === w.id && setMoved(null)} style={editing && !w.visible ? { opacity: 0.4 } : undefined}>
            {editing && (
              <div className="row small" style={{ marginBottom: 6 }}>
                <b style={{ flex: 1 }}>{LABELS[w.id]}</b>
                <button className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => { setMoved(w.id); setLayout(moveItem(layout, i, i - 1)); }}><ArrowUp size={14} /></button>
                <button className="btn ghost icon sm" aria-label="Move down" disabled={i === layout.length - 1} onClick={() => { setMoved(w.id); setLayout(moveItem(layout, i, i + 1)); }}><ArrowDown size={14} /></button>
                {w.id !== 'summary' && <button className="btn ghost icon sm" aria-label="Toggle width" title="Half / full width" onClick={() => setLayout(layout.map((x) => x.id === w.id ? { ...x, size: x.size === 'full' ? 'half' : 'full' } : x))}><Columns2 size={14} /></button>}
                <button className="btn ghost icon sm" aria-label={w.visible ? 'Hide widget' : 'Show widget'} onClick={() => setLayout(layout.map((x) => x.id === w.id ? { ...x, visible: !x.visible } : x))}>{w.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
              </div>
            )}
            {widgets[w.id]()}
          </div>
        ))}
      </div>
      {manageTpl && <TemplateManager onClose={() => setManageTpl(false)} />}
    </div>
  );
}

function DashboardEditor({ setLayout }: { layout: DashboardWidget[]; setLayout: (l: DashboardWidget[]) => void }) {
  const { prefs } = useFmt();
  const goals = useGoals().filter((g) => !g.archived);
  const workspaces = useWorkspaces().filter((w) => !w.archived);
  const toggle = (arr: string[], id: string, all: string[]) => {
    const cur = arr.length ? arr : all;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    return next.length === all.length ? [] : next;
  };
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row wrap" style={{ gap: 18 }}>
        <div style={{ flex: '1 1 220px' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>Goals shown on Home</div>
          <div className="row wrap">{goals.length ? goals.map((g) => {
            const on = !prefs.homeGoalIds.length || prefs.homeGoalIds.includes(g.id);
            return <button key={g.id} className={cx('btn sm', on ? '' : 'ghost')} aria-pressed={on} onClick={() => setPrefs({ homeGoalIds: toggle(prefs.homeGoalIds, g.id, goals.map((x) => x.id)) })}>{on ? '✓ ' : ''}{g.name}</button>;
          }) : <span className="faint small">No goals yet</span>}</div>
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>Workspaces in deadlines</div>
          <div className="row wrap">{workspaces.map((w) => {
            const on = !prefs.homeWorkspaceIds.length || prefs.homeWorkspaceIds.includes(w.id);
            return <button key={w.id} className={cx('btn sm', on ? '' : 'ghost')} aria-pressed={on} onClick={() => setPrefs({ homeWorkspaceIds: toggle(prefs.homeWorkspaceIds, w.id, workspaces.map((x) => x.id)) })}>{on ? '✓ ' : ''}{w.name}</button>;
          })}</div>
        </div>
        <div style={{ alignSelf: 'flex-end' }}>
          <button className="btn ghost" onClick={() => { setLayout(DEFAULT_DASHBOARD); setPrefs({ homeGoalIds: [], homeWorkspaceIds: [] }); }}><RotateCcw size={14} /> Restore default</button>
        </div>
      </div>
      <p className="faint small" style={{ margin: '10px 0 0' }}>Pin favorite expense templates from the template manager (★).</p>
    </div>
  );
}

function Stat({ label, value, sub, to, subTone = 'neg', primary, cents }: { label: string; value: string; sub?: string; to: string; subTone?: 'neg' | 'muted'; primary?: boolean; cents?: number }) {
  const { money } = useFmt();
  return (
    <Link to={to} className={cx('stat', primary && 'primary')} style={{ textDecoration: 'none', color: 'inherit' }}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{cents != null ? <Tween value={cents} format={(v) => money(v)} /> : value}</div>
      {sub && <div className={cx('stat-sub', subTone === 'neg' && 'neg')}>{sub}</div>}
    </Link>
  );
}
function Card({ title, to, children }: { title: string; to: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <div className="card-head"><h3 className="card-title">{title}</h3><Link to={to} className="btn ghost sm">View all</Link></div>
      {children}
    </section>
  );
}
