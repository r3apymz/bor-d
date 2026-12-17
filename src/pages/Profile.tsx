import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Cloud, CloudOff, Download, FileUp, LogOut, RefreshCw, Upload } from 'lucide-react';
import { CommitInput, Field, Modal, Seg, Switch } from '../components/ui';
import { TemplateManager } from '../components/Templates';
import { BudgetManager, ExpenseCategoryManager, PaymentMethodManager } from '../components/Managers';
import { setPrefs, setProfile, useExpenseCategories, useExpenses, useFmt, usePaymentMethods, useProfile, useSavingsTx, useGoals, useWorkspaces } from '../db/hooks';
import { DEFAULT_ACCENT } from '../db/defaults';
import { applyImport, BackupError, parseBackup, previewImport, wipeAll, type BackupFile, type ImportSummary } from '../db/backup';
import { isDemo } from '../db/db';
import { isCapacitor, platformName, requestNotifyPermission } from '../lib/platform';
import { resolveMismatch, signIn, signOut, signUp, syncConfigured, syncNow, useSync } from '../sync/sync';
import { enterDemo, exitDemo, exportBackupFile } from './profileData';
import { centsToInput } from '../lib/money';
import { toCSV } from '../lib/csv';
import { cx, download, SWATCHES } from '../lib/util';
import { confirmDialog, toast } from '../state/ui';
import type { UserPreferences } from '../db/types';

