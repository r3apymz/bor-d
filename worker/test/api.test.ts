import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Miniflare } from 'miniflare';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

// Runs the real Worker in workerd (local Cloudflare runtime) with an in-memory D1 database.
let mf: Miniflare;
const SELF = { fetch: (url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never) as unknown as Promise<Response> };
const env = { get DB() { return mf.getD1Database('DB'); } };
beforeAll(async () => {
  const out = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', write: false, target: 'es2022', platform: 'neutral' });
  mf = new Miniflare({
    modules: true, script: out.outputFiles[0].text, compatibilityDate: '2024-11-01',
    d1Databases: ['DB'],
    bindings: { ALLOWED_EMAILS: 'a@example.com,b@example.com', ALLOWED_ORIGINS: 'tauri://localhost,https://localhost' },
  });
  const db = await mf.getD1Database('DB');
  const sql = readFileSync('migrations/0001_init.sql', 'utf8').replace(/--.*$/gm, '');
  for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
}, 60000);
afterAll(async () => { await mf?.dispose(); });

const API = 'https://api.test';
const call = (path: string, init: RequestInit & { token?: string } = {}) =>
  SELF.fetch(API + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
  });
const post = (path: string, body: unknown, token?: string) => call(path, { method: 'POST', body: JSON.stringify(body), token });

async function account(email: string) {
  let r = await post('/auth/signup', { email, password: 'correct horse' });
  if (r.status === 409) r = await post('/auth/login', { email, password: 'correct horse' });
  return ((await r.json()) as { token: string }).token;
}
const rec = (id: string, updatedAt: number, extra: Record<string, unknown> = {}) =>
  ({ tbl: 'expenses', id, data: { id, updatedAt, deletedAt: null, name: 'Lunch', amount: 12000, ...extra } });
const pull = async (token: string, since = 0, limit = 1000) =>
  (await (await call(`/sync/pull?since=${since}&limit=${limit}`, { token })).json()) as { records: { id: string; seq: number; data: any }[]; next: number; more: boolean };

describe('auth', () => {
  it('blocks signup for emails not on the allowlist', async () => {
    const r = await post('/auth/signup', { email: 'stranger@example.com', password: 'correct horse' });
    expect(r.status).toBe(403);
  });
  it('signs up, logs in, rejects bad passwords and requires a token', async () => {
    await account('a@example.com');
    expect((await post('/auth/login', { email: 'A@example.com ', password: 'correct horse' })).status).toBe(200);
    expect((await post('/auth/login', { email: 'a@example.com', password: 'wrong pass!' })).status).toBe(401);
    expect((await call('/sync/pull')).status).toBe(401);
  });
  it('rejects expired sessions', async () => {
    const token = await account('a@example.com');
    await (await env.DB).prepare('UPDATE sessions SET expires_at = 1').run();
    expect((await call('/sync/pull', { token })).status).toBe(401);
  });
  it('logout revokes the token', async () => {
    const token = await account('b@example.com');
    await post('/auth/logout', {}, token);
    expect((await call('/me', { token })).status).toBe(401);
  });
});

describe('sync', () => {
  it('isolates users', async () => {
    const a = await account('a@example.com');
    const b = await account('b@example.com');
    await post('/sync/push', { records: [rec('a-secret', 10)] }, a);
    expect((await pull(b)).records.find((r) => r.id === 'a-secret')).toBeUndefined();
    expect((await pull(a)).records.find((r) => r.id === 'a-secret')).toBeDefined();
  });

  it('last write wins: older updates never overwrite newer ones', async () => {
    const a = await account('a@example.com');
    await post('/sync/push', { records: [rec('lww', 200, { amount: 200 })] }, a);
    await post('/sync/push', { records: [rec('lww', 100, { amount: 100 })] }, a);
    expect((await pull(a)).records.find((r) => r.id === 'lww')!.data.amount).toBe(200);
    await post('/sync/push', { records: [rec('lww', 300, { amount: 300 })] }, a);
    expect((await pull(a)).records.find((r) => r.id === 'lww')!.data.amount).toBe(300);
  });

  it('paginates by seq cursor, returns tombstones, and idle polls are empty', async () => {
    const a = await account('b@example.com');
    const start = (await pull(a)).next;
    await post('/sync/push', { records: [rec('p1', 1), rec('p2', 1), rec('p3', 1)] }, a);
    const page1 = await pull(a, start, 2);
    expect(page1.records.map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(page1.more).toBe(true);
    const page2 = await pull(a, page1.next, 2);
    expect(page2.records.map((r) => r.id)).toEqual(['p3']);
    expect((await pull(a, page2.next)).records).toEqual([]);
    await post('/sync/push', { records: [rec('p2', 5, { deletedAt: 5 })] }, a);
    const del = await pull(a, page2.next);
    expect(del.records).toHaveLength(1);
    expect(del.records[0].data.deletedAt).toBe(5);
  });

  it('pushing the same records twice does not duplicate them', async () => {
    const a = await account('a@example.com');
    const before = (await pull(a)).records.length;
    await post('/sync/push', { records: [rec('dup', 7)] }, a);
    await post('/sync/push', { records: [rec('dup', 7)] }, a);
    const ids = (await pull(a)).records.map((r) => r.id);
    expect(ids.filter((x) => x === 'dup')).toHaveLength(1);
    expect(ids.length).toBe(before + 1);
  });

  it('validates pushed records', async () => {
    const a = await account('a@example.com');
    expect((await post('/sync/push', { records: [{ tbl: 'users', id: 'x', data: { id: 'x', updatedAt: 1 } }] }, a)).status).toBe(400);
    expect((await post('/sync/push', { records: [{ tbl: 'expenses', id: 'x', data: { id: 'y', updatedAt: 1 } }] }, a)).status).toBe(400);
  });
});

describe('cors', () => {
  it('allows only app origins', async () => {
    const ok = await SELF.fetch(API + '/', { headers: { Origin: 'tauri://localhost' } });
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('tauri://localhost');
    const bad = await SELF.fetch(API + '/', { headers: { Origin: 'https://evil.example' } });
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
