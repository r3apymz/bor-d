import { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { Archive, Bold, Copy, Italic, List, ListChecks, ListOrdered, MoreHorizontal, Paperclip, Plus, Trash2, Underline, X, ArchiveRestore } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CommitInput, Drawer, Menu } from '../components/ui';
import { saveAttachment, openAttachment } from '../components/forms';
import { db } from '../db/db';
import { useCustomProps, useFmt, useTaskCategories, useWorkspaces } from '../db/hooks';
import { base, patch, put, remove, restore } from '../db/repo';
import { setTaskDone, setTaskStatus } from '../db/actions';
import type { CustomProperty, CustomPropertyValue, Task } from '../db/types';
import { openTask, toast, useUI } from '../state/ui';
import { uid } from '../lib/util';
import { centsToInput, parseMoney } from '../lib/money';
import { changeTaskProp } from '../components/payout';

export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 'p', 'br', 'ul', 'ol', 'li', 'div', 'span', 'a', 'h3'],
    ALLOWED_ATTR: ['class', 'href'],
  });
}
export const htmlToText = (html: string) => html.replace(/<(br|\/p|\/li|\/div)>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

export function TaskDetailHost() {
  const id = useUI((s) => s.taskDetail);
  const task = useLiveQuery(() => (id ? db.tasks.get(id) : undefined), [id]);
  if (!id || !task || task.deletedAt) return null;
  return <TaskDetail key={task.id} task={task} />;
}

function TaskDetail({ task }: { task: Task }) {
  const { date } = useFmt();
  const workspaces = useWorkspaces();
  const ws = workspaces.find((w) => w.id === task.workspaceId);
  const cats = useTaskCategories().filter((c) => c.workspaceId === task.workspaceId);
  const props = useCustomProps().filter((p) => p.workspaceId === task.workspaceId);
  const statuses = ws?.statuses ?? [];
  const set = (c: Partial<Task>) => patch<Task>('tasks', task.id, c);
  const close = () => openTask(null);
  const [newSub, setNewSub] = useState('');

  async function moveTo(wsId: string) {
    // categories are per workspace: carry the category by name, creating it if needed
    let categoryId: string | null = null;
    const cur = cats.find((c) => c.id === task.categoryId);
    if (cur) {
      const all = await db.taskCategories.where('workspaceId').equals(wsId).toArray();
      const match = all.find((c) => !c.deletedAt && c.name === cur.name);
      categoryId = match?.id ?? (await put('taskCategories', { ...base(), workspaceId: wsId, name: cur.name, color: cur.color, order: all.length })).id;
    }
    await set({ workspaceId: wsId, categoryId, props: {} });
    toast(`Moved to ${workspaces.find((w) => w.id === wsId)?.name}`);
  }

  return (
    <Drawer onClose={close} label="Task details">
      <div className="row" style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-soft)', position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 2 }}>
        <span className="faint small" style={{ flex: 1 }}>{ws?.name}{task.archived ? ' · Archived' : ''}</span>
        <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Task actions" onClick={o}><MoreHorizontal size={16} /></button>} items={[
          { label: 'Duplicate', icon: <Copy size={14} />, onClick: async () => { const t = await put<Task>('tasks', { ...task, ...base(), name: task.name + ' (copy)', subtasks: task.subtasks.map((s) => ({ ...s, id: uid() })) }); openTask(t.id); } },
          { label: task.archived ? 'Unarchive' : 'Archive', icon: task.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />, onClick: () => set({ archived: !task.archived }) },
          { sep: true, label: '' },
          { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onClick: async () => { close(); await remove('tasks', task.id); toast('Task deleted', { undo: () => restore('tasks', task.id) }); } },
        ]} />
        <button className="btn ghost icon sm" aria-label="Close" onClick={close}><X size={16} /></button>
      </div>
      <div style={{ padding: 16 }} className="stack">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" className="check" style={{ marginTop: 9 }} checked={task.done} onChange={(e) => setTaskDone(task, e.target.checked, statuses)} aria-label="Complete" />
          <CommitInput value={task.name} onCommit={(v) => v.trim() && set({ name: v.trim() })} aria-label="Task name" placeholder="Untitled"
            className="cell-input" style={{ fontSize: 20, fontWeight: 650, height: 40 }} />
        </div>

        <div>
          <Prop label="Workspace">
            <select className="cell-input" value={task.workspaceId} onChange={(e) => moveTo(e.target.value)}>
              {workspaces.filter((w) => !w.archived || w.id === task.workspaceId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Prop>
          <Prop label="Due date"><div className="row">
            <input type="date" className="cell-input" value={task.date ?? ''} onChange={(e) => set({ date: e.target.value || null, ...(e.target.value ? {} : { time: null }) })} />
            <input type="time" className="cell-input" value={task.time ?? ''} disabled={!task.date} onChange={(e) => set({ time: e.target.value || null })} aria-label="Due time" />
          </div></Prop>
          <Prop label="Category">
            <select className="cell-input" value={task.categoryId ?? ''} onChange={(e) => set({ categoryId: e.target.value || null })}>
              <option value="">Empty</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Prop>
          <Prop label="Status">
            <select className="cell-input" value={task.status ?? ''} onChange={(e) => setTaskStatus(task, e.target.value || null, statuses)}>
              <option value="">Empty</option>{statuses.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Prop>
          <Prop label="Priority">
            <select className="cell-input" value={task.priority} onChange={(e) => set({ priority: Number(e.target.value) as Task['priority'] })}>
              <option value={0}>None</option><option value={1}>Low</option><option value={2}>Medium</option><option value={3}>High</option>
            </select>
          </Prop>
          <details>
            <summary className="faint small" style={{ cursor: 'pointer', padding: '6px 0' }}>More properties</summary>
            <Prop label="Repeat">
              <select className="cell-input" value={task.recurrence} onChange={(e) => set({ recurrence: e.target.value as Task['recurrence'] })}>
                <option value="none">Never</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
              </select>
            </Prop>
            <Prop label="Reminder">
              <select className="cell-input" value={task.reminderMinutes ?? ''} onChange={(e) => set({ reminderMinutes: e.target.value === '' ? null : Number(e.target.value) })}>
                <option value="">Default (day before & day of)</option><option value={0}>At due time</option><option value={15}>15 min before</option><option value={60}>1 hour before</option><option value={180}>3 hours before</option>
              </select>
            </Prop>
            {task.recurrence !== 'none' && !task.date && <p className="warn small">Set a due date so the next occurrence can be scheduled.</p>}
          </details>
          {props.filter((p) => !p.hidden).map((p) => (
            <Prop key={p.id} label={p.name}><PropEditor prop={p} value={task.props[p.id] ?? null} onChange={(v) => void changeTaskProp(task, ws, p.id, v)} /></Prop>
          ))}
        </div>

        <section>
          <h3 className="card-title" style={{ marginBottom: 6 }}>Subtasks {task.subtasks.length ? <span className="faint">{task.subtasks.filter((s) => s.done).length}/{task.subtasks.length}</span> : null}</h3>
          {task.subtasks.map((s) => (
            <div key={s.id} className="row" style={{ minHeight: 34 }}>
              <input type="checkbox" className="check" checked={s.done} aria-label={`Complete ${s.text}`} onChange={() => set({ subtasks: task.subtasks.map((x) => x.id === s.id ? { ...x, done: !x.done } : x) })} />
              <CommitInput value={s.text} className={s.done ? 'cell-input done-text' : 'cell-input'} onCommit={(v) => set({ subtasks: task.subtasks.map((x) => x.id === s.id ? { ...x, text: v } : x) })} aria-label="Subtask" />
              <button className="btn ghost icon sm" aria-label="Remove subtask" onClick={() => set({ subtasks: task.subtasks.filter((x) => x.id !== s.id) })}><X size={14} /></button>
            </div>
          ))}
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (!newSub.trim()) return; set({ subtasks: [...task.subtasks, { id: uid(), text: newSub.trim(), done: false }] }); setNewSub(''); }}>
            <Plus size={14} className="faint" /><input className="cell-input" value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="Add subtask" aria-label="New subtask" />
          </form>
        </section>

        <section>
          <h3 className="card-title" style={{ marginBottom: 6 }}>Notes</h3>
          <RichText value={task.notes} onChange={(html) => set({ notes: html })} />
        </section>

        <section>
          <h3 className="card-title" style={{ marginBottom: 6 }}>Attachments</h3>
          <Attachments ids={task.attachmentIds} onChange={(ids) => set({ attachmentIds: ids })} />
        </section>
        <p className="faint small">Created {date(new Date(task.createdAt).toISOString().slice(0, 10))}{task.completedAt ? ` · Completed ${date(new Date(task.completedAt).toISOString().slice(0, 10))}` : ''}</p>
      </div>
    </Drawer>
  );
}