const CURRENCIES = ['PHP', 'USD', 'EUR', 'GBP', 'JPY', 'SGD', 'AUD', 'CAD', 'KRW', 'HKD'];
const TIMEZONES = ['Asia/Manila', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Hong_Kong', 'Asia/Dubai', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];
const LOCALES = [['en-PH', 'English (Philippines)'], ['fil-PH', 'Filipino'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)']];

export default function Profile() {
  const { prefs } = useFmt();
  const profile = useProfile();
  const workspaces = useWorkspaces().filter((w) => !w.archived);
  const [modal, setModal] = useState<null | 'templates' | 'cats' | 'methods' | 'budgets'>(null);
  const P = (c: Partial<UserPreferences>) => setPrefs(c);

  async function onAvatar(f: File) {
    if (!f.type.startsWith('image/')) return toast('Choose an image file', { tone: 'error' });
    const img = new Image();
    img.src = URL.createObjectURL(f);
    await img.decode().catch(() => null);
    const c = document.createElement('canvas'); c.width = c.height = 160;
    const s = Math.min(img.width, img.height) || 1;
    c.getContext('2d')!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
    URL.revokeObjectURL(img.src);
    await setProfile({ avatar: c.toDataURL('image/jpeg', 0.85) });
  }
  async function toggleNotif(key: keyof UserPreferences['notifications'], on: boolean) {
    if (on && !(await requestNotifyPermission())) toast('System notifications are blocked; reminders will appear inside Bor/d instead.');
    await P({ notifications: { ...prefs.notifications, [key]: on } });
  }
  const initials = (profile.displayName.trim() || 'B').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <div className="page-head"><div><h1 className="page-title">Profile<span className="slash">/</span></h1><p className="page-sub">Your profile, preferences and data.</p></div></div>

      <Section title="Profile">
        <Row label="Photo" sub="Stored on this device and in your backups">
          <div className="avatar">{profile.avatar ? <img src={profile.avatar} alt="" /> : initials}</div>
          <label className="btn sm" style={{ cursor: 'pointer' }}>Change<input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && onAvatar(e.target.files[0])} /></label>
          {profile.avatar && <button className="btn ghost sm" onClick={() => setProfile({ avatar: null })}>Use initials</button>}
        </Row>
        <Row label="Display name"><CommitInput className="input" value={profile.displayName} placeholder="Your name" maxLength={40} onCommit={(v) => setProfile({ displayName: v.trim() })} aria-label="Display name" /></Row>
        <Row label="Greeting" sub="“Good morning, …” on Home"><Switch checked={profile.greeting} onChange={(v) => setProfile({ greeting: v })} label="Greeting" /></Row>
        <Row label="Open app on">
          <select className="select" value={prefs.landing} onChange={(e) => P({ landing: e.target.value as UserPreferences['landing'] })} aria-label="Landing page">
            {['home', 'expenses', 'pendings', 'savings', 'profile'].map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
          </select>
        </Row>
        <Row label="Default workspace">
          <select className="select" value={prefs.defaultWorkspaceId ?? ''} onChange={(e) => P({ defaultWorkspaceId: e.target.value || null })} aria-label="Default workspace">
            <option value="">First workspace</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Row>
      </Section>

      <Section title="Appearance">
        <Row label="Theme"><Seg label="Theme" value={prefs.theme} onChange={(theme) => P({ theme })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} /></Row>
        <Row label="Accent color" sub="Status colors (green, amber) stay the same">
          <div className="row wrap">
            {SWATCHES.slice(0, 8).map((c) => <button key={c} className={cx('swatch', prefs.accent === c && 'on')} style={{ background: c }} aria-label={c} aria-pressed={prefs.accent === c} onClick={() => P({ accent: c })} />)}
            <input type="color" value={prefs.accent} onChange={(e) => P({ accent: e.target.value.toUpperCase() })} aria-label="Custom accent" style={{ width: 28, height: 28, border: 0, background: 'none', padding: 0 }} />
            {prefs.accent !== DEFAULT_ACCENT && <button className="btn ghost sm" onClick={() => P({ accent: DEFAULT_ACCENT })}>Reset</button>}
          </div>
        </Row>
        <Row label="Text size"><Seg label="Text size" value={prefs.fontSize} onChange={(fontSize) => P({ fontSize })} options={[{ value: 'sm', label: 'Small' }, { value: 'md', label: 'Default' }, { value: 'lg', label: 'Large' }]} /></Row>
        <Row label="Density" sub="Affects table rows and card padding"><Seg label="Density" value={prefs.density} onChange={(density) => P({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></Row>
        <Row label="Motion" sub={prefs.motion ? 'Reduced keeps fades only; Off turns animations off entirely' : "Following your device's reduce-motion setting until you choose"}>
          <Seg label="Motion" value={prefs.motion ?? (prefs.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full')}
            onChange={(motion) => P({ motion, reducedMotion: motion !== 'full' })}
            options={[{ value: 'full', label: 'Full' }, { value: 'reduced', label: 'Reduced' }, { value: 'off', label: 'Off' }]} />
        </Row>
        {isCapacitor() && <Row label="Haptic feedback" sub="Light vibration when you add, complete or toggle something"><Switch checked={prefs.haptics ?? true} onChange={(haptics) => P({ haptics })} label="Haptic feedback" /></Row>}
        <Row label="Collapsed sidebar" sub="Desktop only"><Switch checked={prefs.sidebarCollapsed} onChange={(sidebarCollapsed) => P({ sidebarCollapsed })} label="Collapsed sidebar" /></Row>
      </Section>

      <Section title="Personalization">
        <Row label="Expense templates"><button className="btn sm" onClick={() => setModal('templates')}>Manage</button></Row>
        <Row label="Expense categories"><button className="btn sm" onClick={() => setModal('cats')}>Manage</button></Row>
        <Row label="Wallets & payment methods" sub="Which ones count toward Money left, and the default wallet"><button className="btn sm" onClick={() => setModal('methods')}>Manage</button></Row>
        <Row label="Budgets" sub="Optional daily, monthly and category limits"><button className="btn sm" onClick={() => setModal('budgets')}>Manage</button></Row>
        <Row label="Dashboard widgets"><Link className="btn sm" to="/">Edit on Home</Link></Row>
        <Row label="Workspaces, task categories & properties" sub="Use the ••• menu on Pendings"><Link className="btn sm" to="/pendings">Open Pendings</Link></Row>
        <Row label="Savings goal colors & icons" sub="Edit a goal from Savings"><Link className="btn sm" to="/savings">Open Savings</Link></Row>
      </Section>

      <Section title="Regional" desc="Changing currency only changes the label for new records. Existing amounts keep the currency they were recorded in — nothing is converted.">
        <Row label="Currency">
          <select className="select" value={prefs.currency} onChange={(e) => P({ currency: e.target.value })} aria-label="Currency">
            {[...new Set([prefs.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
          </select>
        </Row>
        <Row label="Number & date locale">
          <select className="select" value={prefs.locale} onChange={(e) => P({ locale: e.target.value })} aria-label="Locale">{LOCALES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Row>
        <Row label="Time zone" sub="Defines what “today” means">
          <select className="select" value={prefs.timezone} onChange={(e) => P({ timezone: e.target.value })} aria-label="Time zone">{[...new Set([prefs.timezone, ...TIMEZONES])].map((t) => <option key={t}>{t}</option>)}</select>
        </Row>
        <Row label="Date format"><select className="select" value={prefs.dateFormat} onChange={(e) => P({ dateFormat: e.target.value as UserPreferences['dateFormat'] })} aria-label="Date format"><option value="medium">Dec 1, 2026</option><option value="short">12/1/26</option><option value="iso">2026-12-01</option></select></Row>
        <Row label="Time format"><Seg label="Time format" value={prefs.timeFormat} onChange={(timeFormat) => P({ timeFormat })} options={[{ value: '12h', label: '12-hour' }, { value: '24h', label: '24-hour' }]} /></Row>
      </Section>

      <Section title="Notifications" desc={isCapacitor()
        ? 'Deadline reminders are scheduled on your phone and arrive even when Bor/d is closed. Budget and savings reminders are checked while the app is open.'
        : 'Reminders are checked while Bor/d is open or running in the background. Bor/d has no push server, so nothing arrives while the app is fully closed.'}>
        <Row label="Upcoming deadlines"><Switch checked={prefs.notifications.deadlines} onChange={(v) => toggleNotif('deadlines', v)} label="Upcoming deadlines" /></Row>
        <Row label="Overdue tasks"><Switch checked={prefs.notifications.overdue} onChange={(v) => toggleNotif('overdue', v)} label="Overdue tasks" /></Row>
        <Row label="Recurring tasks"><Switch checked={prefs.notifications.recurring} onChange={(v) => toggleNotif('recurring', v)} label="Recurring tasks" /></Row>
        <Row label="Budget limits" sub="At 90% and 100%"><Switch checked={prefs.notifications.budget} onChange={(v) => toggleNotif('budget', v)} label="Budget limits" /></Row>
        <Row label="Monthly savings reminder">
          {prefs.notifications.savings && <select className="select" style={{ minWidth: 90 }} value={prefs.notifications.savingsDay} onChange={(e) => P({ notifications: { ...prefs.notifications, savingsDay: Number(e.target.value) } })} aria-label="Day of month">{Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>Day {i + 1}</option>)}</select>}
          <Switch checked={prefs.notifications.savings} onChange={(v) => toggleNotif('savings', v)} label="Savings reminder" />
        </Row>
      </Section>

      <SyncSection />
      <DataSection />

      <p className="faint small" style={{ textAlign: 'center', marginTop: 24 }}>Bor/d · data is stored {isDemo() ? 'in the separate demo database' : 'on this device first'} ({platformName()}){syncConfigured ? ' and synced to Bor/d Cloud when you sign in' : ''}.</p>

      {modal === 'templates' && <TemplateManager onClose={() => setModal(null)} />}
      {modal === 'cats' && <ExpenseCategoryManager onClose={() => setModal(null)} />}
      {modal === 'methods' && <PaymentMethodManager onClose={() => setModal(null)} />}
      {modal === 'budgets' && <BudgetManager onClose={() => setModal(null)} />}
    </div>
  );
}

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return <section className="settings-section"><h2>{title}</h2>{desc && <p className="desc">{desc}</p>}<div>{children}</div></section>;
}
function Row({ label, sub, children }: { label: string; sub?: string; children: React.ReactNode }) {
  return <div className="set-row"><div className="lbl"><b>{label}</b>{sub && <small>{sub}</small>}</div><div className="ctl">{children}</div></div>;
}

function SyncSection() {
  const s = useSync();
  const { date } = useFmt();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (isDemo()) return <Section title="Bor/d Cloud" desc="Sync is disabled in demo mode." >{null}</Section>;
  if (!syncConfigured) {
    return (
      <Section title="Bor/d Cloud" desc="This build has no cloud address (VITE_API_URL), so data stays on this device only. Use Export / Import backup below to move data, or see README → Bor/d Cloud.">
        <Row label="Status"><span className="row faint"><CloudOff size={15} /> Unavailable</span></Row>
      </Section>
    );
  }
  const auth = async (mode: 'in' | 'up') => {
    setErr(''); setBusy(true);
    try {
      if (mode === 'in') await signIn(email.trim(), pw);
      else { await signUp(email.trim(), pw); toast('Account created — syncing'); }
      setPw('');
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (!s.session) {
    return (
      <Section title="Bor/d Cloud" desc="Sign in with the same account on your Windows PC and Android phone to keep them in sync. Offline changes are saved on the device and sync automatically when you reconnect. Only emails on your server's allowlist can create accounts.">
        <form className="stack" style={{ padding: '6px 16px 16px' }} onSubmit={(e) => { e.preventDefault(); void auth('in'); }}>
          <div className="grid2">
            <Field label="Email"><input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={8} /></Field>
          </div>
          {err && <div className="neg small" role="alert">{err}</div>}
          <div className="row"><button className="btn primary" disabled={busy}>Sign in</button><button type="button" className="btn ghost" disabled={busy || !email || pw.length < 8} onClick={() => auth('up')}>Create account</button></div>
        </form>
      </Section>
    );
  }
  const label = { idle: 'Up to date', syncing: 'Syncing…', offline: 'Offline — changes are saved and will sync later', error: 'Sync error', 'signed-out': '', unconfigured: '', demo: '' }[s.status];
  return (
    <Section title="Bor/d Cloud">
      {s.accountMismatch && (
        <div className="banner" style={{ margin: '8px 16px', borderColor: 'var(--warning)' }}>
          <span>{s.mismatchReason === 'existing-cloud-data' ? 'This device and your cloud account both have data. What should happen?' : 'This device has data from a different account. What should happen to it?'}</span>
          <button className="btn sm" onClick={async () => { if (await confirmDialog({ title: 'Replace local data?', body: 'Local data on this device will be removed and replaced with this account\'s data. Export a backup first if unsure.', confirm: 'Replace', danger: true })) void resolveMismatch('replace'); }}>Use this account's data</button>
          <button className="btn sm" onClick={() => resolveMismatch('merge')}>Merge local data into this account</button>
        </div>
      )}
      <Row label="Account" sub={s.session.user.email ?? ''}><button className="btn ghost sm" onClick={() => signOut()}><LogOut size={14} /> Sign out</button></Row>
      <Row label="Status" sub={s.error && s.status === 'error' ? s.error : undefined}>
        <span className={cx('row small', s.status === 'error' ? 'neg' : s.status === 'idle' ? 'pos' : 'muted')}><Cloud size={15} /> {label}</span>
      </Row>
      <Row label="Pending changes" sub={s.lastSyncedAt ? `Last synced ${date(new Date(s.lastSyncedAt).toISOString().slice(0, 10))} ${new Date(s.lastSyncedAt).toLocaleTimeString()}` : 'Never synced'}>
        <span className="num muted">{s.pending}</span>
        <button className="btn sm" disabled={s.status === 'syncing'} onClick={() => syncNow()}><RefreshCw size={14} /> Sync now</button>
      </Row>
      <p className="faint small" style={{ padding: '0 16px 12px', margin: 0 }}>Task attachments stay on the device that added them (they are included in backup files).</p>
    </Section>
  );
}

function DataSection() {
  const expenses = useExpenses();
  const cats = useExpenseCategories();
  const methods = usePaymentMethods();
  const txs = useSavingsTx();
  const goals = useGoals();
  const { today } = useFmt();
  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [summary, setSummary] = useState<ImportSummary[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function pick(f: File) {
    setErr('');
    try {
      if (f.size > 200 * 1024 * 1024) throw new BackupError('File is too large to be a Bor/d backup.');
      const b = parseBackup(await f.text());
      setSummary(await previewImport(b));
      setBackup(b);
    } catch (e) { setErr(e instanceof BackupError ? e.message : 'Could not read that file.'); toast('Import failed', { tone: 'error' }); }
  }
  async function doImport(mode: 'merge' | 'replace') {
    if (!backup) return;
    if (mode === 'replace' && !(await confirmDialog({ title: 'Replace all data?', body: 'Everything currently in Bor/d on this device will be replaced by the backup. A recovery backup of your current data will download first.', confirm: 'Download recovery & replace', danger: true }))) return;
    setBusy(true);
    try {
      if (mode === 'replace') await exportBackupFile('recovery');
      const n = await applyImport(backup, mode);
      toast(`Import complete — ${n} record${n === 1 ? '' : 's'} ${mode === 'merge' ? 'added or updated' : 'restored'}`);
      setBackup(null);
    } catch (e) { toast(`Import failed: ${(e as Error).message}`, { tone: 'error' }); } finally { setBusy(false); }
  }
  const exportExpenses = () => download(`bord-expenses-${today}.csv`, toCSV(['Name', 'Amount', 'Currency', 'Category', 'Date', 'Time', 'Payment method', 'Notes'],
    expenses.map((e) => [e.name, centsToInput(e.amount), e.currency, cats.find((c) => c.id === e.categoryId)?.name ?? '', e.date, e.time ?? '', methods.find((m) => m.id === e.paymentMethodId)?.name ?? '', e.notes])), 'text/csv');
  const exportSavings = () => download(`bord-savings-${today}.csv`, toCSV(['Date', 'Goal', 'From goal', 'Type', 'Amount', 'Currency', 'Notes'],
    txs.map((t) => [t.date, goals.find((g) => g.id === t.goalId)?.name ?? '', goals.find((g) => g.id === t.fromGoalId)?.name ?? '', t.type, centsToInput(t.amount), t.currency, t.notes])), 'text/csv');

  return (
    <Section title="Data & backup" desc="Backups contain your private financial and task records. Store them somewhere safe and don't share them.">
      <Row label="Export backup" sub="Complete, versioned file (.json) for restoring on any device"><button className="btn sm primary" onClick={() => exportBackupFile()}><Download size={14} /> Export</button></Row>
      <Row label="Import backup" sub="Preview first, then merge or replace">
        <label className="btn sm" style={{ cursor: 'pointer' }}><Upload size={14} /> Choose file<input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { if (e.target.files?.[0]) void pick(e.target.files[0]); e.target.value = ''; }} /></label>
      </Row>
      {err && <p className="neg small" role="alert" style={{ padding: '0 16px' }}>{err}</p>}
      <Row label="CSV exports" sub="For spreadsheets — use the backup for full restores">
        <button className="btn sm" onClick={exportExpenses}><FileUp size={14} /> Expenses</button>
        <Link className="btn sm" to="/pendings">Tasks (Pendings ••• → Export)</Link>
        <button className="btn sm" onClick={exportSavings}><FileUp size={14} /> Savings</button>
      </Row>
      <Row label="Demo mode" sub="Explore with sample data in a separate database">
        {isDemo() ? <button className="btn sm" onClick={exitDemo}>Exit demo</button> : <button className="btn sm" onClick={enterDemo}>Try demo</button>}
      </Row>
      <Row label="Delete all data on this device" sub={syncConfigured ? 'Cloud data is not deleted — this only clears this device and signs out' : 'This cannot be undone'}>
        <button className="btn sm danger" onClick={async () => {
          if (!(await confirmDialog({ title: 'Delete all Bor/d data on this device?', body: 'Expenses, tasks, savings, templates and settings will be erased. A backup will download first.', confirm: 'Download backup & delete', danger: true }))) return;
          await exportBackupFile('final');
          await signOut().catch(() => null);
          await wipeAll();
          location.reload();
        }}>Delete…</button>
      </Row>
      {backup && (
        <Modal title="Import backup" onClose={() => setBackup(null)} footer={<>
          <button className="btn ghost" onClick={() => setBackup(null)}>Cancel</button>
          <button className="btn" disabled={busy} onClick={() => doImport('replace')}>Replace…</button>
          <button className="btn primary" disabled={busy} onClick={() => doImport('merge')}>Merge</button>
        </>}>
          <p className="muted" style={{ marginTop: 0 }}>Exported {new Date(backup.exportedAt).toLocaleString()} · format v{backup.version}</p>
          <table className="db" style={{ tableLayout: 'auto' }}>
            <thead><tr><th>Data</th><th className="num">Records</th><th className="num">New</th><th className="num">Newer</th><th className="num">Same/older</th></tr></thead>
            <tbody>{summary.map((s) => <tr key={s.table}><td>{s.table}</td><td className="num">{s.incoming}</td><td className="num">{s.added}</td><td className="num">{s.updated}</td><td className="num">{s.unchanged}</td></tr>)}</tbody>
          </table>
          <p className="faint small">Merge keeps your data and adds or updates records from the backup by their IDs — importing the same file twice creates no duplicates. {backup.attachments.length ? `${backup.attachments.length} attachment(s) included.` : ''}</p>
        </Modal>
      )}
    </Section>
  );
}

