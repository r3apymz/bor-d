// Shared motion + feedback utilities. Everything here is optional sugar:
// with motion "off" values update instantly and nothing waits on an animation.
import { useEffect, useRef, useState } from 'react';
import { isCapacitor } from './platform';

export type MotionLevel = 'full' | 'reduced' | 'off';

/** Effective motion level, set on <html data-motion> by the app shell (user setting + OS preference). */
export function motionLevel(): MotionLevel {
  if (typeof document === 'undefined') return 'off';
  const m = document.documentElement.dataset.motion;
  return m === 'off' ? 'off' : m === 'reduced' ? 'reduced' : 'full';
}
export const motionFull = () => motionLevel() === 'full';

/** Durations (ms) mirrored from the CSS motion tokens, for JS-driven effects. */
export const MOTION = { press: 120, menu: 170, page: 190, dialogExit: 160, toastExit: 180, number: 350, linger: 650, flash: 550 };

// ---------------- numbers ----------------
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Smoothly tween a number toward `value` when it changes (never on first render, so
 * visiting a tab doesn't replay anything). Always lands exactly on the real value.
 */
export function useTweened(value: number, duration = MOTION.number): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const raf = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    const start = from.current;
    if (start === value || !motionFull() || !Number.isFinite(start)) { from.current = value; setShown(value); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const v = t >= 1 ? value : Math.round(start + (value - start) * easeOut(t));
      from.current = v;
      setShown(v);
      if (t < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    // Safety net: if frames are paused (app in background), still land on the real value.
    const done = setTimeout(() => { cancelAnimationFrame(raf.current); from.current = value; setShown(value); }, duration + 80);
    return () => { cancelAnimationFrame(raf.current); clearTimeout(done); };
  }, [value, duration]);
  return shown;
}

// ---------------- haptics ----------------
let hapticsOn = true;
export function setHapticsEnabled(on: boolean) { hapticsOn = on; }

/**
 * Light vibration for meaningful actions on Android (WebView's built-in Vibration API,
 * no extra native plugin). Windows / browsers without vibration simply do nothing.
 */
export function haptic(kind: 'tap' | 'success' = 'tap') {
  if (!hapticsOn || !isCapacitor() || motionLevel() === 'off') return;
  try { navigator.vibrate?.(kind === 'success' ? [12, 40, 18] : 10); } catch { /* unsupported */ }
}

/** Respect View Transitions only when supported and motion is full (used for reordering). */
export function withViewTransition(update: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (motionFull() && typeof d.startViewTransition === 'function') d.startViewTransition(update);
  else update();
}
