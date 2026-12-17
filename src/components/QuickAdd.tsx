import { Modal, Seg } from './ui';
import { ExpenseForm, SavingsForm, TaskQuickForm } from './forms';
import { TemplateStrip } from './Templates';
import { closeQuickAdd, openQuickAdd, useUI, type QuickKind } from '../state/ui';
import type { ID } from '../db/types';
import { MoneyInForm } from './Wallets';

export function QuickAddHost() {
  const kind = useUI((s) => s.quickAdd);
  const preset = useUI((s) => s.quickAddPreset) as Record<string, unknown> | null;
  if (!kind) return null;
  return (
    <Modal title="Quick add" onClose={closeQuickAdd}>
      <div style={{ marginBottom: 14 }}>
        <Seg<QuickKind> label="What to add" value={kind} onChange={(k) => openQuickAdd(k, preset)} options={[
          { value: 'expense', label: 'Expense' }, { value: 'income', label: 'Money in' }, { value: 'task', label: 'Task' }, { value: 'savings', label: 'Savings' },
        ]} />
      </div>
      {kind === 'expense' && <>
        <div style={{ marginBottom: 12 }}><TemplateStrip favoritesOnly limit={6} /></div>
        <ExpenseForm onDone={closeQuickAdd} />
      </>}
      {kind === 'income' && <MoneyInForm onDone={closeQuickAdd} />}
      {kind === 'task' && <TaskQuickForm workspaceId={(preset?.workspaceId as ID) ?? null} preset={preset ?? undefined} onDone={closeQuickAdd} />}
      {kind === 'savings' && <SavingsForm goalId={(preset?.goalId as ID) ?? undefined} defaultType={(preset?.type as 'deposit') ?? 'deposit'} onDone={closeQuickAdd} />}
    </Modal>
  );
}
