// Bor/d Cloud sync (Cloudflare Worker + D1).
// Local-first: every write lands in IndexedDB + the outbox first; this module pushes the outbox and
// pulls other devices' changes whenever a connection is available.
import { create } from 'zustand';
import { db, DATA_TABLES, isDemo, type DataTable } from '../db/db';
import type { Base, SyncMetadata } from '../db/types';
import { onLocalChange } from '../db/repo';

const API = (import.meta.env.VITE_API_URL as string | undefined)?.trim().replace(/\/+$/, '') || '';
export const syncConfigured = !!API;

const TOKEN_KEY = 'bord.cloud.token';
const USER_KEY = 'bord.cloud.user';

export interface CloudSession { user: { id: string; email: string } }

interface SyncState {
  session: CloudSession | null;
  status: 'unconfigured' | 'signed-out' | 'idle' | 'syncing' | 'offline' | 'error' | 'demo';
  pending: number;
  lastSyncedAt: number | null;
  error: string | null;
  accountMismatch: string | null; // userId awaiting a choice about what to do with this device's local data
  mismatchReason: 'other-account' | 'existing-cloud-data' | null;
}
export const useSync = create<SyncState>(() => ({
  session: null, status: isDemo() ? 'demo' : syncConfigured ? 'signed-out' : 'unconfigured',
  pending: 0, lastSyncedAt: null, error: null, accountMismatch: null, mismatchReason: null,
}));

// ---------- session storage ----------
function readSession(): { token: string; session: CloudSession } | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const user = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
    return token && user?.id ? { token, session: { user } } : null;
  } catch { return null; }
}
function saveSession(token: string, user: CloudSession['user']) {
  try { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* ignore */ }
}
function clearSession() {
  try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
}

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function api<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const token = readSession()?.token;
  if (auth && token) headers.set('Authorization', `Bearer ${token}`);
  let res: Response;
  try { res = await fetch(API + path, { ...init, headers }); }
  catch { throw new ApiError(0, 'Can’t reach Bor/d Cloud — you may be offline.'); }
  if (res.status === 401 && auth) {
    clearSession();
    useSync.setState({ session: null, status: 'signed-out', error: 'Signed out — please sign in again.' });
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* not json */ }
    throw new ApiError(res.status, msg);
  }
  return (res.headers.get('Content-Type') ?? '').includes('application/json') ? ((await res.json()) as T) : (res as unknown as T);
}

async function meta(): Promise<SyncMetadata> {
  const m = await db.syncMeta.get('sync');
  return m ? { ...m, cursor: typeof m.cursor === 'number' ? m.cursor : null } : { id: 'sync', userId: null, cursor: null, lastSyncedAt: null, lastError: null };
}
async function refreshPending() {
  useSync.setState({ pending: await db.outbox.count() });
}

let running: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 5000;

export function syncNow(): Promise<void> {
  if (running) return running;
  running = doSync().finally(() => { running = null; });
  return running;
}

/** Push the outbox in chunks; only clear entries whose record didn't change again meanwhile. */
async function pushAll() {
  const out = await db.outbox.toArray();
  for (let i = 0; i < out.length; i += 200) {
    const chunk = out.slice(i, i + 200);
    const recs = await Promise.all(chunk.map((o) => db.table(o.table).get(o.id) as Promise<Base | undefined>));
    const records = chunk.map((o, j) => recs[j] && { tbl: o.table, id: o.id, data: recs[j] }).filter((r): r is NonNullable<typeof r> => !!r);
    if (records.length) await api('/sync/push', { method: 'POST', body: JSON.stringify({ records }) });
    await db.transaction('rw', [db.outbox, ...DATA_TABLES.map((t) => db.table(t))], async () => {
      for (let j = 0; j < chunk.length; j++) {
        const now = (await db.table(chunk[j].table).get(chunk[j].id)) as Base | undefined;
        if (!now || !recs[j] || now.updatedAt === recs[j]!.updatedAt) await db.outbox.delete(chunk[j].key);
      }
    });
  }
}

interface PullResponse { records: { tbl: string; id: string; seq: number; data: Base }[]; next: number; more: boolean }

/** Pull changes after our cursor; newer remote copies win, newer local copies are re-queued. */
async function pullAll(m: SyncMetadata): Promise<number> {
  let cursor = m.cursor ?? 0;
  for (;;) {
    const page = await api<PullResponse>(`/sync/pull?since=${cursor}&limit=1000`);
    if (page.records.length) {
      await db.transaction('rw', [db.outbox, ...DATA_TABLES.map((t) => db.table(t))], async () => {
        for (const row of page.records) {
          if (!(DATA_TABLES as readonly string[]).includes(row.tbl)) continue;
          const t = row.tbl as DataTable;
          const local = (await db.table(t).get(row.id)) as Base | undefined;
          if (!local || row.data.updatedAt > local.updatedAt) {
            await db.table(t).put(row.data);
            await db.outbox.delete(`${t}:${row.id}`);
          } else if (local.updatedAt > row.data.updatedAt) {
            await db.outbox.put({ key: `${t}:${row.id}`, table: t, id: row.id });
          }
        }
      });
    }
    cursor = page.next;
    await db.syncMeta.put({ ...(await meta()), cursor });
    if (!page.more) return cursor;
  }
}

