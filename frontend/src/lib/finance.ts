import type {
  Account,
  Budget,
  Category,
  Frequency,
  ISODate,
  Loan,
  MonthKey,
  Period,
  Project,
  ProjectContribution,
  RecurringItem,
  Split,
  Transaction,
} from '../types';
import {
  addDays,
  addMonthsClamped,
  addMonthsToKey,
  currentMonth,
  currentDayOfMonth,
  daysInMonth,
  diffDays,
  endOfMonth,
  formatDate,
  isValidISODate,
  lastNMonths,
  monthLabel,
  monthOf,
  monthRange,
  startOfMonth,
  todayISO,
} from './dates';
import { clamp, formatMoney, safeRatio, toBaseMinor } from './money';

export interface Allocation {
  categoryId?: string;
  baseMinor: number;
}

export interface CategorySlice {
  categoryId?: string;
  name: string;
  color: string;
  amountMinor: number;
  share: number;
}

export interface MonthSummary {
  month: MonthKey;
  incomeMinor: number;
  expenseMinor: number;
  refundsMinor: number;
  netSpendMinor: number;
  savingsMinor: number;
  savingsRate: number | null;
  transactionCount: number;
  averageDailySpendMinor: number;
  projectedSpendMinor: number;
  byCategory: CategorySlice[];
  byDay: { date: ISODate; amountMinor: number }[];
}

export interface BudgetStatus {
  budget: Budget;
  period: Period;
  limitMinor: number;
  rolloverMinor: number;
  spentMinor: number;
  remainingMinor: number;
  percent: number;
  isOver: boolean;
  isNearLimit: boolean;
}

export interface AmortizationEntry {
  number: number;
  dueDate: ISODate;
  openingMinor: number;
  paymentMinor: number;
  interestMinor: number;
  principalMinor: number;
  closingMinor: number;
}

export interface LoanSummary {
  emiMinor: number;
  monthlyPaymentMinor: number;
  totalInterestMinor: number;
  totalPaymentMinor: number;
  outstandingMinor: number;
  schedule: AmortizationEntry[];
  nextInstallment: AmortizationEntry | null;
  paidCount: number;
  paidPrincipalMinor: number;
}

export interface NetWorthPoint {
  month: MonthKey;
  assetsMinor: number;
  liabilitiesMinor: number;
  netMinor: number;
}

export interface ProjectStats {
  spentMinor: number;
  contributedMinor: number;
  targetMinor: number;
  progressMinor: number;
  progressPercent: number;
  remainingMinor: number;
  categoryBreakdown: { categoryId?: string; amountMinor: number }[];
  transactions: Transaction[];
  needsMoreMinor: number;
}

export type BudgetPeriodInput = { start: ISODate; end: ISODate };

export function transactionAllocations(transaction: Transaction): Allocation[] {
  if (transaction.type !== 'expense') {
    return [{ categoryId: transaction.categoryId, baseMinor: transaction.baseAmountMinor }];
  }
  const splits = transaction.splits?.filter((split) => split.amountMinor > 0) ?? [];
  if (splits.length === 0) {
    return [{ categoryId: transaction.categoryId, baseMinor: transaction.baseAmountMinor }];
  }
  let allocated = 0;
  const rate = transaction.currency === 'EUR' ? 1 : transaction.exchangeRate;
  return splits.map((split: Split, index: number) => {
    let base: number;
    if (index === splits.length - 1) {
      base = Math.max(0, transaction.baseAmountMinor - allocated);
    } else {
      base = toBaseMinor(split.amountMinor, transaction.currency, rate);
      base = Math.min(base, Math.max(0, transaction.baseAmountMinor - allocated));
    }
    allocated += base;
    return { categoryId: split.categoryId, baseMinor: base };
  });
}

