import { db, type DataTable } from './db';
import type { Base, ID } from './types';
import { uid } from '../lib/util';

type Listener = () => void;
const listeners = new Set<Listener>();
/** Subscribe to local writes (used by sync to schedule a push). */
export function onLocalChange(fn: Listener) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((l) => l());

export function base(id?: ID): Base {
  const t = Date.now();
  return { id: id ?? uid(), createdAt: t, updatedAt: t, deletedAt: null };
}

/** Insert or replace a record, stamping updatedAt and queuing it for sync. */
export async function put<T extends Base>(table: DataTable, rec: T): Promise<T> {
  const r = { ...rec, updatedAt: Math.max(Date.now(), (rec.updatedAt ?? 0) + 1) };
  await db.transaction('rw', db.table(table), db.outbox, async () => {
    await db.table(table).put(r);
    await db.outbox.put({ key: `${table}:${r.id}`, table, id: r.id });
  });
  emit();
  return r;
}

export async function bulkPut<T extends Base>(table: DataTable, recs: T[]): Promise<void> {
  if (!recs.length) return;
  const now = Date.now();
  const rs = recs.map((r) => ({ ...r, updatedAt: Math.max(now, (r.updatedAt ?? 0) + 1) }));
  await db.transaction('rw', db.table(table), db.outbox, async () => {
    await db.table(table).bulkPut(rs);
    await db.outbox.bulkPut(rs.map((r) => ({ key: `${table}:${r.id}`, table, id: r.id })));
  });
  emit();
}

export async function patch<T extends Base>(table: DataTable, id: ID, changes: Partial<T>): Promise<T | undefined> {
  const cur = (await db.table(table).get(id)) as T | undefined;
  if (!cur) return undefined;
  return put(table, { ...cur, ...changes });
}

/** Soft delete (tombstone) so deletions propagate through sync. */
export async function remove(table: DataTable, ids: ID | ID[]): Promise<void> {
  const list = Array.isArray(ids) ? ids : [ids];
  const recs = (await db.table(table).bulkGet(list)).filter(Boolean) as Base[];
  await bulkPut(table, recs.map((r) => ({ ...r, deletedAt: Date.now() })));
}
export async function restore(table: DataTable, ids: ID | ID[]): Promise<void> {
  const list = Array.isArray(ids) ? ids : [ids];
  const recs = (await db.table(table).bulkGet(list)).filter(Boolean) as Base[];
  await bulkPut(table, recs.map((r) => ({ ...r, deletedAt: null })));
}

export const alive = <T extends Base>(r: T | undefined | null): r is T => !!r && !r.deletedAt;

export async function all<T extends Base>(table: DataTable): Promise<T[]> {
  return (await db.table(table).toArray()).filter(alive) as T[];
}
