// Offline-first sync behaviour against an in-memory fake of the Bor/d Cloud API (same rules as worker/src/index.ts).
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Base, Expense } from '../src/db/types';

// ---- environment shims ----
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k), clear: () => store.clear(),
};
let online = true;
Object.defineProperty(globalThis.navigator, 'onLine', { get: () => online, configurable: true });

// ---- fake server ----
const server = { seq: 0, rows: new Map<string, { tbl: string; id: string; data: Base; cu: number; seq: number }>(), pushes: 0 };
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  if (!online) throw new TypeError('Failed to fetch');
  const u = new URL(input);
  if (u.pathname === '/auth/login') return json({ token: 'a'.repeat(64), user: { id: 'user-1', email: 'me@example.com' } });
  if (new Headers(init.headers).get('Authorization') !== `Bearer ${'a'.repeat(64)}`) return json({ error: 'Not signed in' }, 401);
  if (u.pathname === '/sync/push') {
    server.pushes++;
    for (const r of JSON.parse(String(init.body)).records as { tbl: string; id: string; data: Base }[]) {
      const k = `${r.tbl}:${r.id}`; const ex = server.rows.get(k);
      if (!ex || r.data.updatedAt >= ex.cu) server.rows.set(k, { ...r, cu: r.data.updatedAt, seq: ++server.seq });
    }
    return json({ ok: true, seq: server.seq });
  }
  if (u.pathname === '/sync/pull') {
    const since = Number(u.searchParams.get('since')); const limit = Number(u.searchParams.get('limit'));
    const recs = [...server.rows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).slice(0, limit);
    return json({ records: recs.map(({ tbl, id, data, seq }) => ({ tbl, id, data, seq })), next: recs.length ? recs[recs.length - 1].seq : since, more: recs.length === limit });
  }
  return json({ error: 'Not found' }, 404);
}) as typeof fetch;

let sync: typeof import('../src/sync/sync');
let dbm: typeof import('../src/db/db');
let actions: typeof import('../src/db/actions');
let repo: typeof import('../src/db/repo');
let backup: typeof import('../src/db/backup');
let defaults: typeof import('../src/db/defaults');

beforeAll(async () => {
  vi.stubEnv('VITE_API_URL', 'https://api.test');
  sync = await import('../src/sync/sync');
  dbm = await import('../src/db/db');
  actions = await import('../src/db/actions');
  repo = await import('../src/db/repo');
  backup = await import('../src/db/backup');
  defaults = await import('../src/db/defaults');
});

/** Simulate switching to a fresh device signed into the same account. */
async function freshDevice() {
  await backup.wipeAll();
  await defaults.ensureDefaults();
  await dbm.db.outbox.clear(); // a fresh device's own defaults are irrelevant here
  sync.__resetSyncForTests();
}
const serverExpenses = () => [...server.rows.values()].filter((r) => r.tbl === 'expenses');

beforeEach(() => { online = true; });

