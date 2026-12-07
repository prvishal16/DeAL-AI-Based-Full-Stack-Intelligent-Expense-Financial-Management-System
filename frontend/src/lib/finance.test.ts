import { describe, expect, it } from 'vitest';
import type { Transaction } from '../types';
import type { MonthSummary } from './finance';
import {
  budgetStatus,
  categorySlices,
  formatPeriod,
  healthScore,
  loanSchedule,
  loanSummary,
  monthSummary,
  netWorth,
  recurringMonthlyEquivalent,
  recurringOccurrencesBetween,
  safeToSpend,
} from './finance';
import {
  account,
  cashAccount,
  foodCategory,
  loan,
  overallBudget,
  recurringItem,
  salaryCategory,
  transaction,
} from '../test/fixtures';

function summary(overrides: Partial<MonthSummary> = {}): MonthSummary {
  return {
    month: '2026-05',
    incomeMinor: 0,
    expenseMinor: 0,
    refundsMinor: 0,
    netSpendMinor: 0,
    savingsMinor: 0,
    savingsRate: null,
    transactionCount: 0,
    averageDailySpendMinor: 0,
    projectedSpendMinor: 0,
    byCategory: [],
    byDay: [],
    ...overrides,
  };
}

describe('monthSummary', () => {
  const transactions: Transaction[] = [
    transaction({ id: 'expense-1', date: '2026-05-02', baseAmountMinor: 10_000 }),
    transaction({ id: 'expense-2', date: '2026-05-03', baseAmountMinor: 5_000 }),
    transaction({ id: 'refund-1', type: 'refund', date: '2026-05-04', baseAmountMinor: 2_000 }),
    transaction({ id: 'income-1', type: 'income', categoryId: 'cat-salary', baseAmountMinor: 50_000 }),
    transaction({ id: 'transfer-1', type: 'transfer', toAccountId: 'acc-cash', baseAmountMinor: 20_000 }),
    transaction({
      id: 'excluded-1',
      type: 'income',
      date: '2026-05-05',
      excludedFromReports: true,
      baseAmountMinor: 99_000,
    }),
  ];

  it('counts expenses, refunds, and income while excluding transfers', () => {
    const result = monthSummary(transactions, '2026-05', [foodCategory, salaryCategory], {
      referenceDate: '2026-05-10',
    });
    expect(result.incomeMinor).toBe(50_000);
    expect(result.expenseMinor).toBe(15_000);
    expect(result.refundsMinor).toBe(2_000);
    expect(result.netSpendMinor).toBe(13_000);
    expect(result.savingsMinor).toBe(37_000);
    expect(result.transactionCount).toBe(4);
    expect(result.savingsRate).toBeCloseTo(0.74);
  });

  it('keeps excluded transactions out of totals by default', () => {
    const result = monthSummary(transactions, '2026-05', [foodCategory], {
      referenceDate: '2026-05-10',
      countExcluded: false,
    });
    expect(result.incomeMinor).toBe(50_000);
    expect(result.transactionCount).toBe(4);
  });

  it('reduces category spending with refunds', () => {
    const slices = categorySlices(transactions, [foodCategory, salaryCategory], {
      start: '2026-05-01',
      end: '2026-05-31',
    });
    expect(slices.find((slice) => slice.categoryId === 'cat-food')?.amountMinor).toBe(13_000);
  });
});

describe('budgets', () => {
  it('reports remaining and over-budget states', () => {
    const status = budgetStatus(overallBudget, [overallBudget], [
      transaction({ id: 'expense-1', baseAmountMinor: 90_000 }),
    ]);
    expect(status.spentMinor).toBe(90_000);
    expect(status.remainingMinor).toBe(10_000);
    expect(status.percent).toBe(90);
    expect(status.isNearLimit).toBe(true);
    expect(status.isOver).toBe(false);
  });

  it('applies prior rollover for the same scope', () => {
    const previous = { ...overallBudget, id: 'budget-prev', month: '2026-04', rollover: true };
    const current = { ...overallBudget, id: 'budget-current', month: '2026-05', rollover: true };
    const status = budgetStatus(current, [previous, current], [
      transaction({ id: 'expense-1', date: '2026-04-10', month: '2026-04', baseAmountMinor: 70_000 }),
    ]);
    expect(status.rolloverMinor).toBe(30_000);
    expect(status.limitMinor).toBe(130_000);
    expect(status.spentMinor).toBe(0);
  });

  it('returns null when no overall budget exists', () => {
    expect(safeToSpend(undefined, [], [], [], '2026-05-10')).toBeNull();
  });

  it('subtracts remaining fixed costs from the remaining budget', () => {
    const result = safeToSpend(
      overallBudget,
      [overallBudget],
      [transaction({ baseAmountMinor: 10_000 })],
      [{ ...recurringItem, nextDueDate: '2026-05-14', amountMinor: 15_000, baseAmountMinor: 15_000 }],
      '2026-05-10',
    );
    expect(result).toBe(75_000);
  });
});

