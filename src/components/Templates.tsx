import { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, MoreHorizontal, Pencil, Plus, Star, Trash2, Archive, ArchiveRestore } from 'lucide-react';
import { ColorPicker, Field, IconPicker, Menu, Modal, Switch, Empty } from './ui';
import { Icon, IconBadge } from './Icon';
import { AmountPrompt } from './forms';
import { useExpenseCategories, useFmt, usePaymentMethods, useTemplates } from '../db/hooks';
import { recordTemplate } from '../db/actions';
import { base, bulkPut, put, remove } from '../db/repo';
import { addStarterTemplates } from '../db/defaults';
import type { ExpenseTemplate } from '../db/types';
import { centsToInput, parseMoney } from '../lib/money';
import { uid, moveItem, cx } from '../lib/util';
import { haptic, MOTION } from '../lib/motion';
import { confirmDialog, toast } from '../state/ui';

/** One click/tap = one transaction. Each click gets its own id so retries can't double-record. */
export function useRecordTemplate() {
  const { money } = useFmt();
  const [variable, setVariable] = useState<ExpenseTemplate | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const record = async (t: ExpenseTemplate, amount?: number) => {
    const e = await recordTemplate(t, uid(), amount); // saved immediately; feedback follows
    haptic('success');
    setFlash(null); setTimeout(() => setFlash(t.id), 0);
    setTimeout(() => setFlash((f) => (f === t.id ? null : f)), MOTION.flash);
    toast(`${t.name} — ${money(e.amount, { compact: true })} added`, { undo: async () => { await remove('expenses', e.id); toast('Removed'); } });
  };
  const click = (t: ExpenseTemplate) => (t.variable ? setVariable(t) : void record(t));
  const prompt = variable && (
    <AmountPrompt title={variable.name} initial={variable.amount || undefined} onClose={() => setVariable(null)}
      onSubmit={(c) => { const t = variable; setVariable(null); void record(t, c); }} />
  );
  return { click, prompt, flash };
}

export function TemplateStrip({ favoritesOnly, onManage, gridOnMobile, limit, grid }: { favoritesOnly?: boolean; onManage?: () => void; gridOnMobile?: boolean; limit?: number; grid?: boolean }) {
  const all = useTemplates().filter((t) => !t.archived);
  const { money } = useFmt();
  const { click, prompt, flash } = useRecordTemplate();
  let list = [...all].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.order - b.order);
  if (favoritesOnly) list = list.filter((t) => t.favorite);
  if (limit) list = list.slice(0, limit);
  if (!all.length && onManage) {
    return (
      <div className="card"><Empty icon={<Plus size={18} />} title="Add an expense template"
        body="Templates record everyday expenses like a trike ride or lunch in one tap."
        action={<div className="row" style={{ justifyContent: 'center' }}><button className="btn" onClick={() => addStarterTemplates()}>Add starter set</button><button className="btn primary" onClick={onManage}>Create template</button></div>} /></div>
    );
  }
  return (
    <>
      {grid ? (
        <div className="tpl-grid">
          {list.map((t) => (
            <button key={t.id} className={cx('tpl', flash === t.id && 'flash')} onClick={() => click(t)} title={t.variable ? `${t.name} — enter amount` : `Record ${t.name}`} aria-label={`Record ${t.name}`}>
              <span className="tpl-icon" style={{ ['--tpl-color' as string]: t.color }}><Icon name={t.icon} size={24} /></span>
              <span className="tpl-text"><span className="tpl-name">{t.name}</span><span className="tpl-amt">{t.variable ? 'Any amount' : money(t.amount, { compact: true })}</span></span>
            </button>
          ))}
          {onManage && <button className="tpl add" onClick={onManage}><Plus size={20} /><span className="small">{list.length ? 'Manage' : 'Add'}</span></button>}
        </div>
      ) : (
      <div className={cx('tpl-strip', gridOnMobile && 'grid-mobile')}>
        {list.map((t) => (
          <button key={t.id} className={cx('tpl', flash === t.id && 'flash')} onClick={() => click(t)} title={t.variable ? `${t.name} — enter amount` : `Record ${t.name}`}>
            <IconBadge icon={t.icon} color={t.color} />
            <div className="tpl-text"><span className="tpl-name">{t.name}</span><span className="tpl-amt">{t.variable ? 'Variable' : money(t.amount, { compact: true })}</span></div>
          </button>
        ))}
        {onManage && <button className="tpl add" onClick={onManage}><Plus size={15} /> {list.length ? 'Manage' : 'Add'}</button>}
      </div>
      )}
      {prompt}
    </>
  );
}

