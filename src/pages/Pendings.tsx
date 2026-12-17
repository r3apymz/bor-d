import { useMemo, useState } from 'react';
import {
  Archive, ArrowDown, ArrowUp, Bookmark, CalendarDays, CheckSquare, ChevronLeft, ChevronRight, Columns3, Download, FileUp, Kanban, LayoutList,
  MoreHorizontal, Plus, Search, Settings2, Table2, Tags, Trash2, X, SlidersHorizontal,
} from 'lucide-react';
import { CommitInput, Empty, Field, Menu, Modal, Switch, type MenuItem } from '../components/ui';
import { TaskCategoryManager } from '../components/Managers';
import { NotionImport } from './NotionImport';
import { PropEditor, htmlToText } from './TaskDetail';
import {
  setPrefs, useCustomProps, usePaymentMethods, useFmt, useIsMobile, useSavedViews, useTaskCategories, useTasks, useWorkspaces,
} from '../db/hooks';
import { base, bulkPut, patch, put, remove, restore } from '../db/repo';
import { db } from '../db/db';
import { createWorkspace, DEFAULT_STATUSES, TASK_PRESETS } from '../db/defaults';
import { deleteWorkspace, newTask, setTaskDone, setTaskStatus } from '../db/actions';
import type { CustomProperty, ID, PropType, SavedView, Task, TaskCategory, TaskLayout, TaskTab, Workspace } from '../db/types';
import { addMonths, fromISO, relativeDay, toISO } from '../lib/dates';
import { toCSV } from '../lib/csv';
import { cx, download, moveItem } from '../lib/util';
import { confirmDialog, lingerTask, openQuickAdd, openTask, toast, useLinger } from '../state/ui';
import { haptic } from '../lib/motion';
import { changeTaskProp } from '../components/payout';
import { useWalletTx } from '../components/Wallets';
import { pendingPay } from '../lib/calc';

const ALL = '__all';
const TABS: { id: TaskTab; label: string }[] = [
  { id: 'all', label: 'ALL' }, { id: 'open', label: 'UNACCOMPLISHED' }, { id: 'done', label: 'COMPLETE' }, { id: 'unscheduled', label: 'UNSCHEDULED' }, { id: 'category', label: 'CATEGORY' },
];
const BUILTIN_COLS = [
  { key: 'date', label: 'Date', w: 130 }, { key: 'category', label: 'Category', w: 150 }, { key: 'notes', label: 'Notes', w: 220 },
  { key: 'status', label: 'Status', w: 130 }, { key: 'priority', label: 'Priority', w: 100 },
];
const PRIORITY = ['', 'Low', 'Medium', 'High'];

interface Ctx {
  ws: Workspace | null; workspaces: Workspace[]; cats: TaskCategory[]; props: CustomProperty[]; today: string;
  date: (d: string | null) => string; time: (t: string | null) => string; hidden: string[];
  hideDone: boolean; // current view drops completed tasks (they fade out first)
  money: (c: number) => string;
}

