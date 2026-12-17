import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx, SWATCHES } from '../lib/util';
import { haptic, motionLevel, MOTION, useTweened } from '../lib/motion';
import { ICONS, Icon } from './Icon';
import { useUI, dismissToast } from '../state/ui';

export function Modal({ title, onClose, children, footer, wide, labelledBy }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; labelledBy?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // respect React autoFocus (already focused inside); otherwise focus the first field
    if (!ref.current?.contains(document.activeElement)) {
      const first = ref.current?.querySelector<HTMLElement>('input:not([type=hidden]):not(.sr-only), select, textarea') ?? ref.current?.querySelector<HTMLElement>('button:not(.modal-close)');
      first?.focus();
    }
    return () => prev?.focus?.();
  }, []);
  const [closing, setClosing] = useState(false);
  const dismiss = () => {
    if (closing) return;
    if (motionLevel() === 'off') return onClose();
    setClosing(true);
    setTimeout(onClose, MOTION.dialogExit);
  };
  useEscape(dismiss);
  const id = labelledBy ?? 'm-' + Math.random().toString(36).slice(2, 7);
  return createPortal(
    <div className={cx('overlay', closing && 'closing')} onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
      <div className={cx('modal', wide && 'wide')} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="sheet-grip" />
        <div className="modal-head">
          <h2 id={id}>{title}</h2>
          <button className="btn ghost icon sm modal-close" onClick={dismiss} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  useEscape(onClose);
  return createPortal(
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={label}>{children}</aside>
    </>,
    document.body,
  );
}

const escStack: (() => void)[] = [];
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && escStack.length) { e.preventDefault(); escStack[escStack.length - 1](); }
  });
}
/** Close the top-most dialog/menu/drawer (Android back button). Returns false if nothing was open. */
export function closeTopLayer(): boolean {
  if (!escStack.length) return false;
  escStack[escStack.length - 1]();
  return true;
}
export function useEscape(fn: () => void) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    const h = () => ref.current();
    escStack.push(h);
    return () => { const i = escStack.lastIndexOf(h); if (i >= 0) escStack.splice(i, 1); };
  }, []);
}

export interface MenuItem { label: ReactNode; icon?: ReactNode; onClick?: () => void; danger?: boolean; sep?: boolean; heading?: boolean; checked?: boolean }
export function Menu({ trigger, items, align = 'left' }: { trigger: (open: () => void, ref: React.RefObject<HTMLButtonElement>) => ReactNode; items: MenuItem[] | (() => MenuItem[]); align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const m = menu.current?.getBoundingClientRect();
    const w = m?.width ?? 220, h = m?.height ?? 200;
    let left = align === 'right' ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    setPos({ top, left });
  }, [open, align]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    setTimeout(() => menu.current?.querySelector<HTMLElement>('.menu-item')?.focus(), 0);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const list = open ? (typeof items === 'function' ? items() : items) : [];
  return (
    <>
      {trigger(() => setOpen((o) => !o), btn)}
      {open && createPortal(
        <MenuEsc onClose={() => setOpen(false)}>
          <div className="menu" role="menu" ref={menu} style={pos} onKeyDown={(e) => {
            const els = [...(menu.current?.querySelectorAll<HTMLElement>('.menu-item') ?? [])];
            const i = els.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
            if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
          }}>
            {list.map((it, i) => it.sep ? <div key={i} className="menu-sep" /> : it.heading ? <div key={i} className="menu-label">{it.label}</div> : (
              <button key={i} role="menuitem" className={cx('menu-item', it.danger && 'danger')} onClick={() => { setOpen(false); it.onClick?.(); }}>
                {it.icon}{<span style={{ flex: 1 }}>{it.label}</span>}{it.checked !== undefined && <span aria-hidden>{it.checked ? '✓' : ''}</span>}
              </button>
            ))}
          </div>
        </MenuEsc>, document.body)}
    </>
  );
}
function MenuEsc({ onClose, children }: { onClose: () => void; children: ReactNode }) { useEscape(onClose); return <>{children}</>; }

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="hint">{hint}</small>}</label>;
}

