import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/db';
import { ensureDefaults } from '../src/db/defaults';
import { all, base, put } from '../src/db/repo';
import { addExpense, addIncome, addSavingsTx, getPrefs, setWalletBalance, transferWallets } from '../src/db/actions';
import { wipeAll } from '../src/db/backup';
import { moneyLeft, totalExpenses, totalSavings, walletBalance, type WalletCtx } from '../src/lib/calc';
import type { Expense, PaymentMethod, SavingsGoal, SavingsTransaction, WalletTx } from '../src/db/types';

let cash: PaymentMethod, gcash: PaymentMethod, credit: PaymentMethod;
async function ctx(): Promise<WalletCtx> {
  const p = await getPrefs();
  return {
    wallets: await all<PaymentMethod>('paymentMethods'), expenses: await all<Expense>('expenses'),
    walletTx: await all<WalletTx>('walletTx'), savingsTx: await all<SavingsTransaction>('savingsTx'),
    defaultWalletId: p.defaultWalletId, currency: p.currency,
  };
}
const bal = async (w: PaymentMethod) => walletBalance(w.id, await ctx());

beforeEach(async () => {
  await wipeAll();
  await ensureDefaults();
  const ms = await all<PaymentMethod>('paymentMethods');
  cash = ms.find((m) => m.name === 'Cash')!; gcash = ms.find((m) => m.name === 'GCash')!; credit = ms.find((m) => m.name === 'Credit Card')!;
});

describe('wallets / money left', () => {
  it('set balance, spending, allowance, savings deposit', async () => {
    await setWalletBalance(cash.id, 200000);
    await addExpense({ name: 'Trike', amount: 8000, paymentMethodId: cash.id });
    expect(await bal(cash)).toBe(192000);
    await addIncome({ walletId: cash.id, amount: 150000, source: 'Allowance' });
    expect(await bal(cash)).toBe(342000);

    const goal = await put<SavingsGoal>('savingsGoals', { ...base(), name: 'Laptop', target: null, targetDate: null, description: '', icon: 'laptop', color: '#fff', order: 0, archived: false });
    const expBefore = totalExpenses(await all<Expense>('expenses'), 'PHP');
    await addSavingsTx({ type: 'deposit', goalId: goal.id, fromGoalId: null, amount: 50000, date: (await all<Expense>('expenses'))[0].date, notes: '', walletId: cash.id });
    expect(await bal(cash)).toBe(292000);
    expect(totalSavings(await all<SavingsTransaction>('savingsTx'), [goal], 'PHP')).toBe(50000);
    expect(totalExpenses(await all<Expense>('expenses'), 'PHP')).toBe(expBefore);
  });

  it('transfers move money between wallets without changing money left', async () => {
    await setWalletBalance(cash.id, 100000);
    await setWalletBalance(gcash.id, 300000);
    const before = moneyLeft(await ctx());
    await transferWallets(gcash.id, cash.id, 50000);
    expect(await bal(cash)).toBe(150000);
    expect(await bal(gcash)).toBe(250000);
    expect(moneyLeft(await ctx())).toBe(before);
    await expect(transferWallets(cash.id, cash.id, 1)).rejects.toThrow();
  });

  it('a new balance check-in replaces earlier history; later activity counts on top', async () => {
    await setWalletBalance(cash.id, 200000);
    await addExpense({ name: 'Lunch', amount: 12000, paymentMethodId: cash.id });
    await setWalletBalance(cash.id, 300000);
    expect(await bal(cash)).toBe(300000);
    await addExpense({ name: 'Coffee', amount: 5500, paymentMethodId: cash.id });
    expect(await bal(cash)).toBe(294500);
  });

  it('credit card spending does not lower money left; expenses without a method hit the default wallet', async () => {
    await setWalletBalance(cash.id, 100000);
    const before = moneyLeft(await ctx());
    await addExpense({ name: 'Shoes', amount: 250000, paymentMethodId: credit.id });
    expect(moneyLeft(await ctx())).toBe(before);
    await addExpense({ name: 'Snack', amount: 2000 }); // no "Paid from"
    expect(await bal(cash)).toBe(98000);
  });

  it('wallet records sync table is part of backups', async () => {
    await addIncome({ walletId: cash.id, amount: 1000, source: 'Gift' });
    expect(await db.walletTx.count()).toBe(1);
    const { createBackup } = await import('../src/db/backup');
    expect((await createBackup(false)).tables.walletTx).toHaveLength(1);
  });
});
