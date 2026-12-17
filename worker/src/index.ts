// Bor/d Cloud API — Cloudflare Worker + D1.
// Local-first clients push changed records and pull others' changes by a per-user sequence cursor.

export interface Env {
  DB: D1Database;
  ALLOWED_EMAILS?: string;
  ALLOWED_ORIGINS?: string;
}

export const SYNC_TABLES = new Set([
  'expenses', 'templates', 'expenseCategories', 'paymentMethods', 'budgets', 'workspaces', 'tasks',
  'taskCategories', 'customProperties', 'savedViews', 'savingsGoals', 'savingsTx', 'settings', 'walletTx',
]);
const SESSION_DAYS = 90;
const PBKDF2_ITERATIONS = 100_000; // Workers maximum
const MAX_PUSH = 500;
const MAX_RECORD_BYTES = 256 * 1024;
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_ATTEMPTS = 10;

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// ---------- helpers ----------
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return hex(bits);
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const normEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '');

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function readJson<T>(req: Request): Promise<T> {
  try { return (await req.json()) as T; } catch { throw new HttpError(400, 'Invalid JSON body'); }
}

async function authUser(req: Request, env: Env): Promise<string> {
  const m = (req.headers.get('Authorization') ?? '').match(/^Bearer ([0-9a-f]{64})$/);
  if (!m) throw new HttpError(401, 'Not signed in');
  const row = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').bind(await sha256(m[1])).first<{ user_id: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) throw new HttpError(401, 'Session expired — sign in again');
  return row.user_id;
}

async function newSession(env: Env, userId: string) {
  const token = randomHex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, Date.now() + SESSION_DAYS * 86400_000).run();
  return token;
}

async function throttle(env: Env, key: string) {
  const now = Date.now();
  const row = await env.DB.prepare('SELECT count, window_start FROM login_attempts WHERE key = ?').bind(key).first<{ count: number; window_start: number }>();
  if (row && now - row.window_start < LOGIN_WINDOW_MS && row.count >= LOGIN_MAX_ATTEMPTS) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  if (!row || now - row.window_start >= LOGIN_WINDOW_MS) await env.DB.prepare('INSERT OR REPLACE INTO login_attempts (key, count, window_start) VALUES (?, 1, ?)').bind(key, now).run();
  else await env.DB.prepare('UPDATE login_attempts SET count = count + 1 WHERE key = ?').bind(key).run();
}

// ---------- handlers ----------
async function signup(req: Request, env: Env) {
  const { email: e, password } = await readJson<{ email?: string; password?: string }>(req);
  const email = normEmail(e);
  const allowed = (env.ALLOWED_EMAILS ?? '').split(',').map(normEmail).filter(Boolean);
  if (!email || !allowed.includes(email)) throw new HttpError(403, 'This email is not allowed to create an account.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be 8–200 characters.');
  if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, email, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, email, await hashPassword(password, salt), salt, Date.now()),
    env.DB.prepare('INSERT INTO user_state (user_id, seq) VALUES (?, 0)').bind(id),
  ]);
  return json({ token: await newSession(env, id), user: { id, email } }, 201);
}

async function login(req: Request, env: Env) {
  const { email: e, password } = await readJson<{ email?: string; password?: string }>(req);
  const email = normEmail(e);
  await throttle(env, `${email}|${req.headers.get('CF-Connecting-IP') ?? 'local'}`);
  const u = await env.DB.prepare('SELECT id, pw_hash, pw_salt FROM users WHERE email = ?').bind(email).first<{ id: string; pw_hash: string; pw_salt: string }>();
  const ok = !!u && typeof password === 'string' && safeEqual(await hashPassword(password, u.pw_salt), u.pw_hash);
  if (!ok) throw new HttpError(401, 'Wrong email or password.');
  return json({ token: await newSession(env, u!.id), user: { id: u!.id, email } });
}

async function logout(req: Request, env: Env) {
  const m = (req.headers.get('Authorization') ?? '').match(/^Bearer ([0-9a-f]{64})$/);
  if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(m[1])).run();
  return json({ ok: true });
}