export default function Pendings() {
  const { prefs, today, date, time, money } = useFmt();
  const mobile = useIsMobile();
  const allWs = useWorkspaces();
  const workspaces = allWs.filter((w) => !w.archived);
  const tasks = useTasks();
  const allCats = useTaskCategories();
  const allProps = useCustomProps();
  const savedViews = useSavedViews();
  const [wsId, setWsId] = useState<string>(() => sessionStorage.getItem('bord.ws') ?? prefs.defaultWorkspaceId ?? '');
  const [tab, setTab] = useState<TaskTab>('open');
  const [viewId, setViewId] = useState<ID | null>(null);
  const [layoutOverride, setLayoutOverride] = useState<TaskLayout | null>(null);
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [sel, setSel] = useState<Set<ID>>(new Set());
  const [modal, setModal] = useState<null | 'workspaces' | 'cats' | 'props' | 'import' | 'saveView'>(null);
  const [calMonth, setCalMonth] = useState(today.slice(0, 7));
  const lingering = useLinger((st) => st.ids);
  const walletTxLive = useWalletTx();

  const curId = wsId === ALL ? ALL : workspaces.find((w) => w.id === wsId)?.id ?? workspaces[0]?.id ?? ALL;
  const ws = curId === ALL ? null : workspaces.find((w) => w.id === curId) ?? null;
  const pickWs = (id: string) => { setWsId(id); sessionStorage.setItem('bord.ws', id); setSel(new Set()); setViewId(null); };
  const layout: TaskLayout = layoutOverride ?? ws?.layout ?? (mobile ? 'list' : 'table');
  const setLayout = (l: TaskLayout) => { setLayoutOverride(null); if (ws) void patch<Workspace>('workspaces', ws.id, { layout: l }); else setLayoutOverride(l); };
  const cats = ws ? allCats.filter((c) => c.workspaceId === ws.id) : allCats;
  const props = ws ? allProps.filter((p) => p.workspaceId === ws.id) : [];
  const hidden = ws?.hiddenColumns ?? ['priority', 'notes'];
  const sort = ws?.sort ?? { key: 'date', dir: 'asc' as const };
  const views = savedViews.filter((v) => v.workspaceId === curId);
  const activeWsIds = new Set(workspaces.map((w) => w.id));

  const scoped = tasks.filter((t) => (ws ? t.workspaceId === ws.id : activeWsIds.has(t.workspaceId)) && (showArchived ? t.archived : !t.archived));
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    let list = scoped.filter((t) => !s || t.name.toLowerCase().includes(s) || htmlToText(t.notes).toLowerCase().includes(s));
    if (tab === 'open') list = list.filter((t) => !t.done || lingering[t.id]);
    if (tab === 'done') list = list.filter((t) => t.done);
    if (tab === 'unscheduled') list = list.filter((t) => (!t.done || lingering[t.id]) && !t.date);
    const dir = sort.dir === 'asc' ? 1 : -1;
    const catName = (id: ID | null) => allCats.find((c) => c.id === id)?.name ?? '￿';
    const key = (t: Task): string | number => {
      switch (sort.key) {
        case 'name': return t.name.toLowerCase();
        case 'category': return catName(t.categoryId);
        case 'status': return t.status ?? '￿';
        case 'priority': return -t.priority;
        case 'created': return t.createdAt;
        default: {
          const p = allProps.find((x) => x.id === sort.key);
          if (p) { const v = t.props[p.id]; return v == null ? '￿' : Array.isArray(v) ? v.join() : typeof v === 'number' ? v : String(v); }
          return t.date ? t.date + (t.time ?? '') : '￿'; // unscheduled sort after scheduled
        }
      }
    };
    return list.sort((a, b) => {
      if (tab === 'all' && a.done !== b.done) return a.done ? 1 : -1;
      const x = key(a), y = key(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || a.order - b.order;
    });
  }, [scoped, q, tab, sort.key, sort.dir, allCats, allProps, lingering]); // eslint-disable-line

  const paidThisMonth = ws?.payout ? walletTxLive.filter((x) => x.taskId && x.date.slice(0, 7) === today.slice(0, 7) && tasks.some((t) => t.id === x.taskId && t.workspaceId === ws.id)).reduce((s, x) => s + x.amount, 0) : 0;
  const ctx: Ctx = { ws, workspaces: allWs, cats: allCats, props, today, date, time, hidden, hideDone: tab === 'open' || tab === 'unscheduled', money: (c: number) => money(c) };
  const selected = filtered.filter((t) => sel.has(t.id));
  const counts = {
    all: scoped.length, open: scoped.filter((t) => !t.done).length, done: scoped.filter((t) => t.done).length,
    unscheduled: scoped.filter((t) => !t.done && !t.date).length, category: scoped.length,
  };

  function applyView(v: SavedView) { setViewId(v.id); setTab(v.tab); setLayoutOverride(v.layout); setQ(v.search); }
  async function addInline(name: string, extra: Partial<Task> = {}) {
    if (!ws) return openQuickAdd('task');
    const t = newTask(ws.id, { name, status: ws.statuses[0] ?? null, ...extra });
    await put('tasks', t);
  }
  function exportCSV() {
    const header = ['Complete', 'Name', 'Date', 'Time', 'Category', 'Status', 'Priority', 'Notes', 'Workspace', ...props.map((p) => p.name)];
    download(`bord-tasks-${today}.csv`, toCSV(header, filtered.map((t) => [
      t.done ? 'Yes' : 'No', t.name, t.date ?? '', t.time ?? '', allCats.find((c) => c.id === t.categoryId)?.name ?? '', t.status ?? '', PRIORITY[t.priority],
      htmlToText(t.notes), allWs.find((w) => w.id === t.workspaceId)?.name ?? '', ...props.map((p) => { const v = t.props[p.id]; return Array.isArray(v) ? v.join(', ') : v ?? ''; }),
    ])), 'text/csv');
    toast('CSV exported');
  }
  async function bulk(fn: (t: Task) => Partial<Task>, msg: string) {
    const before = selected.map((t) => ({ ...t }));
    await bulkPut('tasks', selected.map((t) => ({ ...t, ...fn(t) })));
    setSel(new Set());
    toast(msg, { undo: () => bulkPut('tasks', before) });
  }

  const wsMenu: MenuItem[] = [
    { label: 'Manage workspaces', icon: <Settings2 size={14} />, onClick: () => setModal('workspaces') },
    ...(ws ? [
      { label: 'Categories', icon: <Tags size={14} />, onClick: () => setModal('cats') },
      { label: 'Properties & statuses', icon: <SlidersHorizontal size={14} />, onClick: () => setModal('props') },
    ] : []),
    { label: 'Save current view', icon: <Bookmark size={14} />, onClick: () => setModal('saveView') },
    ...(viewId ? [{ label: 'Delete this saved view', icon: <Trash2 size={14} />, onClick: () => { remove('savedViews', viewId); setViewId(null); } }] : []),
    { label: showArchived ? 'Hide archived' : 'Show archived', icon: <Archive size={14} />, onClick: () => setShowArchived((s) => !s) },
    { sep: true, label: '' },
    { label: 'Import Notion CSV', icon: <FileUp size={14} />, onClick: () => setModal('import') },
    { label: 'Export CSV', icon: <Download size={14} />, onClick: exportCSV },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Pendings<span className="slash">/</span></h1>
          {ws?.payout && <p className="page-sub"><b className="warn">{money(pendingPay(tasks, allWs, ws.id))}</b> pending · {money(paidThisMonth)} paid this month</p>}
        </div>
        <div className="row">
          <Menu align="right" items={wsMenu} trigger={(o, r) => <button ref={r} className="btn ghost icon" aria-label="Pendings options" onClick={o}><MoreHorizontal size={16} /></button>} />
          <button className="btn primary" onClick={() => openQuickAdd('task', { workspaceId: ws?.id ?? null })}><Plus size={15} /> New task</button>
        </div>
      </div>

      <div className="ws-bar" role="tablist" aria-label="Workspaces">
        {workspaces.map((w) => <button key={w.id} role="tab" aria-selected={curId === w.id} className={cx('ws-pill', curId === w.id && 'on')} onClick={() => pickWs(w.id)}>{w.name}</button>)}
        <button role="tab" aria-selected={curId === ALL} className={cx('ws-pill', curId === ALL && 'on')} onClick={() => pickWs(ALL)}>All workspaces</button>
        <button className="ws-pill" aria-label="New workspace" onClick={() => setModal('workspaces')}><Plus size={14} /></button>
      </div>

      <div className="tabs" role="tablist" aria-label="Views">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id && !viewId} className={cx(tab === t.id && !viewId && 'on')} onClick={() => { setTab(t.id); setViewId(null); setLayoutOverride(null); }}>{t.label} <span className="faint">{t.id !== 'category' ? counts[t.id] : ''}</span></button>)}
        {views.map((v) => (
          <button key={v.id} role="tab" aria-selected={viewId === v.id} className={cx(viewId === v.id && 'on')} onClick={() => applyView(v)} onContextMenu={async (e) => {
            e.preventDefault();
            if (await confirmDialog({ title: `Delete view "${v.name}"?`, confirm: 'Delete' })) { remove('savedViews', v.id); if (viewId === v.id) setViewId(null); }
          }}><Bookmark size={11} /> {v.name.toUpperCase()}</button>
        ))}
      </div>

      <div className="toolbar">
        <div className="search"><Search size={14} /><input className="input" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" /></div>
        <div className="seg" role="group" aria-label="Layout">
          {([['table', Table2, 'Table'], ['list', LayoutList, 'List'], ['calendar', CalendarDays, 'Calendar'], ['kanban', Kanban, 'Board']] as const).map(([l, I, label]) => (
            <button key={l} className={cx(layout === l && 'on')} aria-pressed={layout === l} aria-label={label} title={label} onClick={() => setLayout(l)}><I size={14} /></button>
          ))}
        </div>
        {layout === 'table' && ws && <Menu trigger={(o, r) => <button ref={r} className="btn ghost sm" onClick={o}><Columns3 size={14} /> Properties</button>} items={() => [
          ...BUILTIN_COLS.map((c) => ({ label: c.label, checked: !hidden.includes(c.key), onClick: () => patch<Workspace>('workspaces', ws.id, { hiddenColumns: hidden.includes(c.key) ? hidden.filter((x) => x !== c.key) : [...hidden, c.key] }) })),
          ...props.map((p) => ({ label: p.name, checked: !p.hidden, onClick: () => put('customProperties', { ...p, hidden: !p.hidden }) })),
          { sep: true, label: '' }, { label: 'Add or edit properties…', icon: <Plus size={14} />, onClick: () => setModal('props') },
        ]} />}
        {ws && <Menu trigger={(o, r) => <button ref={r} className="btn ghost sm" onClick={o}>Sort</button>} items={() => [
          ...[['date', 'Due date'], ['name', 'Name'], ['category', 'Category'], ['status', 'Status'], ['priority', 'Priority'], ['created', 'Created'], ...props.map((p) => [p.id, p.name])].map(([k, l]) => ({
            label: l, checked: sort.key === k, onClick: () => patch<Workspace>('workspaces', ws.id, { sort: { key: k, dir: sort.key === k && sort.dir === 'asc' ? 'desc' : 'asc' } }),
          })),
          { sep: true, label: '' }, { label: sort.dir === 'asc' ? 'Ascending ✓' : 'Descending ✓', onClick: () => patch<Workspace>('workspaces', ws.id, { sort: { ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' } }) },
        ]} />}
        {showArchived && <span className="chip">Archived <button className="link-btn" aria-label="Hide archived" onClick={() => setShowArchived(false)}><X size={11} /></button></span>}
      </div>

      {selected.length > 0 && (
        <div className="bulkbar">
          <b>{selected.length} selected</b><span className="spacer" />
          <button className="btn sm" onClick={() => Promise.all(selected.map((t) => setTaskDone(t, true))).then(() => setSel(new Set()))}>Complete</button>
          <button className="btn sm" onClick={() => bulk((t) => ({ done: false, completedAt: null, status: allWs.find((w) => w.id === t.workspaceId)?.statuses[0] ?? null }), 'Reopened')}>Reopen</button>
          <Menu trigger={(o, r) => <button ref={r} className="btn sm" onClick={o}>Set date</button>} items={[
            { label: 'Today', onClick: () => bulk(() => ({ date: today }), 'Date set') },
            { label: 'Tomorrow', onClick: () => bulk(() => ({ date: toISO(new Date(fromISO(today).getTime() + 86400000)) }), 'Date set') },
            { label: 'Clear date', onClick: () => bulk(() => ({ date: null, time: null }), 'Date cleared') },
          ]} />
          {ws && <Menu trigger={(o, r) => <button ref={r} className="btn sm" onClick={o}>Category</button>} items={[{ label: 'None', onClick: () => bulk(() => ({ categoryId: null }), 'Updated') }, ...cats.map((c) => ({ label: c.name, onClick: () => bulk(() => ({ categoryId: c.id }), 'Updated') }))]} />}
          <Menu trigger={(o, r) => <button ref={r} className="btn sm" onClick={o}>Move to</button>} items={workspaces.map((w) => ({ label: w.name, onClick: () => bulk(() => ({ workspaceId: w.id, categoryId: null, props: {} }), `Moved to ${w.name}`) }))} />
          <button className="btn sm" onClick={() => bulk((t) => ({ archived: !t.archived }), showArchived ? 'Unarchived' : 'Archived')}>{showArchived ? 'Unarchive' : 'Archive'}</button>
          <button className="btn sm danger" onClick={async () => { const ids = selected.map((t) => t.id); await remove('tasks', ids); setSel(new Set()); toast(`${ids.length} deleted`, { undo: () => restore('tasks', ids) }); }}><Trash2 size={14} /></button>
          <button className="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}

      <div key={`${curId}|${tab}|${viewId ?? ''}|${layout}|${showArchived}`} className="view-fade">
      {!workspaces.length ? (
        <div className="card"><Empty icon={<CheckSquare size={18} />} title="Create a workspace" body="Workspaces keep School, Work and Personal tasks separate." action={<button className="btn primary" onClick={() => setModal('workspaces')}>New workspace</button>} /></div>
      ) : layout === 'calendar' ? (
        <CalendarView tasks={filtered} month={calMonth} setMonth={setCalMonth} ctx={ctx} onAdd={(d) => openQuickAdd('task', { workspaceId: ws?.id ?? null, date: d })} />
      ) : layout === 'kanban' ? (
        <KanbanView tasks={filtered} ctx={ctx} />
      ) : !filtered.length ? (
        <div className="card">
          <Empty icon={<CheckSquare size={18} />} title={scoped.length ? (tab === 'open' ? 'All caught up' : 'Nothing here') : 'No tasks yet'}
            body={scoped.length ? 'No tasks match this view.' : 'Add your first task to this workspace.'}
            action={<button className="btn primary" onClick={() => openQuickAdd('task', { workspaceId: ws?.id ?? null })}>New task</button>} />
        </div>
      ) : tab === 'category' ? (
        <>{groupByCategory(filtered, ctx).map((g) => (
          <section key={g.key} style={{ marginBottom: 16 }}>
            <div className="group-label" style={{ paddingLeft: 0 }}><span className="row"><span className="dot" style={{ background: g.color }} />{g.label}</span><span>{g.tasks.length}</span></div>
            {layout === 'table' && !mobile ? <TaskTable tasks={g.tasks} ctx={ctx} sel={sel} setSel={setSel} /> : <TaskList tasks={g.tasks} ctx={ctx} />}
          </section>
        ))}</>
      ) : layout === 'table' && !mobile ? (
        <TaskTable tasks={filtered} ctx={ctx} sel={sel} setSel={setSel} onAdd={ws ? (n) => addInline(n, tab === 'done' ? {} : {}) : undefined} />
      ) : (
        <TaskList tasks={filtered} ctx={ctx} onAdd={ws ? (n) => addInline(n) : undefined} />
      )}
      </div>

      {modal === 'workspaces' && <WorkspaceManager onClose={() => setModal(null)} onCreated={(id) => pickWs(id)} defaultId={prefs.defaultWorkspaceId} />}
      {modal === 'cats' && ws && <TaskCategoryManager workspaceId={ws.id} onClose={() => setModal(null)} />}
      {modal === 'props' && ws && <PropertyManager ws={ws} props={props} onClose={() => setModal(null)} />}
      {modal === 'import' && <NotionImport defaultWorkspaceId={ws?.id ?? null} onClose={() => setModal(null)} onDone={(id) => pickWs(id)} />}
      {modal === 'saveView' && <SaveViewModal onClose={() => setModal(null)} onSave={async (name) => {
        const v = await put<SavedView>('savedViews', { ...base(), workspaceId: curId, name, tab, layout, search: q, categoryId: null });
        setViewId(v.id); setModal(null); toast('View saved');
      }} />}
    </div>
  );
}

async function toggleDone(t: Task, done: boolean, statuses?: string[]) {
  await setTaskDone(t, done, statuses);
  haptic(done ? 'success' : 'tap');
  lingerTask(t.id);
  if (done) toast('Task completed', { undo: async () => { const cur = await db.tasks.get(t.id); if (cur) await setTaskDone(cur, false, statuses); } });
}

/** Motion classes: new rows fade in; a just-completed row shows its strikethrough, then fades as it leaves. */
function rowMotion(t: Task, ctx: Ctx): string {
  const lingering = useLinger.getState().ids[t.id];
  if (lingering) return t.done ? (ctx.hideDone ? 'just-done row-leaving' : 'just-done') : '';
  return Date.now() - t.createdAt < 1500 ? 'row-new' : '';
}

function groupByCategory(tasks: Task[], ctx: Ctx) {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) groups.set(t.categoryId ?? '', [...(groups.get(t.categoryId ?? '') ?? []), t]);
  return [...groups.entries()].map(([k, list]) => {
    const c = ctx.cats.find((x) => x.id === k);
    return { key: k || 'none', label: c ? (ctx.ws ? c.name : `${c.name} · ${ctx.workspaces.find((w) => w.id === c.workspaceId)?.name ?? ''}`) : 'No category', color: c?.color ?? '#737373', order: c?.order ?? 9999, tasks: list };
  }).sort((a, b) => a.order - b.order);
}

function DueLabel({ t, ctx }: { t: Task; ctx: Ctx }) {
  if (!t.date) return null;
  const rel = relativeDay(t.date, ctx.today);
  const overdue = !t.done && t.date < ctx.today;
  return <span className={cx('small', overdue ? 'neg' : !t.done && t.date === ctx.today ? 'warn' : 'muted')}>{rel && !t.done ? rel : ctx.date(t.date)}{t.time ? ` ${ctx.time(t.time)}` : ''}</span>;
}
function CatChip({ id, ctx }: { id: ID | null; ctx: Ctx }) {
  const c = ctx.cats.find((x) => x.id === id);
  if (!c) return null;
  return <span className="chip" style={{ background: `color-mix(in srgb, ${c.color} 16%, transparent)`, color: c.color }}>{c.name}</span>;
}

function TaskTable({ tasks, ctx, sel, setSel, onAdd }: { tasks: Task[]; ctx: Ctx; sel: Set<ID>; setSel: (s: Set<ID>) => void; onAdd?: (name: string) => void }) {
  const cols = BUILTIN_COLS.filter((c) => !ctx.hidden.includes(c.key));
  const props = ctx.props.filter((p) => !p.hidden);
  const [newName, setNewName] = useState('');
  const allSel = tasks.length > 0 && tasks.every((t) => sel.has(t.id));
  const minW = 40 + 40 + 260 + cols.reduce((s, c) => s + c.w, 0) + props.length * 150 + (ctx.ws ? 0 : 130);
  return (
    <div className="table-wrap">
      <table className="db" style={{ minWidth: minW }}>
        <colgroup><col style={{ width: 40 }} /><col style={{ width: 40 }} /><col style={{ width: 260 }} />{!ctx.ws && <col style={{ width: 130 }} />}{cols.map((c) => <col key={c.key} style={{ width: c.w }} />)}{props.map((p) => <col key={p.id} style={{ width: 150 }} />)}</colgroup>
        <thead><tr>
          <th><input type="checkbox" className="check sel" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(tasks.map((t) => t.id)))} aria-label="Select all" /></th>
          <th aria-label="Complete"><CheckSquare size={13} /></th>
          <th>Name</th>
          {!ctx.ws && <th>Workspace</th>}
          {cols.map((c) => <th key={c.key}>{c.label}</th>)}
          {props.map((p) => <th key={p.id}>{p.name}</th>)}
        </tr></thead>
        <tbody>
          {tasks.map((t) => {
            const w = ctx.workspaces.find((x) => x.id === t.workspaceId);
            const statuses = w?.statuses ?? DEFAULT_STATUSES;
            const set = (c: Partial<Task>) => patch<Task>('tasks', t.id, c);
            const cats = ctx.cats.filter((c) => c.workspaceId === t.workspaceId);
            return (
              <tr key={t.id} className={cx(sel.has(t.id) && 'selected', rowMotion(t, ctx))}>
                <td><input type="checkbox" className="check sel" checked={sel.has(t.id)} aria-label={`Select ${t.name}`} onChange={() => { const s = new Set(sel); s.has(t.id) ? s.delete(t.id) : s.add(t.id); setSel(s); }} /></td>
                <td><input type="checkbox" className="check" checked={t.done} aria-label={`Complete ${t.name}`} onChange={(e) => toggleDone(t, e.target.checked, statuses)} /></td>
                <td><button className={cx('link-btn', t.done && 'done-text')} style={{ fontWeight: 500 }} onClick={() => openTask(t.id)}>{t.name || 'Untitled'}</button>
                  {t.subtasks.length > 0 && <span className="faint small"> · {t.subtasks.filter((s) => s.done).length}/{t.subtasks.length}</span>}</td>
                {!ctx.ws && <td className="muted">{w?.name}</td>}
                {cols.map((c) => (
                  <td key={c.key} className="edit">
                    {c.key === 'date' && <input type="date" className={cx('cell-input', !t.done && t.date && t.date < ctx.today && 'neg')} value={t.date ?? ''} aria-label="Due date" onChange={(e) => set({ date: e.target.value || null })} />}
                    {c.key === 'category' && <select className="cell-input" value={t.categoryId ?? ''} aria-label="Category" onChange={(e) => set({ categoryId: e.target.value || null })}><option value="">—</option>{cats.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
                    {c.key === 'notes' && <CommitInput value={htmlToText(t.notes)} aria-label="Notes" onCommit={(v) => set({ notes: v ? `<p>${v.replace(/[<>&]/g, '')}</p>` : '' })} disabled={/<(ul|ol|li|b|i|u|strong|em)\b/.test(t.notes)} title={/<(ul|ol|li)\b/.test(t.notes) ? 'Formatted notes — open the task to edit' : undefined} />}
                    {c.key === 'status' && <select className="cell-input" value={t.status ?? ''} aria-label="Status" onChange={(e) => setTaskStatus(t, e.target.value || null, statuses)}><option value="">—</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select>}
                    {c.key === 'priority' && <select className="cell-input" value={t.priority} aria-label="Priority" onChange={(e) => set({ priority: Number(e.target.value) as Task['priority'] })}>{PRIORITY.map((p, i) => <option key={i} value={i}>{p || '—'}</option>)}</select>}
                  </td>
                ))}
                {props.map((p) => <td key={p.id} className={cx('edit', p.type === 'money' && 'num')}><PropEditor prop={p} value={t.props[p.id] ?? null} onChange={(v) => void changeTaskProp(t, w, p.id, v)} /></td>)}
              </tr>
            );
          })}
          {onAdd && (
            <tr><td /><td><Plus size={14} className="faint" /></td>
              <td colSpan={2 + cols.length + props.length} className="edit">
                <form onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { onAdd(newName.trim()); setNewName(''); } }}>
                  <input className="cell-input" placeholder="New task — press Enter" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New task name" />
                </form>
              </td></tr>
          )}
        </tbody>
        {props.some((p) => p.type === 'money') && (
          <tfoot><tr className="totals">
            <td /><td /><td className="faint small">{tasks.length} item{tasks.length === 1 ? '' : 's'}</td>
            {!ctx.ws && <td />}
            {cols.map((c) => <td key={c.key} />)}
            {props.map((p) => <td key={p.id} className="num">{p.type === 'money' ? <MoneyTotal prop={p} tasks={tasks} ctx={ctx} /> : null}</td>)}
          </tr></tfoot>
        )}
      </table>
    </div>
  );
}

/** Column sum like Notion; for the payout amount also splits into paid / pending. */
function MoneyTotal({ prop, tasks, ctx }: { prop: CustomProperty; tasks: Task[]; ctx: Ctx }) {
  const val = (t: Task) => (typeof t.props[prop.id] === 'number' ? (t.props[prop.id] as number) : 0);
  const total = tasks.reduce((s, t) => s + val(t), 0);
  const po = ctx.ws?.payout?.amountPropId === prop.id ? ctx.ws.payout : null;
  const paid = po ? tasks.filter((t) => t.props[po.paidPropId]).reduce((s, t) => s + val(t), 0) : 0;
  return (
    <div style={{ lineHeight: 1.3 }}>
      <b>{ctx.money(total)}</b>
      {po && <div className="faint small">{ctx.money(paid)} paid · <span className="warn">{ctx.money(total - paid)} pending</span></div>}
    </div>
  );
}

function TaskList({ tasks, ctx, onAdd }: { tasks: Task[]; ctx: Ctx; onAdd?: (name: string) => void }) {
  const [newName, setNewName] = useState('');
  return (
    <div className="card" style={{ padding: '0 12px' }}>
      {tasks.map((t) => {
        const w = ctx.workspaces.find((x) => x.id === t.workspaceId);
        return (
          <div key={t.id} className={cx('list-row', rowMotion(t, ctx))}>
            <input type="checkbox" className="check" checked={t.done} aria-label={`Complete ${t.name}`} onChange={(e) => toggleDone(t, e.target.checked, w?.statuses)} />
            <button className="main-col link-btn" style={{ whiteSpace: 'normal' }} onClick={() => openTask(t.id)}>
              <div className={cx('title', t.done && 'done-text')}>{t.name || 'Untitled'}</div>
              <div className="row" style={{ gap: 6, marginTop: 2, flexWrap: 'wrap' }}>
                <DueLabel t={t} ctx={ctx} /><CatChip id={t.categoryId} ctx={ctx} />
                {!ctx.ws && <span className="faint small">{w?.name}</span>}
                {t.priority > 0 && <span className="faint small">{PRIORITY[t.priority]}</span>}
                {t.subtasks.length > 0 && <span className="faint small">{t.subtasks.filter((s) => s.done).length}/{t.subtasks.length}</span>}
                {t.status && w?.payout && <span className="faint small">{t.status}</span>}
              </div>
            </button>
            {w?.payout && <PayToggle t={t} ws={w} ctx={ctx} />}
          </div>
        );
      })}
      {onAdd && (
        <form className="list-row" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { onAdd(newName.trim()); setNewName(''); } }}>
          <Plus size={16} className="faint" style={{ marginLeft: 2 }} />
          <input className="cell-input" placeholder="Add a task" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New task name" />
        </form>
      )}
    </div>
  );
}

