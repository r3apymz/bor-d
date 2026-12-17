import { db, DATA_TABLES, SCHEMA_VERSION, type DataTable } from './db';
import type { Attachment, Base } from './types';
import { blobToDataURL, dataURLToBlob } from '../lib/util';

export const BACKUP_FORMAT = 'bord-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  schemaVersion: number;
  app: 'Bor/d';
  exportedAt: string;
  tables: Partial<Record<DataTable, Base[]>>;
  attachments: (Omit<Attachment, 'blob'> & { data: string })[];
}

export async function createBackup(includeAttachments = true): Promise<BackupFile> {
  const tables: Partial<Record<DataTable, Base[]>> = {};
  for (const t of DATA_TABLES) tables[t] = (await db.table(t).toArray()) as Base[];
  const attachments: BackupFile['attachments'] = [];
  if (includeAttachments) {
    for (const a of await db.attachments.toArray()) {
      if (a.deletedAt) continue;
      const { blob, ...rest } = a;
      attachments.push({ ...rest, data: await blobToDataURL(blob) });
    }
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, schemaVersion: SCHEMA_VERSION, app: 'Bor/d', exportedAt: new Date().toISOString(), tables, attachments };
}

export class BackupError extends Error {}

const isRec = (r: unknown): r is Base =>
  !!r && typeof r === 'object' && typeof (r as Base).id === 'string' && (r as Base).id.length > 0 && (r as Base).id.length < 200 &&
  typeof (r as Base).updatedAt === 'number';

const AMOUNT_TABLES: DataTable[] = ['expenses', 'templates', 'budgets', 'savingsTx', 'walletTx'];

/** Validate and normalise an untrusted backup file. Throws BackupError on anything unexpected. */
export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new BackupError('This file is not valid JSON. It may be corrupted or not a Bor/d backup.'); }
  const b = raw as BackupFile;
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) throw new BackupError('This is not a Bor/d backup file.');
  if (typeof b.version !== 'number' || b.version > BACKUP_VERSION) throw new BackupError(`Backup version ${b.version} is newer than this app supports. Update Bor/d first.`);
  if (!b.tables || typeof b.tables !== 'object') throw new BackupError('Backup is missing its data section.');
  const tables: BackupFile['tables'] = {};
  for (const t of DATA_TABLES) {
    const rows = (b.tables as Record<string, unknown>)[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new BackupError(`"${t}" is malformed.`);
    for (const r of rows) {
      if (!isRec(r)) throw new BackupError(`A record in "${t}" is missing a valid id or timestamp.`);
      if (AMOUNT_TABLES.includes(t) && !Number.isSafeInteger((r as unknown as { amount: number }).amount)) throw new BackupError(`A record in "${t}" has an invalid amount.`);
    }
    tables[t] = rows as Base[];
  }
  const attachments = Array.isArray(b.attachments) ? b.attachments.filter((a) => isRec(a) && typeof a.data === 'string' && a.data.startsWith('data:')) : [];
  return { ...b, tables, attachments };
}

export interface ImportSummary { table: DataTable; incoming: number; added: number; updated: number; unchanged: number }

export async function previewImport(b: BackupFile): Promise<ImportSummary[]> {
  const out: ImportSummary[] = [];
  for (const t of DATA_TABLES) {
    const rows = b.tables[t] ?? [];
    if (!rows.length) continue;
    const existing = await db.table(t).bulkGet(rows.map((r) => r.id));
    let added = 0, updated = 0, unchanged = 0;
    rows.forEach((r, i) => {
      const e = existing[i] as Base | undefined;
      if (!e) added++; else if (r.updatedAt > e.updatedAt) updated++; else unchanged++;
    });
    out.push({ table: t, incoming: rows.filter((r) => !r.deletedAt).length, added, updated, unchanged });
  }
  return out;
}

/**
 * Merge: upsert by stable id, keeping whichever copy is newer (re-importing is idempotent).
 * Replace: wipe local data first (caller must create a recovery backup beforehand).
 */
export async function applyImport(b: BackupFile, mode: 'merge' | 'replace'): Promise<number> {
  let count = 0;
  const atts = await Promise.all(b.attachments.map(async ({ data, ...a }) => ({ ...a, blob: await dataURLToBlob(data) } as Attachment)));
  await db.transaction('rw', db.tables, async () => {
    if (mode === 'replace') {
      for (const t of DATA_TABLES) await db.table(t).clear();
      await db.attachments.clear();
    }
    for (const t of DATA_TABLES) {
      const rows = b.tables[t] ?? [];
      if (!rows.length) continue;
      const existing = await db.table(t).bulkGet(rows.map((r) => r.id));
      const toWrite = rows.filter((r, i) => !existing[i] || r.updatedAt > (existing[i] as Base).updatedAt);
      await db.table(t).bulkPut(toWrite);
      // queue for cloud sync so other devices receive restored data
      await db.outbox.bulkPut(toWrite.map((r) => ({ key: `${t}:${r.id}`, table: t, id: r.id })));
      count += toWrite.length;
    }
    if (atts.length) {
      const ex = await db.attachments.bulkGet(atts.map((a) => a.id));
      await db.attachments.bulkPut(atts.filter((_, i) => !ex[i]));
    }
  });
  return count;
}

export async function wipeAll() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear(); });
}
