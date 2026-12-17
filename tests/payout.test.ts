import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/db';
import { createWorkspace, ensureDefaults } from '../src/db/defaults';
import { all, bulkPut, put, remove } from '../src/db/repo';
import { getPrefs, newTask, payIncomeId, setTaskProp, setWalletBalance } from '../src/db/actions';
import { wipeAll } from '../src/db/backup';
import { incomeTotal, pendingPay, walletBalance, type WalletCtx } from '../src/lib/calc';
import type { CustomProperty, Expense, PaymentMethod, SavingsTransaction, Task, WalletTx, Workspace } from '../src/db/types';

let ws: Workspace, gotyme: PaymentMethod, price: CustomProperty, paid: CustomProperty;
const ctx = async (): Promise<WalletCtx> => {
  const p = await getPrefs();
  return {
    wallets: await all<PaymentMethod>('paymentMethods'), expenses: await all<Expense>('expenses'),
    walletTx: await all<WalletTx>('walletTx'), savingsTx: await all<SavingsTransaction>('savingsTx'),
    defaultWalletId: p.defaultWalletId, currency: p.currency,
  };
};
const gotymeBal = async () => walletBalance(gotyme.id, await ctx());
const task = async (id: string) => (await db.tasks.get(id))!;
async function video(name: string, cents: number | null, isPaid = false) {
  const t = newTask(ws.id, { name, props: { ...(cents != null ? { [price.id]: cents } : {}), [paid.id]: isPaid } });
  return put<Task>('tasks', t);
}

beforeEach(async () => {
  await wipeAll();
  await ensureDefaults();
  ws = await createWorkspace('Video Tracker', 'Video Tracker', 1);
  ws = (await db.workspaces.get(ws.id))!;
  const props = (await all<CustomProperty>('customProperties')).filter((p) => p.workspaceId === ws.id);
  price = props.find((p) => p.name === 'Price')!; paid = props.find((p) => p.name === 'Paid')!;
  gotyme = (await all<PaymentMethod>('paymentMethods')).find((m) => m.name === 'GoTyme')!;
});

describe('Video Tracker preset', () => {
  it('creates statuses, Price/Date started/Paid properties, a GoTyme wallet and the payout link', () => {
    expect(ws.statuses).toEqual(['Not started', 'Waiting Revision', 'Done']);
    expect(price.type).toBe('money');
    expect(paid.type).toBe('checkbox');
    expect(gotyme).toBeDefined();
    expect(ws.payout).toMatchObject({ amountPropId: price.id, paidPropId: paid.id, walletId: gotyme.id, source: 'Salary' });
  });
  it('reuses an existing GoTyme wallet instead of creating another', async () => {
    await createWorkspace('Second tracker', 'Video Tracker', 2);
    expect((await all<PaymentMethod>('paymentMethods')).filter((m) => m.name === 'GoTyme')).toHaveLength(1);
  });
});

describe('Paid → GoTyme', () => {
  it('ticking Paid sends the price to GoTyme as Salary; unticking takes it back', async () => {
    await setWalletBalance(gotyme.id, 100000);
    const v = await video('Hakeem Part 5', 90000);
    const r = await setTaskProp(v, ws, paid.id, true);
    expect(r.status).toBe('paid');
    expect(await gotymeBal()).toBe(190000);
    const inc = await db.walletTx.get(payIncomeId(v.id));
    expect(inc).toMatchObject({ type: 'income', source: 'Salary', amount: 90000, taskId: v.id, notes: 'Hakeem Part 5' });
    expect(incomeTotal(await all<WalletTx>('walletTx'), 'PHP')).toBe(90000);

    await setTaskProp(await task(v.id), ws, paid.id, false);
    expect(await gotymeBal()).toBe(100000);
  });

  it('re-ticking twice never creates a second income', async () => {
    const v = await video('Akira Hook', 75000);
    await setTaskProp(v, ws, paid.id, true);
    await setTaskProp(await task(v.id), ws, paid.id, true);
    await setTaskProp(await task(v.id), ws, paid.id, false);
    await setTaskProp(await task(v.id), ws, paid.id, true);
    const live = (await all<WalletTx>('walletTx')).filter((t) => t.taskId === v.id);
    expect(live).toHaveLength(1);
    expect(await gotymeBal()).toBe(75000);
  });

  it('editing the price of a paid video updates the income', async () => {
    const v = await video('Cherry', 100000);
    await setTaskProp(v, ws, paid.id, true);
    await setTaskProp(await task(v.id), ws, price.id, 120000);
    expect((await db.walletTx.get(payIncomeId(v.id)))!.amount).toBe(120000);
    expect(await gotymeBal()).toBe(120000);
  });

  it('Paid with no price adds nothing', async () => {
    const v = await video('Hakeem Sabah Day 1', null);
    const r = await setTaskProp(v, ws, paid.id, true);
    expect(r.status).toBe('no-amount');
    expect(await db.walletTx.count()).toBe(0);
  });

  it('deleting a paid video keeps the money that was received', async () => {
    const v = await video('UGC Thing', 75000);
    await setTaskProp(v, ws, paid.id, true);
    await remove('tasks', v.id);
    expect(await gotymeBal()).toBe(75000);
  });
});

describe('Pending pay', () => {
  it('sums unpaid prices; paid, archived and price-less videos are excluded', async () => {
    await video('A', 90000);
    await video('B', 110000);
    const c = await video('C', 80000);
    await video('D', null);
    const e = await video('E', 50000);
    await setTaskProp(c, ws, paid.id, true);
    await put<Task>('tasks', { ...(await task(e.id)), archived: true });
    expect(pendingPay(await all<Task>('tasks'), await all<Workspace>('workspaces'))).toBe(200000);
  });

  it('imported rows already marked Paid do not add money (no linked income)', async () => {
    // simulates the Notion import, which writes tasks directly
    await bulkPut<Task>('tasks', [newTask(ws.id, { name: 'Old video', props: { [price.id]: 100000, [paid.id]: true } })]);
    expect(await db.walletTx.count()).toBe(0);
    expect(pendingPay(await all<Task>('tasks'), await all<Workspace>('workspaces'))).toBe(0);
  });
});
