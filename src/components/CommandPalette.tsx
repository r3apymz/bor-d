import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckSquare, Download, House, Moon, PiggyBank, Plus, Receipt, Search, User, Wallet, Zap } from 'lucide-react';
import { useUI, openQuickAdd, openTask, toast } from '../state/ui';
import { useEscape } from './ui';
import { Icon } from './Icon';
import { setPrefs, useExpenses, useFmt, useGoals, useTasks, useTemplates } from '../db/hooks';
import { recordTemplate } from '../db/actions';
import { remove } from '../db/repo';
import { exportBackupFile } from '../pages/profileData';
import { cx, uid } from '../lib/util';

interface Cmd { id: string; label: string; sub?: string; icon: ReactNode; run: () => void; keywords?: string }

export function CommandPalette() {
  const open = useUI((s) => s.palette);
  if (!open) return null;
  return <PaletteInner />;
}

function PaletteInner() {
  const nav = useNavigate();
  const close = () => useUI.setState({ palette: false });
  useEscape(close);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const { money, date, prefs } = useFmt();
  const templates = useTemplates().filter((t) => !t.archived);
  const tasks = useTasks();
  const expenses = useExpenses();
  const goals = useGoals();
  useEffect(() => input.current?.focus(), []);

  const cmds = useMemo<Cmd[]>(() => {
    const go = (p: string) => () => nav(p);
    const base: Cmd[] = [
      { id: 'n-home', label: 'Go to Home', icon: <House size={15} />, run: go('/') },
      { id: 'n-exp', label: 'Go to Expenses', icon: <Receipt size={15} />, run: go('/expenses') },
      { id: 'n-pen', label: 'Go to Pendings', icon: <CheckSquare size={15} />, run: go('/pendings') },
      { id: 'n-sav', label: 'Go to Savings', icon: <PiggyBank size={15} />, run: go('/savings') },
      { id: 'n-pro', label: 'Go to Profile & settings', icon: <User size={15} />, run: go('/profile') },
      { id: 'a-exp', label: 'New expense', icon: <Plus size={15} />, run: () => openQuickAdd('expense'), keywords: 'add create' },
      { id: 'a-in', label: 'Money in (allowance, salary…)', icon: <Plus size={15} />, run: () => openQuickAdd('income'), keywords: 'income allowance salary add money' },
      { id: 'a-task', label: 'New task', icon: <Plus size={15} />, run: () => openQuickAdd('task'), keywords: 'add create pending' },
      { id: 'a-sav', label: 'Add savings', icon: <Wallet size={15} />, run: () => openQuickAdd('savings'), keywords: 'deposit contribution' },
      { id: 'a-theme', label: `Switch to ${prefs.theme === 'light' ? 'dark' : 'light'} theme`, icon: <Moon size={15} />, run: () => setPrefs({ theme: prefs.theme === 'light' ? 'dark' : 'light' }) },
      { id: 'a-backup', label: 'Export backup', icon: <Download size={15} />, run: () => void exportBackupFile() },
    ];
    for (const t of templates) base.push({
      id: 'tpl-' + t.id, label: `Record ${t.name}`, sub: t.variable ? 'variable' : money(t.amount, { compact: true }), icon: <Zap size={15} />, keywords: 'template expense',
      run: t.variable ? () => openQuickAdd('expense') : async () => { const e = await recordTemplate(t, uid()); toast(`${t.name} — ${money(e.amount, { compact: true })} added`, { undo: () => remove('expenses', e.id) }); },
    });
    return base;
  }, [templates, prefs.theme, money, nav]);

  const results = useMemo<Cmd[]>(() => {
    const s = q.trim().toLowerCase();
    if (!s) return cmds.slice(0, 10);
    const m = (x: string) => x.toLowerCase().includes(s);
    const out = cmds.filter((c) => m(c.label) || m(c.keywords ?? ''));
    for (const t of tasks) if (m(t.name)) out.push({ id: 't-' + t.id, label: t.name, sub: t.done ? 'Done' : t.date ? date(t.date) : 'Task', icon: <CheckSquare size={15} />, run: () => { nav('/pendings'); openTask(t.id); } });
    for (const g of goals) if (m(g.name)) out.push({ id: 'g-' + g.id, label: g.name, sub: 'Savings goal', icon: <Icon name={g.icon} size={15} />, run: () => nav('/savings?goal=' + g.id) });
    const ex = expenses.filter((e) => m(e.name) || m(e.notes)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
    for (const e of ex) out.push({ id: 'e-' + e.id, label: e.name, sub: `${money(e.amount, { currency: e.currency })} · ${date(e.date)}`, icon: <Receipt size={15} />, run: () => nav('/expenses?q=' + encodeURIComponent(e.name)) });
    return out.slice(0, 30);
  }, [q, cmds, tasks, goals, expenses, money, date, nav]);

  useEffect(() => setSel(0), [q]);
  const run = (c: Cmd) => { close(); c.run(); };
  return (
    <div className="palette" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette-box" role="dialog" aria-modal="true" aria-label="Command palette">
        <div style={{ position: 'relative' }}>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or run a command…" aria-label="Search commands" role="combobox" aria-expanded aria-controls="pal-list"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              if (e.key === 'Enter' && results[sel]) run(results[sel]);
            }} />
          <Search size={15} style={{ position: 'absolute', right: 16, top: 17, color: 'var(--text-3)' }} />
        </div>
        <div className="palette-list" id="pal-list" role="listbox">
          {results.map((c, i) => (
            <button key={c.id} role="option" aria-selected={i === sel} className={cx('palette-item', i === sel && 'on')} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
              {c.icon}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
              <span className="sub">{c.sub ?? <ArrowRight size={13} />}</span>
            </button>
          ))}
          {!results.length && <div className="faint" style={{ padding: 14 }}>No matches</div>}
        </div>
      </div>
    </div>
  );
}