export function Seg<T extends string>({ value, options, onChange, label, quiet }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; quiet?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = box.current?.querySelector<HTMLElement>('button.on');
      setPill(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (box.current) ro?.observe(box.current);
    return () => ro?.disconnect();
  }, [value, options.length]);
  return (
    <div ref={box} className={cx('seg', quiet && 'quiet', pill && 'has-pill')} role="tablist" aria-label={label}>
      {pill && <span className="seg-pill" aria-hidden style={{ width: pill.w, transform: `translateX(${pill.x}px)` }} />}
      {options.map((o) => <button key={o.value} role="tab" aria-selected={value === o.value} className={cx(value === o.value && 'on')} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => { haptic('tap'); onChange(!checked); }} />;
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return <div className="empty"><div className="ico">{icon}</div><h3>{title}</h3>{body && <p>{body}</p>}{action}</div>;
}

export function Progress({ value, color }: { value: number; color?: string }) {
  return <div className="progress" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${Math.min(100, value)}%`, background: color }} /></div>;
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="row wrap" role="radiogroup" aria-label="Color">
      {SWATCHES.map((c) => <button type="button" key={c} role="radio" aria-checked={value === c} aria-label={c} className={cx('swatch', value === c && 'on')} style={{ background: c }} onClick={() => onChange(c)} />)}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label="Custom color" style={{ width: 28, height: 28, border: 0, background: 'none', padding: 0 }} />
    </div>
  );
}

export function IconPicker({ value, onChange, color }: { value: string; onChange: (i: string) => void; color?: string }) {
  return (
    <div className="row wrap" style={{ gap: 4 }} role="radiogroup" aria-label="Icon">
      {Object.keys(ICONS).map((k) => (
        <button type="button" key={k} role="radio" aria-checked={value === k} aria-label={k} className={cx('btn icon sm', value !== k && 'ghost')}
          style={value === k ? { color: color ?? 'var(--accent)', borderColor: color ?? 'var(--accent)' } : undefined} onClick={() => onChange(k)}>
          <Icon name={k} />
        </button>
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useUI((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.tone === 'error' && 'error', t.leaving && 'leaving')}>
          <span>{t.msg}</span>
          {t.undo && <button onClick={async () => { dismissToast(t.id); await t.undo!(); }}>Undo</button>}
        </div>
      ))}
    </div>
  );
}

export function ConfirmHost() {
  const req = useUI((s) => s.confirmReq);
  if (!req) return null;
  const done = (v: boolean) => { useUI.setState({ confirmReq: null }); req.resolve(v); };
  return (
    <Modal title={req.title} onClose={() => done(false)} footer={<>
      <button className="btn ghost" onClick={() => done(false)}>Cancel</button>
      <button className={cx('btn', req.danger ? 'primary' : 'primary')} onClick={() => done(true)} autoFocus>{req.confirm ?? 'Confirm'}</button>
    </>}>
      {req.body && <p className="muted" style={{ margin: 0, whiteSpace: 'pre-line' }}>{req.body}</p>}
    </Modal>
  );
}

/** Text input that commits on blur/Enter (for inline table editing without a write per keystroke). */
export function CommitInput({ value, onCommit, className = 'cell-input', ...rest }: { value: string; onCommit: (v: string) => void; className?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input {...rest} className={className} value={v} onChange={(e) => setV(e.target.value)}
    onBlur={() => v !== value && onCommit(v)}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); e.stopPropagation(); } rest.onKeyDown?.(e); }} />;
}

/** A money (or any numeric) value that glides to its new figure when the real data changes. */
export function Tween({ value, format }: { value: number; format: (v: number) => string }) {
  const v = useTweened(value);
  return <>{format(v)}</>;
}
