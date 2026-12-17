// Platform bridge: Windows (Tauri v2), Android (Capacitor) or a dev browser.
import type { Task } from '../db/types';

type W = Window & { __TAURI_INTERNALS__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
export const isTauri = () => typeof window !== 'undefined' && !!(window as W).__TAURI_INTERNALS__;
export const isCapacitor = () => typeof window !== 'undefined' && !!(window as W).Capacitor?.isNativePlatform?.();
export const platformName = () => (isTauri() ? 'Windows app' : isCapacitor() ? 'Android app' : 'browser (development)');

/** Ask for notification permission using the platform's own API. Returns true when granted. */
export async function requestNotifyPermission(): Promise<boolean> {
  try {
    if (isTauri()) {
      const n = await import('@tauri-apps/plugin-notification');
      if (await n.isPermissionGranted()) return true;
      return (await n.requestPermission()) === 'granted';
    }
    if (isCapacitor()) {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const cur = await LocalNotifications.checkPermissions();
      if (cur.display === 'granted') return true;
      return (await LocalNotifications.requestPermissions()).display === 'granted';
    }
    if ('Notification' in window) {
      if (Notification.permission === 'granted') return true;
      return (await Notification.requestPermission()) === 'granted';
    }
  } catch { /* fall through */ }
  return false;
}

/** Show a notification now. Returns false if it couldn't be shown (caller falls back to an in-app toast). */
export async function notifyNow(title: string, body: string): Promise<boolean> {
  try {
    if (isTauri()) {
      const n = await import('@tauri-apps/plugin-notification');
      if (!(await n.isPermissionGranted())) return false;
      n.sendNotification({ title, body });
      return true;
    }
    if (isCapacitor()) {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      if ((await LocalNotifications.checkPermissions()).display !== 'granted') return false;
      await LocalNotifications.schedule({ notifications: [{ id: Math.floor(Math.random() * 2 ** 30), title, body }] });
      return true;
    }
    if ('Notification' in window && Notification.permission === 'granted') { new Notification(title, { body, icon: './icon-192.png' }); return true; }
  } catch { /* ignore */ }
  return false;
}

/** Stable 31-bit id for a task reminder so re-scheduling replaces instead of duplicating. */
function reminderId(taskId: string) {
  let h = 7;
  for (let i = 0; i < taskId.length; i++) h = (h * 31 + taskId.charCodeAt(i)) | 0;
  return Math.abs(h) % 2 ** 30 + 1;
}

/**
 * Android only: schedule OS-level reminders so deadlines notify even while Bor/d is closed.
 * Called whenever reminders are re-evaluated; replaces the previously scheduled set.
 */
export async function scheduleAndroidReminders(tasks: Task[], enabled: boolean, tzOffsetNow = new Date()) {
  if (!isCapacitor()) return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const pending = await LocalNotifications.getPending();
    const ours = pending.notifications.filter((n) => (n.extra as { bord?: boolean } | undefined)?.bord);
    if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
    if (!enabled || (await LocalNotifications.checkPermissions()).display !== 'granted') return;
    const now = tzOffsetNow.getTime();
    const items = tasks
      .filter((t) => !t.done && !t.archived && !t.deletedAt && t.date)
      .map((t) => {
        const [y, m, d] = t.date!.split('-').map(Number);
        const [hh, mm] = (t.time ?? '09:00').split(':').map(Number);
        const due = new Date(y, m - 1, d, hh, mm).getTime();
        const at = t.time && t.reminderMinutes != null ? due - t.reminderMinutes * 60000 : new Date(y, m - 1, d, 8, 0).getTime();
        return { t, at };
      })
      .filter((x) => x.at > now && x.at < now + 30 * 86400000)
      .sort((a, b) => a.at - b.at)
      .slice(0, 60); // Android limits pending alarms; keep the nearest
    if (!items.length) return;
    await LocalNotifications.schedule({
      notifications: items.map(({ t, at }) => ({
        id: reminderId(t.id), title: t.time ? 'Due soon' : 'Due today', body: t.name, schedule: { at: new Date(at), allowWhileIdle: true }, extra: { bord: true },
      })),
    });
  } catch { /* plugin unavailable */ }
}

/** Native lifecycle hooks: sync on resume / reconnect, Android back button. */
export async function initNative() {
  const { scheduleSync } = await import('../sync/sync');
  if (isCapacitor()) {
    const { App } = await import('@capacitor/app');
    const { Network } = await import('@capacitor/network');
    const { closeTopLayer } = await import('../components/ui');
    await App.addListener('resume', () => scheduleSync(300));
    await Network.addListener('networkStatusChange', (s) => { if (s.connected) scheduleSync(500); });
    await App.addListener('backButton', ({ canGoBack }) => {
      if (closeTopLayer()) return;
      if (canGoBack && location.hash && location.hash !== '#/') history.back();
      else void App.minimizeApp();
    });
  }
  if (isTauri()) {
    window.addEventListener('focus', () => scheduleSync(300));
  }
}