describe('recurring items', () => {
  it('calculates monthly equivalents for each frequency', () => {
    expect(recurringMonthlyEquivalent({ ...recurringItem, frequency: 'weekly', baseAmountMinor: 1_200 })).toBe(5_200);
    expect(recurringMonthlyEquivalent({ ...recurringItem, frequency: 'monthly', baseAmountMinor: 1_200 })).toBe(1_200);
    expect(recurringMonthlyEquivalent({ ...recurringItem, frequency: 'quarterly', baseAmountMinor: 3_600 })).toBe(1_200);
    expect(recurringMonthlyEquivalent({ ...recurringItem, frequency: 'yearly', baseAmountMinor: 12_000 })).toBe(1_000);
  });

  it('lists occurrences within an inclusive range', () => {
    expect(recurringOccurrencesBetween(recurringItem, '2026-05-01', '2026-07-31')).toEqual([
      '2026-05-01',
      '2026-06-01',
      '2026-07-01',
    ]);
  });

  it('returns no occurrences for inactive items', () => {
    expect(recurringOccurrencesBetween({ ...recurringItem, active: false }, '2026-01-01', '2026-12-31')).toEqual([]);
  });
});

describe('loans', () => {
  it('builds a schedule that repays the principal', () => {
    const schedule = loanSchedule(loan);
    expect(schedule).toHaveLength(12);
    expect(schedule[0].openingMinor).toBe(1_200_000);
    expect(schedule.reduce((sum, entry) => sum + entry.principalMinor, 0)).toBe(1_200_000);
    expect(schedule[schedule.length - 1].closingMinor).toBe(0);
  });

  it('uses the date-based outstanding balance', () => {
    expect(loanSummary(loan, '2025-12-31').outstandingMinor).toBe(1_200_000);
    const afterFirst = loanSummary(loan, '2026-01-01');
    expect(afterFirst.outstandingMinor).toBeLessThan(1_200_000);
    expect(afterFirst.nextInstallment?.number).toBe(1);
  });
});

describe('netWorth', () => {
  it('separates assets and liabilities and includes active loans', () => {
    const result = netWorth([account, cashAccount], [], [loan], '2026-01-01');
    const firstInstallmentOutstanding = loanSummary(loan, '2026-01-01').outstandingMinor;
    expect(result.assetsMinor).toBe(105_000);
    expect(result.liabilitiesMinor).toBe(firstInstallmentOutstanding);
    expect(result.netMinor).toBe(105_000 - firstInstallmentOutstanding);
  });

  it('treats negative credit balances as liabilities', () => {
    const credit = { ...cashAccount, id: 'acc-credit', type: 'credit' as const, openingBalanceMinor: -20_000 };
    const result = netWorth([account, credit], [], [], '2026-01-01');
    expect(result.assetsMinor).toBe(100_000);
    expect(result.liabilitiesMinor).toBe(20_000);
  });
});

describe('healthScore', () => {
  it('requires enough income and transactions', () => {
    expect(healthScore(summary(), undefined, 0)).toBeNull();
    expect(healthScore(summary({ transactionCount: 6, incomeMinor: 10_000 }), undefined, 100)).not.toBeNull();
  });

  it('returns a bounded score and English guidance', () => {
    const result = healthScore(
      summary({ transactionCount: 6, incomeMinor: 100_000, netSpendMinor: 50_000, savingsRate: 0.5 }),
      { ...budgetStatus(overallBudget, [overallBudget], []), spentMinor: 50_000 },
      100_000,
    );
    expect(result?.score).toBeGreaterThanOrEqual(0);
    expect(result?.score).toBeLessThanOrEqual(100);
    expect(result?.label).toMatch(/solid|stable|watch|pressure/i);
  });
});

describe('formatPeriod', () => {
  it('falls back to the start date when the end is missing', () => {
    expect(formatPeriod({ start: '2026-05-01', end: '' })).toMatch(/May/);
  });

  it('renders an open-ended period', () => {
    expect(formatPeriod({ start: '1970-01-01', end: '2026-05-31' })).toMatch(/^Until /);
  });
});