describe('offline-first sync', () => {
  it('queues offline edits, pushes on reconnect, and a second device receives them', async () => {
    await freshDevice();
    await sync.signIn('me@example.com', 'correct horse');
    await sync.syncNow();
    expect(sync.useSync.getState().session?.user.id).toBe('user-1');

    online = false;
    const e = await actions.addExpense({ name: 'Trike', amount: 8000, date: '2026-12-01' });
    await sync.syncNow();
    expect(sync.useSync.getState().status).toBe('offline');
    expect(await dbm.db.outbox.get(`expenses:${e.id}`)).toBeDefined();
    expect(serverExpenses().find((r) => r.id === e.id)).toBeUndefined();

    online = true; // reconnect
    await sync.syncNow();
    expect(await dbm.db.outbox.count()).toBe(0);
    expect(serverExpenses().find((r) => r.id === e.id)?.data).toMatchObject({ name: 'Trike', amount: 8000 });

    // Device B: same account, empty local DB
    await freshDevice();
    await dbm.db.syncMeta.put({ id: 'sync', userId: 'user-1', cursor: null, lastSyncedAt: null, lastError: null });
    await sync.syncNow();
    expect((await dbm.db.expenses.get(e.id))?.amount).toBe(8000);

    // A deletion made elsewhere propagates as a tombstone
    const remote = server.rows.get(`expenses:${e.id}`)!;
    server.rows.set(`expenses:${e.id}`, { ...remote, data: { ...remote.data, deletedAt: Date.now(), updatedAt: remote.cu + 10 }, cu: remote.cu + 10, seq: ++server.seq });
    await sync.syncNow();
    expect((await dbm.db.expenses.get(e.id))?.deletedAt).toBeTruthy();
    expect((await repo.all<Expense>('expenses')).find((x) => x.id === e.id)).toBeUndefined();
  });

  it('local deletions and edits push; pushing the same data twice never duplicates', async () => {
    const e = await actions.addExpense({ name: 'Lunch', amount: 12000, date: '2026-12-01' });
    await sync.syncNow();
    const count = serverExpenses().length;
    await dbm.db.outbox.put({ key: `expenses:${e.id}`, table: 'expenses', id: e.id }); // re-queue unchanged record
    await sync.syncNow();
    expect(serverExpenses().length).toBe(count);
    await repo.remove('expenses', e.id);
    await sync.syncNow();
    expect(server.rows.get(`expenses:${e.id}`)!.data.deletedAt).toBeTruthy();
  });

  it('newer local edits win over older remote copies', async () => {
    const e = await actions.addExpense({ name: 'Coffee', amount: 5500, date: '2026-12-01' });
    await sync.syncNow();
    // remote gets an OLDER version (e.g. a slow device) — server keeps the newer one
    const r = server.rows.get(`expenses:${e.id}`)!;
    await fetch('https://api.test/sync/push', { method: 'POST', headers: { Authorization: `Bearer ${'a'.repeat(64)}` }, body: JSON.stringify({ records: [{ tbl: 'expenses', id: e.id, data: { ...r.data, amount: 1, updatedAt: r.cu - 1000 } }] }) });
    expect(server.rows.get(`expenses:${e.id}`)!.data).toMatchObject({ amount: 5500 });
    await repo.patch<Expense>('expenses', e.id, { amount: 6000 });
    await sync.syncNow();
    expect(server.rows.get(`expenses:${e.id}`)!.data).toMatchObject({ amount: 6000 });
    expect((await dbm.db.expenses.get(e.id))!.amount).toBe(6000);
  });

  it('first sign-in on a fresh device downloads the account instead of uploading its defaults', async () => {
    const serverCats = [...server.rows.values()].filter((r) => r.tbl === 'expenseCategories').length;
    const rowsBefore = server.rows.size;
    await freshDevice(); // has its own default categories, never signed in
    expect(await dbm.db.syncMeta.get('sync')).toBeUndefined();
    await sync.signIn('me@example.com', 'correct horse');
    await sync.syncNow();
    expect(server.rows.size).toBe(rowsBefore); // nothing from this device's defaults was uploaded
    expect((await dbm.db.expenseCategories.toArray()).length).toBe(serverCats);
    expect((await repo.all<Expense>('expenses')).map((e) => e.name)).toContain('Coffee');
  });

  it('wallet records (money in, balance check-ins) sync to other devices', async () => {
    const methods = await dbm.db.paymentMethods.toArray();
    const inc = await actions.addIncome({ walletId: methods[0].id, amount: 150000, source: 'Allowance' });
    await sync.syncNow();
    expect(server.rows.get(`walletTx:${inc.id}`)?.data).toMatchObject({ amount: 150000, source: 'Allowance' });
    await freshDevice();
    await dbm.db.syncMeta.put({ id: 'sync', userId: 'user-1', cursor: null, lastSyncedAt: null, lastError: null });
    await sync.syncNow();
    expect((await dbm.db.walletTx.get(inc.id))?.amount).toBe(150000);
  });

  it('Paid → GoTyme income syncs, and unticking on another device removes it everywhere', async () => {
    const { createWorkspace } = await import('../src/db/defaults');
    const created = await createWorkspace('Videos', 'Video Tracker', 5);
    const ws = (await dbm.db.workspaces.get(created.id))!;
    const v = await repo.put('tasks', actions.newTask(ws.id, { name: 'Hakeem Part 5', props: { [ws.payout!.amountPropId]: 90000 } }));
    await actions.setTaskProp(v, ws, ws.payout!.paidPropId, true);
    await sync.syncNow();
    const id = actions.payIncomeId(v.id);
    expect(server.rows.get(`walletTx:${id}`)?.data).toMatchObject({ amount: 90000, source: 'Salary' });

    // device B: pull, untick, push
    await freshDevice();
    await dbm.db.syncMeta.put({ id: 'sync', userId: 'user-1', cursor: null, lastSyncedAt: null, lastError: null });
    await sync.syncNow();
    expect((await dbm.db.walletTx.get(id))?.deletedAt).toBeFalsy();
    const wsB = (await dbm.db.workspaces.get(ws.id))!;
    await actions.setTaskProp((await dbm.db.tasks.get(v.id))!, wsB, wsB.payout!.paidPropId, false);
    await sync.syncNow();
    expect(server.rows.get(`walletTx:${id}`)!.data.deletedAt).toBeTruthy();

    // device A again: receives the removal
    await freshDevice();
    await dbm.db.syncMeta.put({ id: 'sync', userId: 'user-1', cursor: null, lastSyncedAt: null, lastError: null });
    await sync.syncNow();
    expect((await dbm.db.walletTx.get(id))?.deletedAt).toBeTruthy();
  });

  it('a 401 signs the device out without losing local data', async () => {
    store.set('bord.cloud.token', 'b'.repeat(64));
    const e = await actions.addExpense({ name: 'Load', amount: 5000, date: '2026-12-01' });
    await sync.syncNow();
    expect(sync.useSync.getState().session).toBeNull();
    expect(await dbm.db.expenses.get(e.id)).toBeDefined();
    expect(await dbm.db.outbox.get(`expenses:${e.id}`)).toBeDefined();
  });
});
