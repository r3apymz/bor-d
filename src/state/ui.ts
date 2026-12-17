import { create } from 'zustand';
import type { ID } from '../db/types';

export interface Toast { id: number; msg: string; tone?: 'ok' | 'error'; undo?: () => void | Promise<void>; leaving?: boolean }
export type QuickKind = 'expense' | 'income' | 'task' | 'savings';

interface ConfirmReq { title: string; body?: string; confirm?: string; danger?: boolean; resolve: (v: boolean) => void }

interface UI {
  toasts: Toast[];
  quickAdd: QuickKind | null;
  quickAddPreset: Record<string, unknown> | null;
  palette: boolean;
  confirmReq: ConfirmReq | null;
  taskDetail: ID | null;
}
export const useUI = create<UI>(() => ({ toasts: [], quickAdd: null, quickAddPreset: null, palette: false, confirmReq: null, taskDetail: null }));

let tid = 1;
export function toast(msg: string, opts: { undo?: Toast['undo']; tone?: Toast['tone'] } = {}) {
  const id = tid++;
  useUI.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, msg, ...opts }] }));
  setTimeout(() => dismissToast(id), opts.undo ? 6000 : 3000);
}
/** Plays a short exit animation (unless motion is off) and then removes the toast. */
export const dismissToast = (id: number) => {
  const remove = () => useUI.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  if (typeof document === 'undefined' || document.documentElement.dataset.motion === 'off') return remove();
  useUI.setState((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
  setTimeout(remove, 180);
};

/** Tasks just completed stay visible for a moment in filtered views so their exit is visible. */
export const useLinger = create<{ ids: Record<string, number> }>(() => ({ ids: {} }));
export function lingerTask(id: string, ms = 650) {
  useLinger.setState((s) => ({ ids: { ...s.ids, [id]: Date.now() } }));
  setTimeout(() => useLinger.setState((s) => { const ids = { ...s.ids }; delete ids[id]; return { ids }; }), ms);
}

export const openQuickAdd = (k: QuickKind, preset: Record<string, unknown> | null = null) => useUI.setState({ quickAdd: k, quickAddPreset: preset });
export const closeQuickAdd = () => useUI.setState({ quickAdd: null, quickAddPreset: null });

export function confirmDialog(o: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useUI.setState({ confirmReq: { ...o, resolve } }));
}
export const openTask = (id: ID | null) => useUI.setState({ taskDetail: id });