function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="prop-row"><span>{label}</span><div style={{ minWidth: 0 }}>{children}</div></div>;
}

export function PropEditor({ prop, value, onChange }: { prop: CustomProperty; value: CustomPropertyValue; onChange: (v: CustomPropertyValue) => void }) {
  switch (prop.type) {
    case 'checkbox': return <input type="checkbox" className="check" checked={!!value} onChange={(e) => onChange(e.target.checked)} aria-label={prop.name} />;
    case 'money': {
      const cents = typeof value === 'number' ? value : null;
      return (
        <div className="row" style={{ gap: 4 }}>
          <span className="faint small" aria-hidden>₱</span>
          <CommitInput value={cents == null ? '' : centsToInput(cents)} inputMode="decimal" aria-label={prop.name} placeholder="0.00"
            className="cell-input num" style={{ textAlign: 'right' }}
            onCommit={(v) => { if (!v.trim()) return onChange(null); const c = parseMoney(v); if (c == null) toast('Enter a valid amount', { tone: 'error' }); else onChange(c); }} />
        </div>
      );
    }
    case 'number': return <CommitInput value={value == null ? '' : String(value)} inputMode="decimal" aria-label={prop.name} onCommit={(v) => onChange(v.trim() === '' ? null : isNaN(Number(v)) ? null : Number(v))} />;
    case 'date': return <input type="date" className="cell-input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={prop.name} />;
    case 'select': return (
      <select className="cell-input" value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={prop.name}>
        <option value="">—</option>{prop.options.map((o) => <option key={o}>{o}</option>)}
      </select>);
    case 'multiselect': {
      const cur = Array.isArray(value) ? value : [];
      return (
        <Menu trigger={(o, r) => <button ref={r} className="cell-input" style={{ textAlign: 'left', overflow: 'hidden' }} onClick={o} aria-label={prop.name}>{cur.length ? cur.map((c) => <span key={c} className="chip" style={{ marginRight: 3 }}>{c}</span>) : <span className="faint">—</span>}</button>}
          items={() => prop.options.map((opt) => ({ label: opt, checked: cur.includes(opt), onClick: () => onChange(cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt]) }))} />
      );
    }
    case 'url': {
      const v = (value as string) ?? '';
      const safe = /^https?:\/\//i.test(v);
      return <div className="row"><CommitInput value={v} aria-label={prop.name} placeholder="https://" onCommit={(x) => onChange(x.trim() || null)} />{safe && <a className="btn ghost sm" href={v} target="_blank" rel="noopener noreferrer">Open</a>}</div>;
    }
    default: return <CommitInput value={(value as string) ?? ''} aria-label={prop.name} onCommit={(v) => onChange(v || null)} />;
  }
}

