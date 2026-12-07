import type {
  Account,
  Budget,
  Category,
  Loan,
  Project,
  RecurringItem,
  Transaction,
} from '../types';

export const account: Account = {
  id: 'acc-bank',
  name: 'Checking account',
  type: 'bank',
  openingBalanceMinor: 100_000,
  color: '#12594e',
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

export const cashAccount: Account = {
  id: 'acc-cash',
  name: 'Cash',
  type: 'cash',
  openingBalanceMinor: 5_000,
  color: '#b7791f',
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

export const foodCategory: Category = {
  id: 'cat-food',
  name: 'Food',
  type: 'expense',
  group: 'Living',
  icon: 'utensils',
  color: '#e8590c',
  keywords: ['groceries', 'supermarket'],
  archived: false,
  isSeed: true,
};

export const rentCategory: Category = {
  id: 'cat-rent',
  name: 'Rent',
  type: 'expense',
  group: 'Housing',
  icon: 'home',
  color: '#12594e',
  keywords: ['rent'],
  archived: false,
  isSeed: true,
};

export const salaryCategory: Category = {
  id: 'cat-salary',
  name: 'Salary',
  type: 'income',
  group: 'Income',
  icon: 'wallet',
  color: '#2b8a3e',
  keywords: ['salary'],
  archived: false,
  isSeed: true,
};

export function transaction(overrides: Partial<Transaction> = {}): Transaction {
  const date = overrides.date ?? '2026-05-10';
  return {
    id: overrides.id ?? `txn-${date}-${overrides.description ?? 'expense'}`,
    type: 'expense',
    date,
    month: date.slice(0, 7),
    amountMinor: 2_500,
    currency: 'EUR',
    exchangeRate: 1,
    baseAmountMinor: 2_500,
    accountId: 'acc-bank',
    categoryId: 'cat-food',
    description: 'Groceries',
    tags: [],
    excludedFromReports: false,
    source: 'manual',
    createdAt: '2026-05-10T10:00:00.000Z',
    updatedAt: '2026-05-10T10:00:00.000Z',
    ...overrides,
  };
}

export const overallBudget: Budget = {
  id: 'budget-overall',
  name: 'Monthly budget',
  scope: 'overall',
  amountMinor: 100_000,
  period: 'month',
  month: '2026-05',
  rollover: false,
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
};

export const recurringItem: RecurringItem = {
  id: 'recurring-rent',
  name: 'Rent',
  kind: 'rent',
  amountMinor: 80_000,
  currency: 'EUR',
  exchangeRate: 1,
  baseAmountMinor: 80_000,
  categoryId: 'cat-rent',
  accountId: 'acc-bank',
  frequency: 'monthly',
  interval: 1,
  nextDueDate: '2026-05-01',
  startDate: '2026-01-01',
  active: true,
  autoPost: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const loan: Loan = {
  id: 'loan-1',
  name: 'Car loan',
  lender: 'Test Bank',
  principalMinor: 1_200_000,
  annualRate: 12,
  termMonths: 12,
  startDate: '2026-01-01',
  accountId: 'acc-bank',
  categoryId: 'cat-rent',
  paidInstallments: [],
  includeInNetWorth: true,
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const project: Project = {
  id: 'project-1',
  name: 'Emergency fund',
  kind: 'savings',
  targetMinor: 500_000,
  currency: 'EUR',
  color: '#12594e',
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