export function spendingAllocations(transaction: Transaction): Allocation[] {
  if (transaction.excludedFromReports) return [];
  if (transaction.type === 'expense') return transactionAllocations(transaction);
  if (transaction.type === 'refund') {
    return [{ categoryId: transaction.categoryId, baseMinor: -transaction.baseAmountMinor }];
  }
  return [];
}

export function isTransfer(transaction: Transaction): boolean {
  return transaction.type === 'transfer';
}

export function accountDeltas(transaction: Transaction): { accountId: string; deltaMinor: number }[] {
  const base = transaction.baseAmountMinor;
  switch (transaction.type) {
    case 'expense':
      return [{ accountId: transaction.accountId, deltaMinor: -base }];
    case 'income':
    case 'refund':
      return [{ accountId: transaction.accountId, deltaMinor: base }];
    case 'transfer': {
      const deltas = [{ accountId: transaction.accountId, deltaMinor: -base }];
      if (transaction.toAccountId && transaction.toAccountId !== transaction.accountId) {
        deltas.push({ accountId: transaction.toAccountId, deltaMinor: base });
      }
      return deltas;
    }
    default:
      return [];
  }
}

export function accountBalance(
  account: Account,
  transactions: Transaction[],
  asOf?: ISODate,
): number {
  let balance = account.openingBalanceMinor;
  for (const transaction of transactions) {
    if (asOf && transaction.date > asOf) continue;
    for (const delta of accountDeltas(transaction)) {
      if (delta.accountId === account.id) balance += delta.deltaMinor;
    }
  }
  return balance;
}

export function accountBalances(
  accounts: Account[],
  transactions: Transaction[],
  asOf?: ISODate,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const account of accounts) result.set(account.id, account.openingBalanceMinor);
  for (const transaction of transactions) {
    if (asOf && transaction.date > asOf) continue;
    for (const delta of accountDeltas(transaction)) {
      if (!result.has(delta.accountId)) continue;
      result.set(delta.accountId, (result.get(delta.accountId) ?? 0) + delta.deltaMinor);
    }
  }
  return result;
}

export function categorySlices(
  transactions: Transaction[],
  categories: Category[],
  period: Period,
): CategorySlice[] {
  const totals = new Map<string, number>();
  let uncategorized = 0;
  for (const transaction of transactions) {
    if (transaction.date < period.start || transaction.date > period.end) continue;
    for (const allocation of spendingAllocations(transaction)) {
      if (allocation.categoryId) {
        totals.set(
          allocation.categoryId,
          (totals.get(allocation.categoryId) ?? 0) + allocation.baseMinor,
        );
      } else {
        uncategorized += allocation.baseMinor;
      }
    }
  }
  const categoryMap = new Map(categories.map((category) => [category.id, category]));
  const totalPositive = [...totals.values(), uncategorized].reduce((sum, value) => sum + Math.max(0, value), 0);
  const slices: CategorySlice[] = [];
  for (const [categoryId, amount] of totals.entries()) {
    if (amount === 0) continue;
    const category = categoryMap.get(categoryId);
    slices.push({
      categoryId,
      name: category?.name ?? 'Uncategorized',
      color: category?.color ?? '#868e96',
      amountMinor: amount,
      share: totalPositive > 0 ? Math.max(0, amount) / totalPositive : 0,
    });
  }
  if (uncategorized !== 0) {
    slices.push({
      categoryId: undefined,
      name: 'Uncategorized',
      color: '#adb5bd',
      amountMinor: uncategorized,
      share: totalPositive > 0 ? Math.max(0, uncategorized) / totalPositive : 0,
    });
  }
  return slices.sort((a, b) => b.amountMinor - a.amountMinor);
}