function RichText({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current && document.activeElement !== ref.current) ref.current.innerHTML = sanitize(value); }, [value]);
  const exec = (cmd: string) => { ref.current?.focus(); document.execCommand(cmd); };
  const checklist = () => {
    ref.current?.focus();
    document.execCommand('insertUnorderedList');
    const sel = window.getSelection();
    let n: Node | null = sel?.anchorNode ?? null;
    while (n && n !== ref.current && (n as HTMLElement).tagName !== 'UL') n = n.parentNode;
    if (n && n !== ref.current) (n as HTMLElement).classList.toggle('checklist');
  };
  const commit = () => { const html = sanitize(ref.current?.innerHTML ?? ''); if (html !== value) onChange(html === '<br>' ? '' : html); };
  return (
    <div>
      <div className="row" style={{ gap: 2, marginBottom: 4 }} role="toolbar" aria-label="Formatting">
        <button type="button" className="btn ghost icon sm" aria-label="Bold" onMouseDown={(e) => { e.preventDefault(); exec('bold'); }}><Bold size={14} /></button>
        <button type="button" className="btn ghost icon sm" aria-label="Italic" onMouseDown={(e) => { e.preventDefault(); exec('italic'); }}><Italic size={14} /></button>
        <button type="button" className="btn ghost icon sm" aria-label="Underline" onMouseDown={(e) => { e.preventDefault(); exec('underline'); }}><Underline size={14} /></button>
        <button type="button" className="btn ghost icon sm" aria-label="Bulleted list" onMouseDown={(e) => { e.preventDefault(); exec('insertUnorderedList'); }}><List size={14} /></button>
        <button type="button" className="btn ghost icon sm" aria-label="Numbered list" onMouseDown={(e) => { e.preventDefault(); exec('insertOrderedList'); }}><ListOrdered size={14} /></button>
        <button type="button" className="btn ghost icon sm" aria-label="Checklist" onMouseDown={(e) => { e.preventDefault(); checklist(); }}><ListChecks size={14} /></button>
      </div>
      <div ref={ref} className="rte" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Notes" data-placeholder="Add notes…"
        onBlur={commit}
        onClick={(e) => {
          const li = (e.target as HTMLElement).closest('ul.checklist > li') as HTMLElement | null;
          if (li && e.clientX - li.getBoundingClientRect().left < 22) { li.classList.toggle('checked'); commit(); }
        }} />
    </div>
  );
}

function Attachments({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const atts = useLiveQuery(() => db.attachments.bulkGet(ids), [ids.join()]) ?? [];
  return (
    <div>
      {ids.map((id, i) => {
        const a = atts[i];
        return (
          <div key={id} className="row" style={{ minHeight: 34 }}>
            <Paperclip size={14} className="faint" />
            {a ? <button className="link-btn" onClick={() => openAttachment(id)}>{a.name}</button> : <span className="faint small">On another device</span>}
            <span className="spacer" />
            {a && <span className="faint small">{Math.ceil(a.size / 1024)} KB</span>}
            <button className="btn ghost icon sm" aria-label="Remove attachment" onClick={() => onChange(ids.filter((x) => x !== id))}><X size={14} /></button>
          </div>
        );
      })}
      <label className="btn ghost sm" style={{ cursor: 'pointer' }}><Plus size={14} /> Attach file
        <input type="file" className="sr-only" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          try { const a = await saveAttachment(f); onChange([...ids, a.id]); } catch (x) { toast((x as Error).message, { tone: 'error' }); }
          e.target.value = '';
        }} />
      </label>
    </div>
  );
}
