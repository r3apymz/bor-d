import { useState } from 'react';
import { FileUp } from 'lucide-react';
import { Field, Modal } from '../components/ui';
import { useWorkspaces } from '../db/hooks';
import { db } from '../db/db';
import { base, bulkPut } from '../db/repo';
import { createWorkspace } from '../db/defaults';
import { newTask } from '../db/actions';
import type { CustomProperty, CustomPropertyValue, ID, Task, TaskCategory } from '../db/types';
import { parseCSV } from '../lib/csv';
import { parseLooseDate } from '../lib/dates';
import { parseMoney } from '../lib/money';
import { SWATCHES, escapeHtml } from '../lib/util';
import { toast } from '../state/ui';

const FIELDS = [
  { key: 'name', label: 'Name', guess: /^(name|title|task|aa?ssignment)$/i },
  { key: 'date', label: 'Date', guess: /(date|due|deadline|when)/i },
  { key: 'category', label: 'Category', guess: /(category|type|tag|class|subject)/i },
  { key: 'notes', label: 'Notes', guess: /(notes?|description|details|remarks)/i },
  { key: 'done', label: 'Complete', guess: /(complete|done|finished|checkbox|✓)/i },
  { key: 'status', label: 'Status', guess: /^status$/i },
] as const;
/** Extra mappings when importing into a workspace with a payment link (e.g. Video Tracker). */
const PAY_FIELDS = [
  { key: 'price', label: 'Price', guess: /(price|amount|rate|fee|pay$)/i },
  { key: 'paid', label: 'Paid', guess: /(payment|paid)/i },
  { key: 'started', label: 'Date started', guess: /(start)/i },
] as const;
type PayKey = (typeof PAY_FIELDS)[number]['key'];
const PAID_VALUE = /^(paid|yes|y|true|done|complete|completed|✓|✔|☑|checked|x|1)$/i;
type FieldKey = (typeof FIELDS)[number]['key'];
const TRUTHY = /^(yes|y|true|done|complete|completed|finished|✓|✔|☑|checked|x|1)$/i;
const cleanMoney = (s: string) => parseMoney(s.replace(/[^\d.,]/g, '')) ;