export function monthSummary(
  transactions: Transaction[],
  month: MonthKey,
  categories: Category[],
  options: { referenceDate?: ISODate; countExcluded?: boolean } = {},
): MonthSummary {
  const referenceDate = options.referenceDate ?? todayISO();
  const { start, end } = monthRange(month);
  const inMonth = transactions.filter(
    (transaction) =>
      transaction.month === month ||
      (transaction.date >= start && transaction.date <= end),
  );
  const counted = inMonth.filter(
    (transaction) => options.countExcluded || !transaction.excludedFromReports,
  );
  let incomeMinor = 0;
  let expenseMinor = 0;
  let refundsMinor = 0;
  let transactionCount = 0;
  const byDay = new Map<ISODate, number>();
  for (const transaction of counted) {
    if (transaction.type === 'expense') {
      expenseMinor += transaction.baseAmountMinor; // eslint-disable-line no-plusplus
      transactionCount += 1;
      byDay.set(transaction.date, (byDay.get(transaction.date) ?? 0) + transaction.baseAmountMinor);
    } else if (transaction.type === 'refund') {
      refundsMinor += transaction.baseAmountMinor;
      transactionCount += 1;
      byDay.set(transaction.date, (byDay.get(transaction.date) ?? 0) - transaction.baseAmountMinor);
    } else if (transaction.type === 'income') {
      incomeMinor += transaction.baseAmountMinor;
      transactionCount += 1;
    }
  }
  const netSpendMinor = expenseMinor - refundsMinor;
  const savingsMinor = incomeMinor - netSpendMinor;
  const isCurrent = month === monthOf(referenceDate);
  const isFuture = month > monthOf(referenceDate);
  const elapsedDays = isCurrent ? Math.min(currentDayOfMonth(), daysInMonth(month)) : isFuture ? 0 : daysInMonth(month);
  const averageDailySpendMinor = elapsedDays > 0 ? Math.round(netSpendMinor / elapsedDays) : 0;
  const projectedSpendMinor = isCurrent && elapsedDays > 0
    ? Math.round((netSpendMinor / elapsedDays) * daysInMonth(month))
    : netSpendMinor;
  return {
    month,
    incomeMinor,
    expenseMinor,
    refundsMinor,
    netSpendMinor,
    savingsMinor,
    savingsRate: incomeMinor > 0 ? savingsMinor / incomeMinor : null,
    transactionCount,
    averageDailySpendMinor,
    projectedSpendMinor,
    byCategory: categorySlices(inMonth, categories, { start, end }),
    byDay: [...byDay.entries()]
      .map(([date, amountMinor]) => ({ date, amountMinor }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function monthlySeries(
  transactions: Transaction[],
  categories: Category[],
  count = 6,
  endMonth = currentMonth(),
): (MonthSummary & { label: string })[] {
  return lastNMonths(count, endMonth).map((month) => ({
    ...monthSummary(transactions, month, categories, { referenceDate: `${month}-${endOfMonth(month).slice(8, 10)}` }),
    label: monthLabel(month, true),
  }));
}

export function categoryBreakdownForPeriod(
  transactions: Transaction[],
  categories: Category[],
  period: Period,
): CategorySlice[] {
  return categorySlices(transactions, categories, period);
}

export function incomeByCategory(
  transactions: Transaction[],
  categories: Category[],
  period: Period,
): CategorySlice[] {
  const totals = new Map<string, number>();
  for (const transaction of transactions) {
    if (transaction.date < period.start || transaction.date > period.end) continue;
    if (transaction.type !== 'income' || transaction.excludedFromReports) continue;
    const id = transaction.categoryId ?? '__none__';
    totals.set(id, (totals.get(id) ?? 0) + transaction.baseAmountMinor);
  }
  const categoryMap = new Map(categories.map((category) => [category.id, category]));
  const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
  return [...totals.entries()]
    .map(([categoryId, amountMinor]) => ({
      categoryId: categoryId === '__none__' ? undefined : categoryId,
      name: categoryMap.get(categoryId)?.name ?? 'Uncategorized',
      color: categoryMap.get(categoryId)?.color ?? '#adb5bd',
      amountMinor,
      share: safeRatio(amountMinor, total),
    }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

export function merchantRanking(
  transactions: Transaction[],
  period: Period,
  limit = 8,
): { merchant: string; amountMinor: number; count: number }[] {
  const totals = new Map<string, { amountMinor: number; count: number }>();
  for (const transaction of transactions) {
    if (transaction.date < period.start || transaction.date > period.end) continue;
    if (transaction.excludedFromReports) continue;
    if (transaction.type !== 'expense' && transaction.type !== 'refund') continue;
    const merchant = (transaction.merchant || transaction.description || 'Unknown').trim();
    const key = merchant || 'Unknown';
    const current = totals.get(key) ?? { amountMinor: 0, count: 0 };
    current.amountMinor += transaction.type === 'refund' ? -transaction.baseAmountMinor : transaction.baseAmountMinor;
    if (transaction.type === 'expense') current.count += 1;
    totals.set(key, current);
  }
  return [...totals.entries()]
    .map(([merchant, value]) => ({ merchant, ...value }))
    .filter((entry) => entry.amountMinor !== 0)
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, limit);
}

export function budgetPeriod(budget: Budget): Period {
  if (budget.period === 'range' && budget.startDate && budget.endDate) {
    return { start: budget.startDate, end: budget.endDate };
  }
  if (budget.month) return monthRange(budget.month);
  return monthRange(currentMonth());
}

function periodSpent(
  transactions: Transaction[],
  budget: Budget,
  period: Period,
): number {
  let spent = 0;
  for (const transaction of transactions) {
    if (transaction.date < period.start || transaction.date > period.end) continue;
    if (budget.scope === 'overall') {
      for (const allocation of spendingAllocations(transaction)) spent += allocation.baseMinor;
    } else if (budget.categoryId) {
      for (const allocation of spendingAllocations(transaction)) {
        if (allocation.categoryId === budget.categoryId) spent += allocation.baseMinor;
      }
    }
  }
  return spent;
}

export function rolloverForBudget(
  budget: Budget,
  allBudgets: Budget[],
  transactions: Transaction[],
): number {
  if (!budget.rollover || budget.period !== 'month' || !budget.month) return 0;
  const previous = allBudgets
    .filter(
      (candidate) =>
        candidate.period === 'month' &&
        candidate.month &&
        candidate.month < budget.month! &&
        candidate.scope === budget.scope &&
        (budget.scope === 'overall' || candidate.categoryId === budget.categoryId) &&
        candidate.rollover,
    )
    .sort((a, b) => (a.month ?? '').localeCompare(b.month ?? ''));
  let total = 0;
  for (const candidate of previous) {
    const spent = periodSpent(transactions, candidate, monthRange(candidate.month!));
    total += candidate.amountMinor - spent;
  }
  return total;
}

export function budgetStatus(
  budget: Budget,
  budgets: Budget[],
  transactions: Transaction[],
): BudgetStatus {
  const period = budgetPeriod(budget);
  const rolloverMinor = rolloverForBudget(budget, budgets, transactions);
  const limitMinor = Math.max(0, budget.amountMinor + rolloverMinor);
  const spentMinor = periodSpent(transactions, budget, period);
  const remainingMinor = limitMinor - spentMinor;
  const percent = limitMinor > 0 ? (spentMinor / limitMinor) * 100 : spentMinor > 0 ? 100 : 0;
  return {
    budget,
    period,
    limitMinor,
    rolloverMinor,
    spentMinor,
    remainingMinor,
    percent,
    isOver: spentMinor > limitMinor,
    isNearLimit: percent >= 80 && spentMinor <= limitMinor,
  };
}

export function budgetsForMonth(budgets: Budget[], month: MonthKey): Budget[] {
  return budgets.filter((budget) => budget.period === 'month' && budget.month === month);
}

export function frequencyStep(date: ISODate, frequency: Frequency, interval = 1): ISODate {
  const step = Math.max(1, Math.round(interval));
  if (frequency === 'weekly') return addDays(date, 7 * step);
  if (frequency === 'monthly') return addMonthsClamped(date, step);
  if (frequency === 'quarterly') return addMonthsClamped(date, 3 * step);
  return addMonthsClamped(date, 12 * step);
}

export function recurringMonthlyEquivalent(item: RecurringItem): number {
  const interval = Math.max(1, item.interval || 1);
  switch (item.frequency) {
    case 'weekly':
      return Math.round((item.baseAmountMinor * (52 / 12)) / interval);
    case 'monthly':
      return Math.round(item.baseAmountMinor / interval);
    case 'quarterly':
      return Math.round(item.baseAmountMinor / (3 * interval));
    case 'yearly':
      return Math.round(item.baseAmountMinor / (12 * interval));
    default:
      return item.baseAmountMinor;
  }
}

export function recurringOccurrencesBetween(
  item: RecurringItem,
  start: ISODate,
  end: ISODate,
): ISODate[] {
  if (!item.active) return [];
  const result: ISODate[] = [];
  let cursor = item.nextDueDate;
  let guard = 0;
  while (cursor <= end && guard < 120) {
    if (cursor >= start && (!item.endDate || cursor <= item.endDate)) result.push(cursor);
    cursor = frequencyStep(cursor, item.frequency, item.interval);
    guard += 1;
  }
  return result;
}

export function upcomingRecurring(
  items: RecurringItem[],
  today = todayISO(),
  days = 45,
): { item: RecurringItem; dueDate: ISODate; daysUntil: number; overdue: boolean }[] {
  const limit = addDays(today, days);
  return items
    .filter((item) => item.active && item.nextDueDate <= limit && (!item.endDate || item.nextDueDate <= item.endDate))
    .map((item) => ({
      item,
      dueDate: item.nextDueDate,
      daysUntil: diffDays(item.nextDueDate, today),
      overdue: item.nextDueDate < today,
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function safeToSpend(
  budget: Budget | undefined,
  budgets: Budget[],
  transactions: Transaction[],
  recurring: RecurringItem[],
  today = todayISO(),
): number | null {
  if (!budget) return null;
  const status = budgetStatus(budget, budgets, transactions);
  const monthEnd = endOfMonth(monthOf(today));
  let committed = 0;
  for (const item of recurring) {
    if (!item.active || item.kind === 'income') continue;
    if (item.endDate && item.endDate < today) continue;
    const dates = recurringOccurrencesBetween(item, today < item.nextDueDate ? item.nextDueDate : addDays(today, 1), monthEnd);
    committed += dates.length * item.baseAmountMinor;
  }
  return status.remainingMinor - committed;
}

export function calculateEmi(principalMinor: number, annualRate: number, termMonths: number): number {
  if (principalMinor <= 0 || termMonths <= 0) return 0;
  const monthlyRate = annualRate / 100 / 12;
  if (monthlyRate <= 0) return Math.round(principalMinor / termMonths);
  const factor = Math.pow(1 + monthlyRate, termMonths);
  return Math.round((principalMinor * monthlyRate * factor) / (factor - 1));
}

export function loanSchedule(loan: Loan): AmortizationEntry[] {
  if (loan.principalMinor <= 0 || loan.termMonths <= 0) return [];
  const monthlyRate = loan.annualRate / 100 / 12;
  const emi = loan.monthlyPaymentMinor && loan.monthlyPaymentMinor > 0
    ? loan.monthlyPaymentMinor
    : calculateEmi(loan.principalMinor, loan.annualRate, loan.termMonths);
  let balance = loan.principalMinor;
  const schedule: AmortizationEntry[] = [];
  for (let i = 0; i < loan.termMonths && balance > 0; i += 1) {
    const interest = Math.round(balance * monthlyRate);
    let principal = Math.max(0, emi - interest);
    let payment = interest + principal;
    if (principal > balance) {
      principal = balance;
      payment = interest + principal;
    }
    if (i === loan.termMonths - 1 && balance - principal > 0) {
      principal = balance;
      payment = interest + principal;
    }
    const closing = balance - principal;
    schedule.push({
      number: i + 1,
      dueDate: addMonthsClamped(loan.startDate, i),
      openingMinor: balance,
      paymentMinor: payment,
      interestMinor: interest,
      principalMinor: principal,
      closingMinor: closing,
    });
    balance = closing;
    if (principal === 0 && interest > 0) {
      // Prevent an infinite theoretical term when the payment does not cover interest.
      break;
    }
  }
  return schedule;
}

export function loanSummary(loan: Loan, asOf = todayISO()): LoanSummary {
  const schedule = loanSchedule(loan);
  const emi = calculateEmi(loan.principalMinor, loan.annualRate, loan.termMonths);
  const totalInterest = schedule.reduce((sum, entry) => sum + entry.interestMinor, 0);
  const totalPayment = schedule.reduce((sum, entry) => sum + entry.paymentMinor, 0);
  const due = schedule.filter((entry) => entry.dueDate <= asOf);
  const outstanding = due.length > 0 ? due[due.length - 1].closingMinor : loan.principalMinor;
  const paidSet = new Set(loan.paidInstallments ?? []);
  const paidEntries = schedule.filter((entry) => paidSet.has(entry.number));
  const nextInstallment = schedule.find((entry) => !paidSet.has(entry.number)) ?? null;
  return {
    emiMinor: emi,
    monthlyPaymentMinor: loan.monthlyPaymentMinor && loan.monthlyPaymentMinor > 0 ? loan.monthlyPaymentMinor : emi,
    totalInterestMinor: totalInterest,
    totalPaymentMinor: totalPayment,
    outstandingMinor: outstanding,
    schedule,
    nextInstallment,
    paidCount: paidEntries.length,
    paidPrincipalMinor: paidEntries.reduce((sum, entry) => sum + entry.principalMinor, 0),
  };
}

export function nextLoanInstallment(loan: Loan, today = todayISO()): AmortizationEntry | null {
  const schedule = loanSchedule(loan);
  const paid = new Set(loan.paidInstallments ?? []);
  const unpaid = schedule.filter((entry) => !paid.has(entry.number));
  return unpaid.find((entry) => entry.dueDate >= today) ?? unpaid[0] ?? null;
}

export function netWorth(
  accounts: Account[],
  transactions: Transaction[],
  loans: Loan[],
  asOf = todayISO(),
): { assetsMinor: number; liabilitiesMinor: number; netMinor: number } {
  const activeAccounts = accounts.filter((account) => !account.archived);
  const balances = accountBalances(activeAccounts, transactions, asOf);
  let assets = 0;
  let liabilities = 0;
  for (const account of activeAccounts) {
    const balance = balances.get(account.id) ?? 0;
    if (account.type === 'credit' && balance < 0) {
      liabilities += -balance;
    } else if (balance >= 0) {
      assets += balance;
    } else {
      liabilities += -balance;
    }
  }
  for (const loan of loans) {
    if (!loan.includeInNetWorth || loan.archived) continue;
    liabilities += loanSummary(loan, asOf).outstandingMinor;
  }
  return { assetsMinor: assets, liabilitiesMinor: liabilities, netMinor: assets - liabilities };
}

export function netWorthHistory(
  accounts: Account[],
  transactions: Transaction[],
  loans: Loan[],
  months = 12,
): NetWorthPoint[] {
  return lastNMonths(months).map((month) => {
    const end = endOfMonth(month);
    const values = netWorth(accounts, transactions, loans, end);
    return {
      month,
      assetsMinor: values.assetsMinor,
      liabilitiesMinor: values.liabilitiesMinor,
      netMinor: values.netMinor,
    };
  });
}

export function projectStats(
  project: Project,
  transactions: Transaction[],
  contributions: ProjectContribution[],
  targetBaseMinor?: number,
): ProjectStats {
  const projectTransactions = transactions.filter((transaction) => transaction.projectId === project.id);
  const categoryMap = new Map<string, number>();
  let spent = 0;
  for (const transaction of projectTransactions) {
    if (transaction.excludedFromReports) continue;
    if (transaction.type === 'expense') {
      spent += transaction.baseAmountMinor;
      for (const allocation of transactionAllocations(transaction)) {
        if (allocation.categoryId) {
          categoryMap.set(allocation.categoryId, (categoryMap.get(allocation.categoryId) ?? 0) + allocation.baseMinor);
        }
      }
    } else if (transaction.type === 'refund') {
      spent -= transaction.baseAmountMinor;
      if (transaction.categoryId) {
        categoryMap.set(
          transaction.categoryId,
          (categoryMap.get(transaction.categoryId) ?? 0) - transaction.baseAmountMinor,
        );
      }
    }
  }
  const contributed = contributions
    .filter((entry) => entry.projectId === project.id)
    .reduce((sum, entry) => sum + entry.baseAmountMinor, 0);
  const progressMinor = project.kind === 'savings' ? contributed : spent;
  const target = Math.max(0, targetBaseMinor ?? project.targetMinor);
  return {
    spentMinor: spent,
    contributedMinor: contributed,
    targetMinor: target,
    progressMinor,
    progressPercent: target > 0 ? clamp((progressMinor / target) * 100, 0, 1000) : progressMinor > 0 ? 100 : 0,
    remainingMinor: Math.max(0, target - progressMinor),
    needsMoreMinor: Math.max(0, target - progressMinor),
    categoryBreakdown: [...categoryMap.entries()]
      .map(([categoryId, amountMinor]) => ({ categoryId, amountMinor }))
      .filter((entry) => entry.amountMinor !== 0)
      .sort((a, b) => b.amountMinor - a.amountMinor),
    transactions: projectTransactions.sort((a, b) => b.date.localeCompare(a.date)),
  };
}

export function dailySpendingSeries(
  transactions: Transaction[],
  period: Period,
): { date: ISODate; amountMinor: number }[] {
  const map = new Map<string, number>();
  for (const transaction of transactions) {
    if (transaction.date < period.start || transaction.date > period.end) continue;
    if (transaction.excludedFromReports) continue;
    if (transaction.type === 'expense') {
      map.set(transaction.date, (map.get(transaction.date) ?? 0) + transaction.baseAmountMinor);
    } else if (transaction.type === 'refund') {
      map.set(transaction.date, (map.get(transaction.date) ?? 0) - transaction.baseAmountMinor);
    }
  }
  const result: { date: ISODate; amountMinor: number }[] = [];
  let cursor = period.start;
  let guard = 0;
  while (cursor <= period.end && guard < 1000) {
    result.push({ date: cursor, amountMinor: map.get(cursor) ?? 0 });
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return result;
}

export function spendingChange(current: MonthSummary, previous: MonthSummary): number | null {
  if (previous.netSpendMinor === 0) return null;
  return (current.netSpendMinor - previous.netSpendMinor) / previous.netSpendMinor;
}

export function unusualSpendingInsights(
  transactions: Transaction[],
  categories: Category[],
  month: MonthKey,
  referenceDate = todayISO(),
): { categoryId?: string; message: string }[] {
  const current = monthSummary(transactions, month, categories, { referenceDate });
  const insights: { categoryId?: string; message: string }[] = [];
  const previousMonths = [1, 2, 3].map((offset) => addMonthsToKey(month, -offset));
  const history = new Map<string, number[]>();
  for (const previousMonth of previousMonths) {
    const summary = monthSummary(transactions, previousMonth, categories, {
      referenceDate: endOfMonth(previousMonth),
    });
    for (const slice of summary.byCategory) {
      if (!slice.categoryId) continue;
      const list = history.get(slice.categoryId) ?? [];
      list.push(slice.amountMinor);
      history.set(slice.categoryId, list);
    }
  }
  for (const slice of current.byCategory) {
    if (!slice.categoryId || slice.amountMinor <= 0) continue;
    const values = history.get(slice.categoryId) ?? [];
    if (values.length < 2) continue;
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    if (average > 0 && slice.amountMinor > average * 1.5 && slice.amountMinor - average > 10_000) {
      insights.push({
        categoryId: slice.categoryId,
        message: `${slice.name} is ${Math.round(((slice.amountMinor / average) - 1) * 100)}% above the average of recent months (${formatMoney(average)}).`,
      });
    }
  }
  return insights.slice(0, 3);
}

export interface HealthScore {
  score: number;
  label: string;
  explanation: string;
}

export function healthScore(
  summary: MonthSummary,
  budget: BudgetStatus | undefined,
  netWorthMinor: number,
): HealthScore | null {
  if (summary.transactionCount < 5 || summary.incomeMinor <= 0) return null;
  const savingsComponent = summary.savingsRate === null
    ? 0
    : clamp(summary.savingsRate, 0, 0.5) / 0.5 * 45;
  const budgetComponent = budget
    ? clamp(1 - Math.max(summary.netSpendMinor - budget.limitMinor, 0) / Math.max(budget.limitMinor, 1), 0, 1) * 35
    : 20;
  const bufferComponent = netWorthMinor > 0 ? 20 : 5;
  const score = Math.round(clamp(savingsComponent + budgetComponent + bufferComponent, 0, 100));
  const label = score >= 80 ? 'Very solid' : score >= 60 ? 'Stable' : score >= 40 ? 'Watch closely' : 'Under pressure';
  const explanation = 'Based on savings rate, budget adherence and positive net worth. This is guidance, not financial advice.';
  return { score, label, explanation };
}

export function isEmptyMonth(summary: MonthSummary): boolean {
  return summary.transactionCount === 0 && summary.incomeMinor === 0 && summary.netSpendMinor === 0;
}

export function formatPeriod(period: Period): string {
  if (!period.end || !isValidISODate(period.end)) return formatDate(period.start);
  if (period.start === '1970-01-01') return `Until ${formatDate(period.end)}`;
  return `${formatDate(period.start)} – ${formatDate(period.end)}`;
}

export function sortedTransactions(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => {
    const dateCompare = b.date.localeCompare(a.date);
    if (dateCompare !== 0) return dateCompare;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function relevantTransactionsForMonth(transactions: Transaction[], month: MonthKey): Transaction[] {
  return transactions.filter((transaction) => transaction.month === month);
}

export function monthKeyOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

export function ensurePeriod(start: string, end: string): Period | null {
  if (!isValidISODate(start) || !isValidISODate(end) || start > end) return null;
  return { start, end };
}

export function budgetMonthPeriods(budgets: Budget[], count = 6, endMonth = currentMonth()): { month: MonthKey; limitMinor: number; spentMinor: number }[] {
  return lastNMonths(count, endMonth).map((month) => {
    const monthly = budgets.filter(
      (budget) => budget.period === 'month' && budget.month === month && budget.scope === 'overall',
    );
    return {
      month,
      limitMinor: monthly.reduce((sum, budget) => sum + budget.amountMinor, 0),
      spentMinor: 0,
    };
  });
}

export function startDateForMonth(month: MonthKey): ISODate {
  return startOfMonth(month);
}

export function dueRecurringForMonth(items: RecurringItem[], month: MonthKey): RecurringItem[] {
  const period = monthRange(month);
  return items.filter((item) => {
    if (!item.active) return false;
    return recurringOccurrencesBetween(item, period.start, period.end).length > 0;
  });
}