function PayToggle({ t, ws, ctx }: { t: Task; ws: Workspace; ctx: Ctx }) {
  const po = ws.payout!;
  const amount = typeof t.props[po.amountPropId] === 'number' ? (t.props[po.amountPropId] as number) : null;
  const paid = !!t.props[po.paidPropId];
  return (
    <button className={cx('pay-toggle', paid && 'on')} aria-pressed={paid} aria-label={paid ? `${t.name}: paid. Tap to mark unpaid` : `${t.name}: not paid. Tap to mark paid`}
      onClick={() => void changeTaskProp(t, ws, po.paidPropId, !paid)}>
      <span className="amt">{amount != null ? ctx.money(amount) : '—'}</span>
      <span className="pay-state">{paid ? 'Paid' : 'Not paid'}</span>
    </button>
  );
}

function CalendarView({ tasks, month, setMonth, ctx, onAdd }: { tasks: Task[]; month: string; setMonth: (m: string) => void; ctx: Ctx; onAdd: (d: string) => void }) {
  const first = fromISO(month + '-01');
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // Monday start
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return toISO(d); });
  const byDate = new Map<string, Task[]>();
  for (const t of tasks) if (t.date) byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);
  const undated = tasks.filter((t) => !t.date && !t.done).length;
  return (
    <div>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="btn icon sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month + '-01', -1).slice(0, 7))}><ChevronLeft size={15} /></button>
        <b style={{ minWidth: 140, textAlign: 'center' }}>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</b>
        <button className="btn icon sm" aria-label="Next month" onClick={() => setMonth(addMonths(month + '-01', 1).slice(0, 7))}><ChevronRight size={15} /></button>
        <button className="btn ghost sm" onClick={() => setMonth(ctx.today.slice(0, 7))}>Today</button>
        <span className="spacer" />{undated > 0 && <span className="faint small">{undated} unscheduled not shown</span>}
      </div>
      <div className="cal">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="dow">{d}</div>)}
        {days.map((d) => (
          <div key={d} className={cx('day', d.slice(0, 7) !== month && 'other', d === ctx.today && 'today')} onDoubleClick={() => onAdd(d)}>
            <div className="n">{Number(d.slice(8))}</div>
            {(byDate.get(d) ?? []).slice(0, 4).map((t) => (
              <button key={t.id} className={cx('ev', t.done && 'done-text')} onClick={() => openTask(t.id)} title={t.name}
                style={{ borderLeft: `3px solid ${ctx.cats.find((c) => c.id === t.categoryId)?.color ?? 'var(--border)'}` }}>{t.name}</button>
            ))}
            {(byDate.get(d)?.length ?? 0) > 4 && <span className="faint" style={{ fontSize: 11 }}>+{byDate.get(d)!.length - 4} more</span>}
          </div>
        ))}
      </div>
      <p className="faint small">Double-click a day to add a task on that date.</p>
    </div>
  );
}