interface PushRecord { tbl: string; id: string; data: { updatedAt: number; deletedAt?: number | null } & Record<string, unknown> }

async function push(req: Request, env: Env, userId: string) {
  const { records } = await readJson<{ records?: PushRecord[] }>(req);
  if (!Array.isArray(records)) throw new HttpError(400, 'records must be an array');
  if (records.length > MAX_PUSH) throw new HttpError(413, `Push at most ${MAX_PUSH} records at a time`);
  const stmts: D1PreparedStatement[] = [env.DB.prepare('INSERT OR IGNORE INTO user_state (user_id, seq) VALUES (?, 0)').bind(userId)];
  records.forEach((r, i) => {
    if (!r || !SYNC_TABLES.has(r.tbl) || typeof r.id !== 'string' || !r.id || r.id.length > 200) throw new HttpError(400, `Invalid record at index ${i}`);
    if (!r.data || typeof r.data !== 'object' || r.data.id !== r.id || !Number.isFinite(r.data.updatedAt)) throw new HttpError(400, `Invalid record data at index ${i}`);
    const body = JSON.stringify(r.data);
    if (body.length > MAX_RECORD_BYTES) throw new HttpError(413, `Record ${r.id} is too large`);
    // Last-write-wins: an older client_updated_at never overwrites a newer one.
    stmts.push(env.DB.prepare(
      `INSERT INTO records (user_id, tbl, id, data, client_updated_at, deleted, seq)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT seq FROM user_state WHERE user_id = ?1) + ?7)
       ON CONFLICT (user_id, tbl, id) DO UPDATE SET
         data = excluded.data, client_updated_at = excluded.client_updated_at, deleted = excluded.deleted, seq = excluded.seq
       WHERE excluded.client_updated_at >= records.client_updated_at`,
    ).bind(userId, r.tbl, r.id, body, Math.trunc(r.data.updatedAt), r.data.deletedAt ? 1 : 0, i + 1));
  });
  stmts.push(env.DB.prepare('UPDATE user_state SET seq = seq + ? WHERE user_id = ?').bind(records.length, userId));
  await env.DB.batch(stmts); // atomic
  const s = await env.DB.prepare('SELECT seq FROM user_state WHERE user_id = ?').bind(userId).first<{ seq: number }>();
  return json({ ok: true, seq: s?.seq ?? 0 });
}

async function pull(url: URL, env: Env, userId: string) {
  const since = Math.max(0, Number(url.searchParams.get('since') ?? 0) || 0);
  const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') ?? 1000) || 1000));
  // Cheap idle poll: one row read when nothing changed.
  const s = await env.DB.prepare('SELECT seq FROM user_state WHERE user_id = ?').bind(userId).first<{ seq: number }>();
  const head = s?.seq ?? 0;
  if (head <= since) return json({ records: [], next: since, more: false });
  const { results } = await env.DB.prepare('SELECT tbl, id, data, seq FROM records WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?')
    .bind(userId, since, limit).all<{ tbl: string; id: string; data: string; seq: number }>();
  const records = results.map((r) => ({ tbl: r.tbl, id: r.id, seq: r.seq, data: JSON.parse(r.data) }));
  return json({ records, next: records.length ? records[records.length - 1].seq : since, more: records.length === limit });
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (p === '/' && req.method === 'GET') return json({ name: 'Bor/d Cloud', ok: true });
  if (p === '/auth/signup' && req.method === 'POST') return signup(req, env);
  if (p === '/auth/login' && req.method === 'POST') return login(req, env);
  if (p === '/auth/logout' && req.method === 'POST') return logout(req, env);
  const userId = await authUser(req, env);
  if (p === '/me' && req.method === 'GET') {
    const u = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?').bind(userId).first();
    return json({ user: u });
  }
  if (p === '/sync/push' && req.method === 'POST') return push(req, env, userId);
  if (p === '/sync/pull' && req.method === 'GET') return pull(url, env, userId);
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let res: Response;
    try { res = await route(req, env); }
    catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message }, e.status);
      else { console.error(e); res = json({ error: 'Server error' }, 500); }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Env>;
