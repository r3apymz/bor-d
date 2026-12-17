// UI wrapper for paid-work properties: saves immediately, then gives feedback (toast + haptic + undo).
import { db } from '../db/db';
import { getPrefs, setTaskProp, type PayoutResult } from '../db/actions';
import type { CustomPropertyValue, ID, Task, Workspace } from '../db/types';
import { formatMoney } from '../lib/money';
import { haptic } from '../lib/motion';
import { toast } from '../state/ui';

export async function changeTaskProp(task: Task, ws: Workspace | undefined, propId: ID, value: CustomPropertyValue): Promise<PayoutResult> {
  const r = await setTaskProp(task, ws, propId, value);
  const po = ws?.payout;
  if (!po || propId !== po.paidPropId) return r;
  const p = await getPrefs();
  const wallet = (await db.paymentMethods.get(po.walletId))?.name ?? 'your wallet';
  if (r.status === 'paid') {
    haptic('success');
    toast(`${formatMoney(r.amount!, p.currency, p.locale, { compact: true })} sent to ${wallet}`, {
      undo: async () => { const cur = await db.tasks.get(task.id); if (cur) await setTaskProp(cur, ws, propId, false); },
    });
  } else if (r.status === 'no-amount') {
    toast(`Marked paid — add a price to send it to ${wallet}`);
  } else if (r.status === 'unpaid' && value === false) {
    haptic('tap');
    toast(`Removed from ${wallet}`);
  }
  return r;
}