async function doSync() {
  const st = useSync.getState();
  if (!API || isDemo() || !st.session || st.accountMismatch) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { useSync.setState({ status: 'offline' }); return; }
  useSync.setState({ status: 'syncing', error: null });
  try {
    await pushAll();
    const m = await meta();
    await pullAll(m);
    const now = Date.now();
    await db.syncMeta.put({ ...(await meta()), userId: st.session.user.id, lastSyncedAt: now, lastError: null });
    retryDelay = 5000;
    useSync.setState({ status: 'idle', lastSyncedAt: now, error: null });
    if ((await db.outbox.count()) > 0) scheduleSync(1500); // edits made during this sync
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const offline = e instanceof ApiError && e.status === 0;
    await db.syncMeta.put({ ...(await meta()), lastError: msg });
    if (!useSync.getState().session) return; // signed out by a 401
    useSync.setState({ status: offline ? 'offline' : 'error', error: msg });
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void syncNow(), retryDelay);
    retryDelay = Math.min(retryDelay * 2, 5 * 60000);
  } finally {
    await refreshPending();
  }
}

let debounce: ReturnType<typeof setTimeout> | null = null;
export function scheduleSync(ms = 2500) {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => void syncNow(), ms);
}

/** Queue every local record so a first sign-in uploads existing local data. */
async function queueAll() {
  for (const t of DATA_TABLES) {
    const ids = (await db.table(t).toCollection().primaryKeys()) as string[];
    await db.outbox.bulkPut(ids.map((id) => ({ key: `${t}:${id}`, table: t, id })));
  }
}

/** Does this device hold anything the user created (beyond first-run defaults)? */
async function localHasUserData(): Promise<boolean> {
  for (const t of ['expenses', 'tasks', 'savingsGoals', 'savingsTx', 'templates', 'budgets'] as const) {
    if ((await db.table(t).filter((r: Base) => !r.deletedAt).count()) > 0) return true;
  }
  return false;
}
async function wipeLocalData() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear(); });
}

async function onSession(session: CloudSession | null) {
  useSync.setState({ session, status: session ? 'idle' : 'signed-out', accountMismatch: null, mismatchReason: null, error: null });
  if (!session) return;
  const m = await meta();
  if (m.userId && m.userId !== session.user.id) {
    useSync.setState({ accountMismatch: session.user.id, mismatchReason: 'other-account', status: 'error', error: 'This device holds data from a different account.' });
    return;
  }
  if (!m.userId) {
    // First sign-in on this device.
    let remoteHasData = false;
    try { remoteHasData = (await api<PullResponse>('/sync/pull?since=0&limit=1')).records.length > 0; } catch { /* offline: decide later */ }
    if (remoteHasData && !(await localHasUserData())) {
      // Fresh device: download the account instead of uploading this device's default setup.
      await wipeLocalData();
      await db.syncMeta.put({ id: 'sync', userId: session.user.id, cursor: null, lastSyncedAt: null, lastError: null });
    } else if (remoteHasData) {
      useSync.setState({ accountMismatch: session.user.id, mismatchReason: 'existing-cloud-data', status: 'error', error: 'Both this device and your account already have data.' });
      return;
    } else {
      await queueAll();
      await db.syncMeta.put({ ...m, userId: session.user.id });
    }
  }
  void syncNow();
}

/** Resolve account mismatch: 'replace' wipes local data then downloads; 'merge' uploads local into the new account. */
export async function resolveMismatch(choice: 'replace' | 'merge') {
  const uid = useSync.getState().accountMismatch;
  if (!uid) return;
  if (choice === 'replace') {
    await wipeLocalData();
  } else {
    await queueAll();
  }
  await db.syncMeta.put({ id: 'sync', userId: uid, cursor: null, lastSyncedAt: null, lastError: null });
  useSync.setState({ accountMismatch: null, mismatchReason: null, status: 'idle', error: null });
  await syncNow();
}

let started = false;
export function initSync() {
  if (started) return;
  started = true;
  void refreshPending();
  void meta().then((m) => useSync.setState({ lastSyncedAt: m.lastSyncedAt }));
  onLocalChange(() => { void refreshPending(); if (useSync.getState().session) scheduleSync(); });
  if (!API || isDemo()) return;
  const saved = readSession();
  void onSession(saved?.session ?? null);
  window.addEventListener('online', () => scheduleSync(500));
  window.addEventListener('offline', () => { if (useSync.getState().session) useSync.setState({ status: 'offline' }); });
  setInterval(() => { if (useSync.getState().session && document.visibilityState === 'visible') void syncNow(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(300); });
}

interface AuthResponse { token: string; user: { id: string; email: string } }

export async function signIn(email: string, password: string) {
  if (!API) throw new Error('Bor/d Cloud is not configured');
  const r = await api<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false);
  saveSession(r.token, r.user);
  await onSession({ user: r.user });
}
/** Creates the account and signs in. Returns false (no email confirmation step). */
export async function signUp(email: string, password: string): Promise<boolean> {
  if (!API) throw new Error('Bor/d Cloud is not configured');
  const r = await api<AuthResponse>('/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) }, false);
  saveSession(r.token, r.user);
  await onSession({ user: r.user });
  return false;
}
export async function signOut() {
  if (API && readSession()) await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => null);
  clearSession();
  await onSession(null);
}

/** Test hook: reset module state between tests. */
export function __resetSyncForTests() { started = false; running = null; retryDelay = 5000; if (retryTimer) clearTimeout(retryTimer); if (debounce) clearTimeout(debounce); }
