import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import {
  buildTransaction,
  deleteTransactionCascade,
  recordLoanPayment,
  recordRecurringPayment,
  saveTransaction,
  validateTransactionDraft,
} from './actions';
import { foodCategory, loan, recurringItem, transaction } from '../test/fixtures';
import type { TransactionDraft } from './actions';

function draft(overrides: Partial<TransactionDraft> = {}): TransactionDraft {
  return {
    type: 'expense',
    date: '2026-05-10',
    amountMinor: 2_500,
    currency: 'EUR',
    exchangeRate: 1,
    accountId: 'acc-bank',
    categoryId: 'cat-food',
    description: 'Groceries',
    ...overrides,
  };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.accounts.bulkPut([
    {
      id: 'acc-bank',
      name: 'Checking account',
      type: 'bank',
      openingBalanceMinor: 0,
      color: '#12594e',
      archived: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  await db.categories.put(foodCategory);
});

afterAll(() => {
  db.close();
});

describe('transaction actions', () => {
  it('converts transaction currency to integer base minor units', () => {
    const built = buildTransaction(
      draft({ currency: 'INR', exchangeRate: 90, amountMinor: 100_000 }),
    );
    expect(built.baseAmountMinor).toBe(1_111);
    expect(built.importHash).toHaveLength(8);
  });

  it('rejects invalid transfers and split totals', () => {
    expect(validateTransactionDraft(draft({ type: 'transfer', accountId: 'acc-bank', toAccountId: 'acc-bank' })))
      .toBe('Source and destination accounts must be different.');
    expect(validateTransactionDraft(draft({
      splits: [{ id: 'split-1', categoryId: 'cat-food', amountMinor: 1_000 }],
    }))).toBe('Split amounts must add up to the total.');
    expect(validateTransactionDraft(draft())).toBeNull();
  });

  it('persists a transaction and remembers a merchant rule', async () => {
    const saved = await saveTransaction(draft({
      merchant: 'Supermarket',
      description: 'Weekly shop',
    }));
    expect(await db.transactions.get(saved.id)).toMatchObject({ description: 'Weekly shop' });
    const rule = await db.merchantRules.where('normalizedName').equals('supermarket').first();
    expect(rule?.categoryId).toBe('cat-food');
  });

  it('unlinks refunds and documents when a transaction is deleted', async () => {
    const original = transaction({ id: 'original' });
    const refund = transaction({ id: 'refund', type: 'refund', refundOfId: 'original' });
    await db.transactions.bulkPut([original, refund]);
    await deleteTransactionCascade(original.id);
    expect(await db.transactions.get('original')).toBeUndefined();
    expect((await db.transactions.get('refund'))?.refundOfId).toBeUndefined();
  });
});

describe('recurring and loan actions', () => {
  it('posts a recurring payment and advances the next due date', async () => {
    await db.recurring.put(recurringItem);
    const posted = await recordRecurringPayment(recurringItem, { date: '2026-05-01' });
    expect(posted.type).toBe('expense');
    expect(posted.baseAmountMinor).toBe(80_000);
    expect((await db.recurring.get(recurringItem.id))?.nextDueDate).toBe('2026-06-01');
  });

  it('posts a loan installment once and updates paid installments', async () => {
    await db.loans.put(loan);
    const posted = await recordLoanPayment(loan, 1, '2026-01-01');
    expect(posted.loanId).toBe(loan.id);
    expect(posted.installmentNumber).toBe(1);
    expect((await db.loans.get(loan.id))?.paidInstallments).toEqual([1]);
    await expect(recordLoanPayment(loan, 1, '2026-01-01')).rejects.toThrow(/already marked as paid/i);
  });
});