function KanbanView({ tasks, ctx }: { tasks: Task[]; ctx: Ctx }) {
  const statuses = ctx.ws?.statuses ?? DEFAULT_STATUSES;
  const [over, setOver] = useState<string | null>(null);
  const cols = [...statuses, ''];
  return (
    <div className="kanban">
      {cols.map((s) => {
        const list = tasks.filter((t) => (s ? t.status === s : !t.status || !statuses.includes(t.status)));
        if (!s && !list.length) return null;
        return (
          <div key={s || 'none'} className={cx('kcol', over === s && 'over')} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)}
            onDrop={(e) => { e.preventDefault(); setOver(null); const t = tasks.find((x) => x.id === e.dataTransfer.getData('text/plain')); if (t) { const w = ctx.workspaces.find((x) => x.id === t.workspaceId); void setTaskStatus(t, s || null, w?.statuses ?? statuses); } }}>
            <div className="row small"><b style={{ flex: 1 }}>{s || 'No status'}</b><span className="faint">{list.length}</span></div>
            {list.map((t) => (
              <div key={t.id} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)} onClick={() => openTask(t.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openTask(t.id)}>
                <div className={cx(t.done && 'done-text')} style={{ fontWeight: 500 }}>{t.name || 'Untitled'}</div>
                <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}><DueLabel t={t} ctx={ctx} /><CatChip id={t.categoryId} ctx={ctx} /></div>
                <select className="cell-input mob-only" style={{ marginTop: 6 }} value={t.status ?? ''} aria-label="Status" onClick={(e) => e.stopPropagation()}
                  onChange={(e) => { const w = ctx.workspaces.find((x) => x.id === t.workspaceId); void setTaskStatus(t, e.target.value || null, w?.statuses ?? statuses); }}>
                  <option value="">No status</option>{statuses.map((x) => <option key={x}>{x}</option>)}
                </select>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function WorkspaceManager({ onClose, onCreated, defaultId }: { onClose: () => void; onCreated: (id: ID) => void; defaultId: ID | null }) {
  const all = useWorkspaces();
  const [name, setName] = useState('');
  const [preset, setPreset] = useState('School');
  const move = (i: number, d: number) => bulkPut('workspaces', moveItem(all, i, i + d).map((w, order) => ({ ...w, order })));
  return (
    <Modal title="Workspaces" onClose={onClose}>
      {all.map((w, i) => (
        <div key={w.id} className="list-row" style={{ minHeight: 44, opacity: w.archived ? 0.55 : 1 }}>
          <div className="main-col"><CommitInput value={w.name} aria-label="Workspace name" onCommit={(v) => v.trim() && put('workspaces', { ...w, name: v.trim() })} /></div>
          {defaultId === w.id && <span className="chip">Default</span>}
          <button className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
          <button className="btn ghost icon sm" aria-label="Move down" disabled={i === all.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
          <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Workspace actions" onClick={o}><MoreHorizontal size={15} /></button>} items={[
            { label: 'Set as default', onClick: () => setPrefs({ defaultWorkspaceId: w.id }) },
            { label: w.archived ? 'Unarchive' : 'Archive', onClick: () => put('workspaces', { ...w, archived: !w.archived }) },
            { label: 'Delete…', danger: true, onClick: async () => {
              if (await confirmDialog({ title: `Delete "${w.name}"?`, body: 'All tasks, categories, properties and views in this workspace will be deleted. Export a backup first if unsure.', confirm: 'Delete workspace', danger: true })) await deleteWorkspace(w.id);
            } },
          ]} />
        </div>
      ))}
      <form className="stack" style={{ marginTop: 14 }} onSubmit={async (e) => {
        e.preventDefault(); if (!name.trim()) return;
        const w = await createWorkspace(name.trim(), preset, all.length);
        setName(''); toast(`Workspace "${w.name}" created`); onCreated(w.id); onClose();
      }}>
        <div className="grid2">
          <Field label="New workspace"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="School" maxLength={50} /></Field>
          <Field label="Starter categories"><select className="select" value={preset} onChange={(e) => setPreset(e.target.value)}>{Object.keys(TASK_PRESETS).map((k) => <option key={k}>{k}</option>)}</select></Field>
        </div>
        <button className="btn primary" disabled={!name.trim()}><Plus size={15} /> Create workspace</button>
      </form>
    </Modal>
  );
}

function PropertyManager({ ws, props, onClose }: { ws: Workspace; props: CustomProperty[]; onClose: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<PropType>('text');
  const [opts, setOpts] = useState('');
  const [statusText, setStatusText] = useState(ws.statuses.join(', '));
  const move = (i: number, d: number) => bulkPut('customProperties', moveItem(props, i, i + d).map((p, order) => ({ ...p, order })));
  return (
    <Modal title="Properties" onClose={onClose} wide>
      <p className="faint small" style={{ marginTop: 0 }}>Custom properties belong to <b>{ws.name}</b>. Built-in: Complete, Name, Date, Category, Notes, Status, Priority.</p>
      {props.map((p, i) => (
        <div key={p.id} className="list-row" style={{ minHeight: 44, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 160px' }}><CommitInput value={p.name} aria-label="Property name" onCommit={(v) => v.trim() && put('customProperties', { ...p, name: v.trim() })} /></div>
          <span className="chip">{p.type}</span>
          {(p.type === 'select' || p.type === 'multiselect') && <div style={{ flex: '1 1 200px' }}><CommitInput value={p.options.join(', ')} aria-label="Options" placeholder="Options, comma separated" onCommit={(v) => put('customProperties', { ...p, options: v.split(',').map((x) => x.trim()).filter(Boolean) })} /></div>}
          <Switch checked={!p.hidden} onChange={(v) => put('customProperties', { ...p, hidden: !v })} label={`Show ${p.name}`} />
          <button className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
          <button className="btn ghost icon sm" aria-label="Move down" disabled={i === props.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
          <button className="btn ghost icon sm" aria-label={`Delete ${p.name}`} onClick={async () => { if (await confirmDialog({ title: `Delete property "${p.name}"?`, body: 'Values stored in this property will no longer be shown.', confirm: 'Delete', danger: true })) remove('customProperties', p.id); }}><Trash2 size={14} /></button>
        </div>
      ))}
      <form className="row wrap" style={{ marginTop: 12 }} onSubmit={async (e) => {
        e.preventDefault(); if (!name.trim()) return;
        await put<CustomProperty>('customProperties', { ...base(), workspaceId: ws.id, name: name.trim(), type, options: opts.split(',').map((x) => x.trim()).filter(Boolean), order: props.length, hidden: false });
        setName(''); setOpts('');
      }}>
        <input className="input" style={{ flex: '1 1 160px' }} placeholder="Property name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New property name" />
        <select className="select" style={{ width: 140 }} value={type} onChange={(e) => setType(e.target.value as PropType)} aria-label="Type">
          {(['text', 'number', 'money', 'checkbox', 'date', 'select', 'multiselect', 'url'] as PropType[]).map((t) => <option key={t} value={t}>{t === 'multiselect' ? 'multi-select' : t}</option>)}
        </select>
        {(type === 'select' || type === 'multiselect') && <input className="input" style={{ flex: '1 1 160px' }} placeholder="Options, comma separated" value={opts} onChange={(e) => setOpts(e.target.value)} />}
        <button className="btn primary" disabled={!name.trim()}><Plus size={15} /> Add</button>
      </form>
      <h3 className="section-title">Statuses</h3>
      <Field label="Status options, in order" hint="The last status means complete — ticking the checkbox sets it, and choosing it ticks the checkbox.">
        <CommitInput className="input" value={statusText} onCommit={(v) => { const s = v.split(',').map((x) => x.trim()).filter(Boolean); if (s.length >= 2) { setStatusText(s.join(', ')); put('workspaces', { ...ws, statuses: s }); } else toast('Keep at least two statuses', { tone: 'error' }); }} />
      </Field>
      <PaymentLink ws={ws} props={props} />
    </Modal>
  );
}

/** "Paid → wallet": ticking the paid checkbox sends the amount to a wallet as income. */
function PaymentLink({ ws, props }: { ws: Workspace; props: CustomProperty[] }) {
  const wallets = usePaymentMethods();
  const moneyProps = props.filter((p) => p.type === 'money');
  const checkProps = props.filter((p) => p.type === 'checkbox');
  const po = ws.payout ?? null;
  const save = (c: Partial<NonNullable<Workspace['payout']>> | null) =>
    put<Workspace>('workspaces', { ...ws, payout: c === null ? null : { amountPropId: moneyProps[0]?.id ?? '', paidPropId: checkProps[0]?.id ?? '', walletId: wallets[0]?.id ?? '', source: 'Salary', ...(po ?? {}), ...c } });
  const ready = moneyProps.length > 0 && checkProps.length > 0 && wallets.length > 0;
  return (
    <>
      <h3 className="section-title">Payment link</h3>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="muted small">When a task is ticked <b>paid</b>, send its amount to a wallet as income. Unticking takes it back.</span>
        <Switch checked={!!po} onChange={(on) => { if (on && !ready) { toast('Add a money property and a checkbox property first', { tone: 'error' }); return; } void save(on ? {} : null); }} label="Payment link" />
      </div>
      {po && (
        <div className="grid2">
          <Field label="Amount"><select className="select" value={po.amountPropId} onChange={(e) => save({ amountPropId: e.target.value })}>{moneyProps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Paid checkbox"><select className="select" value={po.paidPropId} onChange={(e) => save({ paidPropId: e.target.value })}>{checkProps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Send to wallet"><select className="select" value={po.walletId} onChange={(e) => save({ walletId: e.target.value })}>{wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="Income source"><CommitInput className="input" value={po.source} onCommit={(v) => v.trim() && save({ source: v.trim() })} /></Field>
        </div>
      )}
      {po && <p className="faint small">Changing these only affects future ticks. Money already received stays where it went.</p>}
    </>
  );
}

function SaveViewModal({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <Modal title="Save view" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
        <Field label="Name" hint="Saves the current tab, layout and search. Right-click a saved view tab to delete it."><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={30} /></Field>
        <button className="btn primary" disabled={!name.trim()}>Save</button>
      </form>
    </Modal>
  );
}