export function NotionImport({ defaultWorkspaceId, onClose, onDone }: { defaultWorkspaceId: ID | null; onClose: () => void; onDone: (wsId: ID) => void }) {
  const workspaces = useWorkspaces().filter((w) => !w.archived);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<Record<FieldKey, number>>({ name: -1, date: -1, category: -1, notes: -1, done: -1, status: -1 });
  const [extra, setExtra] = useState<Set<number>>(new Set());
  const [payMap, setPayMap] = useState<Record<PayKey, number>>({ price: -1, paid: -1, started: -1 });
  const [target, setTarget] = useState<string>(defaultWorkspaceId ?? '__new');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const header = rows[0] ?? [];
  const isPayTarget = target === '__newvideo' || !!workspaces.find((w) => w.id === target)?.payout;
  const usedCols = new Set([...Object.values(map), ...(isPayTarget ? Object.values(payMap) : [])].filter((i) => i >= 0));
  const body = rows.slice(1).filter((r) => r.some((c) => c.trim()));

  async function load(f: File) {
    setErr('');
    if (f.size > 20 * 1024 * 1024) return setErr('File is too large (max 20 MB).');
    const text = await f.text();
    const parsed = parseCSV(text);
    if (parsed.length < 2 || parsed[0].length < 1) return setErr('This CSV has no data rows.');
    setFileName(f.name.replace(/\.csv$/i, '').replace(/\s[0-9a-f]{32}$/i, ''));
    setRows(parsed);
    const m = { name: -1, date: -1, category: -1, notes: -1, done: -1, status: -1 } as Record<FieldKey, number>;
    const used = new Set<number>();
    for (const fd of FIELDS) {
      const i = parsed[0].findIndex((h, idx) => !used.has(idx) && fd.guess.test(h.trim()) && !(fd.key === 'date' && /start/i.test(h)));
      if (i >= 0) { m[fd.key] = i; used.add(i); }
    }
    if (m.name < 0) { m.name = 0; used.add(0); }
    const pm = { price: -1, paid: -1, started: -1 } as Record<PayKey, number>;
    for (const fd of PAY_FIELDS) {
      const i = parsed[0].findIndex((h, idx) => !used.has(idx) && fd.guess.test(h.trim()));
      if (i >= 0) { pm[fd.key] = i; used.add(i); }
    }
    setMap(m);
    setPayMap(pm);
    setExtra(new Set(parsed[0].map((_, i) => i).filter((i) => !used.has(i))));
  }

  const mappedRow = (r: string[]) => ({
    name: (r[map.name] ?? '').trim(),
    date: map.date >= 0 ? parseLooseDate(r[map.date] ?? '') : null,
    category: map.category >= 0 ? (r[map.category] ?? '').split(',')[0].trim() : '',
    notes: map.notes >= 0 ? r[map.notes] ?? '' : '',
    done: map.done >= 0 ? TRUTHY.test((r[map.done] ?? '').trim()) : false,
    status: map.status >= 0 ? (r[map.status] ?? '').trim() : '',
  });

  async function run() {
    setBusy(true);
    try {
      const wsId = target === '__new' ? (await createWorkspace(fileName || 'Imported', 'Blank', workspaces.length)).id
        : target === '__newvideo' ? (await createWorkspace(fileName || 'Video Tracker', 'Video Tracker', workspaces.length)).id : target;
      const ws = await db.workspaces.get(wsId);
      const statuses = ws?.statuses ?? [];
      const existingCats = (await db.taskCategories.where('workspaceId').equals(wsId).toArray()).filter((c) => !c.deletedAt);
      const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));
      const newCats: TaskCategory[] = [];
      const newProps: CustomProperty[] = [];
      const existingProps = (await db.customProperties.where('workspaceId').equals(wsId).toArray()).filter((p) => !p.deletedAt);
      const propIdx = new Map<number, string>();
      const payWs = ws?.payout ?? null;
      const startedProp = existingProps.find((p) => p.type === 'date' && /start/i.test(p.name));
      for (const i of extra) {
        if (payWs && Object.values(payMap).includes(i)) continue;
        const name = header[i].trim() || `Column ${i + 1}`;
        const found = existingProps.find((p) => p.name === name);
        if (found) { propIdx.set(i, found.id); continue; }
        const p: CustomProperty = { ...base(), workspaceId: wsId, name, type: 'text', options: [], order: existingProps.length + newProps.length, hidden: false };
        newProps.push(p); propIdx.set(i, p.id);
      }
      const tasks: Task[] = [];
      for (const r of body) {
        const m = mappedRow(r);
        if (!m.name) continue;
        let categoryId: string | null = null;
        if (m.category) {
          categoryId = catByName.get(m.category.toLowerCase()) ?? null;
          if (!categoryId) {
            const c: TaskCategory = { ...base(), workspaceId: wsId, name: m.category, color: SWATCHES[(existingCats.length + newCats.length) % SWATCHES.length], order: existingCats.length + newCats.length };
            newCats.push(c); catByName.set(m.category.toLowerCase(), c.id); categoryId = c.id;
          }
        }
        const statusMatch = statuses.find((s) => s.toLowerCase() === m.status.toLowerCase()) ?? null;
        const done = m.done || (!!statusMatch && statusMatch === statuses[statuses.length - 1]);
        const props: Record<string, CustomPropertyValue> = {};
        for (const [i, pid] of propIdx) if (r[i]?.trim()) props[pid] = r[i].trim();
        // Paid work: price as money, Paid/Not Paid as the checkbox. Already-paid rows are recorded
        // as paid but never add money to a wallet (that money was received before Bor/d).
        if (payWs) {
          if (payMap.price >= 0) { const c = cleanMoney(r[payMap.price] ?? ''); if (c != null && c > 0) props[payWs.amountPropId] = c; }
          if (payMap.paid >= 0) { const v = (r[payMap.paid] ?? '').trim(); props[payWs.paidPropId] = PAID_VALUE.test(v) && !/not|un/i.test(v); }
          if (payMap.started >= 0 && startedProp) { const d = parseLooseDate(r[payMap.started] ?? ''); if (d) props[startedProp.id] = d; }
        }
        tasks.push(newTask(wsId, {
          name: m.name.slice(0, 500), date: m.date, categoryId, done, completedAt: done ? Date.now() : null,
          status: done ? statuses[statuses.length - 1] ?? null : statusMatch ?? statuses[0] ?? null,
          notes: m.notes ? `<p>${escapeHtml(m.notes).replace(/\n/g, '<br>')}</p>` : '', props, order: tasks.length,
        }));
      }
      await bulkPut('taskCategories', newCats);
      await bulkPut('customProperties', newProps);
      await bulkPut('tasks', tasks);
      toast(`Imported ${tasks.length} tasks`);
      onDone(wsId); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Modal wide title="Import from Notion (CSV)" onClose={onClose} footer={rows.length ? <>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || map.name < 0} onClick={run}>Import {body.length} rows</button>
    </> : undefined}>
      {!rows.length ? (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>In Notion, open the database → ••• → Export → Markdown & CSV. Unzip it, then choose the <b>.csv</b> file here.</p>
          <label className="btn" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}><FileUp size={15} /> Choose CSV file
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          </label>
          {err && <div className="neg small" role="alert">{err}</div>}
        </div>
      ) : (
        <div className="stack">
          <Field label="Import into">
            <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="__new">New workspace “{fileName || 'Imported'}”</option>
              <option value="__newvideo">New Video Tracker “{fileName || 'Video Tracker'}” (price + paid → wallet)</option>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
          <div className="grid2">
            {FIELDS.map((f) => (
              <Field key={f.key} label={`Bor/d ${f.label}`}>
                <select className="select" value={map[f.key]} onChange={(e) => {
                  const v = Number(e.target.value);
                  setMap({ ...map, [f.key]: v });
                  const x = new Set(extra); x.delete(v); if (map[f.key] >= 0) x.add(map[f.key]); setExtra(x);
                }}>
                  <option value={-1}>— Skip —</option>
                  {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </Field>
            ))}
          </div>
          {isPayTarget && (
            <div className="grid2">
              {PAY_FIELDS.map((f) => (
                <Field key={f.key} label={`Bor/d ${f.label}`}>
                  <select className="select" value={payMap[f.key]} onChange={(e) => {
                    const v = Number(e.target.value);
                    const x = new Set(extra); x.delete(v); if (payMap[f.key] >= 0) x.add(payMap[f.key]); setExtra(x);
                    setPayMap({ ...payMap, [f.key]: v });
                  }}>
                    <option value={-1}>— Skip —</option>
                    {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          )}
          {isPayTarget && <p className="faint small" style={{ margin: 0 }}>Rows already marked Paid are imported as paid but don't add money to your wallet — that money was received before Bor/d.</p>}
          {header.some((_, i) => !usedCols.has(i)) && (
            <div>
              <div className="field"><span>Keep other columns as custom text properties</span></div>
              <div className="row wrap" style={{ marginTop: 6 }}>
                {header.map((h, i) => usedCols.has(i) ? null : (
                  <label key={i} className="chip" style={{ height: 28, cursor: 'pointer' }}>
                    <input type="checkbox" checked={extra.has(i)} onChange={() => { const x = new Set(extra); x.has(i) ? x.delete(i) : x.add(i); setExtra(x); }} /> {h || `Column ${i + 1}`}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="table-wrap">
            <table className="db" style={{ minWidth: 640 }}>
              <thead><tr><th style={{ width: 50 }}>Done</th><th>Name</th><th>Date</th><th>Category</th><th>Notes</th></tr></thead>
              <tbody>{body.slice(0, 8).map((r, i) => { const m = mappedRow(r); return (
                <tr key={i}><td>{m.done ? '✓' : ''}</td><td>{m.name || <span className="neg">missing</span>}</td><td>{m.date ?? ''}</td><td>{m.category}</td><td>{m.notes}</td></tr>
              ); })}</tbody>
            </table>
          </div>
          <p className="faint small" style={{ margin: 0 }}>Previewing {Math.min(8, body.length)} of {body.length} rows. Rows without a name are skipped.</p>
          {err && <div className="neg small" role="alert">{err}</div>}
        </div>
      )}
    </Modal>
  );
}
