// In-app reminders. These run only while Bor/d is open (no push server), which the UI states plainly.
import { useEffect } from 'react';
import { db } from '../db/db';
import { getPrefs } from '../db/actions';
import { diffDays, nowTimeIn, todayIn } from './dates';
import { totalExpenses, onDay, inMonth } from './calc';
import { toast } from '../state/ui';
import { isCapacitor, notifyNow, scheduleAndroidReminders } from './platform';

const SEEN = 'bord.notified';
function seen(): Set<string> { try { return new Set(JSON.parse(localStorage.getItem(SEEN) ?? '[]')); } catch { return new Set(); } }
function mark(s: Set<string>) { try { localStorage.setItem(SEEN, JSON.stringify([...s].slice(-500))); } catch { /* ignore */ } }

function notify(title: string, body: string) {
  void notifyNow(title, body).then((shown) => { if (!shown) toast(`${title}: ${body}`); });
}

export async function checkReminders() {
  const p = await getPrefs();
  const n = p.notifications;
  // Android: OS-scheduled reminders also fire while the app is closed
  if (isCapacitor()) await scheduleAndroidReminders(await db.tasks.toArray(), n.deadlines || n.recurring);
  if (!n.deadlines && !n.overdue && !n.budget && !n.savings && !n.recurring) return;
  const today = todayIn(p.timezone);
  const now = nowTimeIn(p.timezone);
  const s = seen();
  const tasks = (await db.tasks.toArray()).filter((t) => !t.deletedAt && !t.archived && !t.done && t.date);
  for (const t of tasks) {
    const d = diffDays(today, t.date!);
    if (n.overdue && d < 0 && !s.has('o' + t.id + today)) { notify('Overdue', t.name); s.add('o' + t.id + today); }
    const isRecurring = t.recurrence !== 'none';
    if ((isRecurring ? n.recurring : n.deadlines)) {
      if (t.reminderMinutes != null && t.time && d === 0) {
        const [h, m] = t.time.split(':').map(Number); const [nh, nm] = now.split(':').map(Number);
        const left = h * 60 + m - (nh * 60 + nm);
        if (left <= t.reminderMinutes && left >= 0 && !s.has('r' + t.id + t.date)) { notify('Due soon', `${t.name} at ${t.time}`); s.add('r' + t.id + t.date); }
      } else if ((d === 0 || d === 1) && !s.has('d' + t.id + t.date + d)) {
        notify(d === 0 ? 'Due today' : 'Due tomorrow', t.name); s.add('d' + t.id + t.date + d);
      }
    }
  }
  if (n.budget) {
    const ex = await db.expenses.toArray();
    for (const b of (await db.budgets.toArray()).filter((b) => !b.deletedAt)) {
      const f = b.scope === 'daily' ? onDay(today) : inMonth(today.slice(0, 7));
      const spent = totalExpenses(ex, p.currency, (e) => f(e) && (!b.categoryId || e.categoryId === b.categoryId));
      const key = 'b' + b.id + (b.scope === 'daily' ? today : today.slice(0, 7));
      if (spent >= b.amount * 0.9 && !s.has(key)) { notify('Budget', spent >= b.amount ? 'You have reached a spending limit.' : 'You have used 90% of a spending limit.'); s.add(key); }
    }
  }
  if (n.savings && Number(today.slice(8)) === n.savingsDay && !s.has('s' + today)) {
    notify('Savings', 'Reminder to add to your savings goals.'); s.add('s' + today);
  }
  mark(s);
}

export function useReminders() {
  useEffect(() => {
    const run = () => void checkReminders();
    const first = setTimeout(run, 4000);
    const i = setInterval(run, 60000);
    return () => { clearTimeout(first); clearInterval(i); };
  }, []);
}