export function TemplateEditor({ initial, onClose }: { initial?: ExpenseTemplate; onClose: () => void }) {
  const cats = useExpenseCategories();
  const methods = usePaymentMethods();
  const templates = useTemplates();
  const { prefs } = useFmt();
  const [t, setT] = useState<ExpenseTemplate>(initial ?? {
    ...base(), name: '', amount: 0, categoryId: null, icon: 'wallet', color: '#E53935', paymentMethodId: null, notes: '',
    favorite: true, variable: false, order: templates.length, archived: false,
  });
  const [amount, setAmount] = useState(initial ? centsToInput(initial.amount) : '');
  const [err, setErr] = useState('');
  const set = (c: Partial<ExpenseTemplate>) => setT((x) => ({ ...x, ...c }));
  async function save() {
    const cents = amount ? parseMoney(amount) : 0;
    if (!t.name.trim()) return setErr('Name is required');
    if (cents == null || (!t.variable && cents <= 0)) return setErr('Enter a default amount, or mark the template as variable');
    // Editing a template never touches existing expenses — they store their own copy of the values.
    await put('templates', { ...t, name: t.name.trim(), amount: cents });
    toast(initial ? 'Template saved' : 'Template created');
    onClose();
  }
  return (
    <Modal title={initial ? 'Edit template' : 'New template'} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
      <div className="stack">
        <div className="grid2">
          <Field label="Name"><input className="input" value={t.name} onChange={(e) => set({ name: e.target.value })} placeholder="Trike" maxLength={60} /></Field>
          <Field label={`Default amount (${prefs.currency})`}><input className="input money num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={t.variable ? 'Optional' : '0.00'} /></Field>
        </div>
        <div className="grid2">
          <Field label="Category">
            <select className="select" value={t.categoryId ?? ''} onChange={(e) => { const c = cats.find((x) => x.id === e.target.value); set({ categoryId: e.target.value || null, ...(c && !initial ? { color: c.color, icon: c.icon } : {}) }); }}>
              <option value="">Uncategorized</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Payment method">
            <select className="select" value={t.paymentMethodId ?? ''} onChange={(e) => set({ paymentMethodId: e.target.value || null })}>
              <option value="">—</option>
              {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="row"><Switch checked={t.variable} onChange={(v) => set({ variable: v })} label="Variable amount" /><span>Variable amount <span className="faint small">— ask for the amount each time</span></span></div>
        <div className="row"><Switch checked={t.favorite} onChange={(v) => set({ favorite: v })} label="Pinned" /><span>Pin to Home and top of Expenses</span></div>
        <Field label="Color"><ColorPicker value={t.color} onChange={(color) => set({ color })} /></Field>
        <Field label="Icon"><IconPicker value={t.icon} color={t.color} onChange={(icon) => set({ icon })} /></Field>
        <Field label="Notes"><input className="input" value={t.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={500} /></Field>
        {err && <div className="neg small" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

export function TemplateManager({ onClose }: { onClose: () => void }) {
  const list = useTemplates();
  const { money } = useFmt();
  const [edit, setEdit] = useState<ExpenseTemplate | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = list.filter((t) => !t.archived);
  const shown = showArchived ? list.filter((t) => t.archived) : active;
  const move = (i: number, d: number) => bulkPut('templates', moveItem(active, i, i + d).map((t, order) => ({ ...t, order })));
  return (
    <Modal wide title="Expense templates" onClose={onClose} footer={<>
      <button className="btn ghost" onClick={() => setShowArchived((s) => !s)}>{showArchived ? 'Show active' : 'Show archived'}</button>
      <span className="spacer" />
      {!list.length && <button className="btn" onClick={() => addStarterTemplates()}>Add starter set</button>}
      <button className="btn primary" onClick={() => setEdit('new')}><Plus size={15} /> New template</button>
    </>}>
      {!shown.length ? <p className="faint">{showArchived ? 'No archived templates.' : 'No templates yet.'}</p> : shown.map((t, i) => (
        <div key={t.id} className="list-row">
          <IconBadge icon={t.icon} color={t.color} />
          <div className="main-col"><div className="title">{t.name} {t.favorite && <Star size={12} style={{ color: 'var(--warning)' }} aria-label="Pinned" />}</div>
            <div className="meta">{t.variable ? 'Variable amount' : money(t.amount)}</div></div>
          {!showArchived && <>
            <button className="btn ghost icon sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
            <button className="btn ghost icon sm" aria-label="Move down" disabled={i === shown.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
          </>}
          <Menu align="right" trigger={(o, r) => <button ref={r} className="btn ghost icon sm" aria-label="Template actions" onClick={o}><MoreHorizontal size={16} /></button>} items={[
            { label: 'Edit', icon: <Pencil size={14} />, onClick: () => setEdit(t) },
            { label: t.favorite ? 'Unpin' : 'Pin', icon: <Star size={14} />, onClick: () => put('templates', { ...t, favorite: !t.favorite }) },
            { label: 'Duplicate', icon: <Copy size={14} />, onClick: () => put('templates', { ...t, ...base(), name: t.name + ' copy', order: list.length }) },
            { label: t.archived ? 'Unarchive' : 'Archive', icon: t.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />, onClick: () => put('templates', { ...t, archived: !t.archived }) },
            { sep: true, label: '' },
            { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onClick: async () => {
              if (await confirmDialog({ title: `Delete "${t.name}"?`, body: 'Expenses already recorded from this template are kept.', confirm: 'Delete', danger: true })) remove('templates', t.id);
            } },
          ]} />
        </div>
      ))}
      {edit && <TemplateEditor initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </Modal>
  );
}
