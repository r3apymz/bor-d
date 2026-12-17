import { useEffect } from 'react';
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { CheckSquare, ChevronsLeft, ChevronsRight, House, PiggyBank, Plus, Receipt, Search, User } from 'lucide-react';
import { Wordmark } from './components/Icon';
import { ConfirmHost, Toasts } from './components/ui';
import { QuickAddHost } from './components/QuickAdd';
import { CommandPalette } from './components/CommandPalette';
import { TaskDetailHost } from './pages/TaskDetail';
import { setPrefs, usePrefs } from './db/hooks';
import { openQuickAdd, useUI } from './state/ui';
import { cx, modKey } from './lib/util';
import { isDemo, setDemo } from './db/db';
import { useReminders } from './lib/reminders';
import { setHapticsEnabled } from './lib/motion';
import Home from './pages/Home';
import Expenses from './pages/Expenses';
import Pendings from './pages/Pendings';
import Savings from './pages/Savings';
import Profile from './pages/Profile';

const NAV = [
  { to: '/', label: 'Home', icon: House, key: '1' },
  { to: '/expenses', label: 'Expenses', icon: Receipt, key: '2' },
  { to: '/pendings', label: 'Pendings', icon: CheckSquare, key: '3' },
  { to: '/savings', label: 'Savings', icon: PiggyBank, key: '4' },
  { to: '/profile', label: 'Profile', icon: User, key: '5' },
];

function useTheme() {
  const p = usePrefs();
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const dark = p.theme === 'dark' || (p.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      const next = dark ? 'dark' : 'light';
      // brief colour cross-fade when the theme actually changes (not on first load)
      if (root.dataset.theme && root.dataset.theme !== next && root.dataset.motion === 'full') {
        root.classList.add('theme-anim');
        setTimeout(() => root.classList.remove('theme-anim'), 260);
      }
      root.dataset.theme = next;
      document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#090909' : '#FAFAFA');
    };
    apply();
    root.dataset.fs = p.fontSize;
    root.dataset.density = p.density;
    // An explicit choice wins; until one is made, follow the device's reduce-motion setting.
    const osReduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.dataset.motion = p.motion ?? (p.reducedMotion || osReduce ? 'reduced' : 'full');
    setHapticsEnabled(p.haptics ?? true);
    root.style.setProperty('--accent', p.accent);
    root.style.setProperty('--accent-hover', `color-mix(in srgb, ${p.accent} 82%, white)`);
    root.style.setProperty('--accent-muted', `color-mix(in srgb, ${p.accent} 20%, var(--surface))`);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [p.theme, p.fontSize, p.density, p.reducedMotion, p.motion, p.haptics, p.accent]);
  return p;
}

function useShortcuts() {
  const nav = useNavigate();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); useUI.setState((s) => ({ palette: !s.palette })); return; }
      if (mod && e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'e') { e.preventDefault(); openQuickAdd('expense'); }
        else if (k === 'u') { e.preventDefault(); openQuickAdd('income'); }
        else if (k === 'y') { e.preventDefault(); openQuickAdd('task'); } // fallback: browsers reserve Ctrl+Shift+T
        else if (k === 't') { e.preventDefault(); openQuickAdd('task'); }
        else if (k === 's') { e.preventDefault(); openQuickAdd('savings'); }
        return;
      }
      if (e.altKey && !mod && !typing && /^[1-5]$/.test(e.key)) { e.preventDefault(); nav(NAV[Number(e.key) - 1].to); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [nav]);
}

function Landing() {
  const p = usePrefs();
  const loc = useLocation();
  // honor preferred landing page only on initial app open
  if (p.landing !== 'home' && !sessionStorage.getItem('bord.landed')) {
    sessionStorage.setItem('bord.landed', '1');
    return <Navigate to={'/' + p.landing} replace />;
  }
  sessionStorage.setItem('bord.landed', '1');
  return <Home key={loc.key} />;
}

function Shell() {
  const p = useTheme();
  useShortcuts();
  useReminders();
  const collapsed = p.sidebarCollapsed;
  const { pathname } = useLocation();
  const navIndex = NAV.findIndex((n) => (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to)));
  return (
    <div className="app">
      <nav className={cx('sidebar', collapsed && 'collapsed')} aria-label="Main">
        <div className="brand"><Wordmark short={collapsed} /></div>
        <button className="nav-item" style={{ marginBottom: 6, border: '1px solid var(--border-soft)' }} onClick={() => useUI.setState({ palette: true })} title={`Search (${modKey}+K)`}>
          <Search size={16} /><span className="nav-label">Search</span><span className="kbd">{modKey} K</span>
        </button>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx('nav-item', isActive && 'active')} title={n.label}>
            <n.icon size={17} strokeWidth={1.8} /><span className="nav-label">{n.label}</span>
          </NavLink>
        ))}
        <div className="sidebar-foot">
          <button className="nav-item" onClick={() => openQuickAdd('expense')} title="Quick add">
            <Plus size={17} /><span className="nav-label">Quick add</span>
          </button>
          <button className="nav-item" onClick={() => setPrefs({ sidebarCollapsed: !collapsed })} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand' : 'Collapse'}>
            {collapsed ? <ChevronsRight size={17} /> : <ChevronsLeft size={17} />}<span className="nav-label">Collapse</span>
          </button>
        </div>
      </nav>
      <main className="main">
        <header className="mobile-top">
          <Wordmark />
          <span className="spacer" />
          <button className="round-btn" aria-label="Search and commands" onClick={() => useUI.setState({ palette: true })}><Search size={20} /></button>
          <button className="round-btn accent" aria-label="Quick add" onClick={() => openQuickAdd('expense')}><Plus size={22} /></button>
        </header>
        {isDemo() && (
          <div className="banner" style={{ margin: '12px 16px 0', borderColor: 'var(--warning)' }}>
            <b className="warn">Demo mode</b><span className="muted">Sample data, kept separate from your real records.</span>
            <span className="spacer" /><button className="btn sm" onClick={() => { setDemo(false); location.reload(); }}>Exit demo</button>
          </div>
        )}
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/pendings" element={<Pendings />} />
          <Route path="/savings" element={<Savings />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <nav className={cx('bottom-nav', navIndex < 0 && 'no-pill')} aria-label="Main" style={{ ['--nav-i' as string]: Math.max(0, navIndex) }}>
        {navIndex >= 0 && <span className="nav-pill" aria-hidden />}
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx(isActive && 'active')}>
            <n.icon size={21} strokeWidth={1.8} /><span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
      <QuickAddHost />
      <CommandPalette />
      <TaskDetailHost />
      <ConfirmHost />
      <Toasts />
    </div>
  );
}

export default function App() {
  return <HashRouter><Shell /></HashRouter>;
}
