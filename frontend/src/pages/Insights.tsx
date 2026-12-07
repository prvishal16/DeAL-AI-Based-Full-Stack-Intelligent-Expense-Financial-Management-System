import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Lightbulb, PiggyBank, Sparkles, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { db } from '../db/db';
import { addMonthsToKey, currentMonth, lastNMonths, monthLabel, monthRange } from '../lib/dates';
import { formatMoney, formatPercent } from '../lib/money';
import {
  budgetStatus,
  budgetsForMonth,
  healthScore,
  merchantRanking,
  monthSummary,
  netWorth,
  recurringMonthlyEquivalent,
  spendingChange,
  unusualSpendingInsights,
} from '../lib/finance';
import { DonutChart, IncomeExpenseBars } from '../components/charts';
import { Badge, EmptyState, PageHeader, SectionCard } from '../components/ui';

export default function Insights() {
  const [month, setMonth] = useState(currentMonth());
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const budgets = useLiveQuery(() => db.budgets.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);

  const summary = useMemo(() => monthSummary(transactions ?? [], month, categories ?? []), [transactions, month, categories]);
  const previousMonth = addMonthsToKey(month, -1);
  const previous = useMemo(() => monthSummary(transactions ?? [], previousMonth, categories ?? []), [transactions, previousMonth, categories]);
  const change = spendingChange(summary, previous);
  const months = useMemo(() => lastNMonths(6, month).map(key => {
    const value = monthSummary(transactions ?? [], key, categories ?? [], { referenceDate: `${key}-${monthRange(key).end.slice(8, 10)}` });
    return { month: key, incomeMinor: value.incomeMinor, netSpendMinor: value.netSpendMinor };
  }), [transactions, categories, month]);
  const insights = useMemo(() => unusualSpendingInsights(transactions ?? [], categories ?? [], month), [transactions, categories, month]);
  const merchantRows = useMemo(() => {
    const range = monthRange(month);
    return merchantRanking(transactions ?? [], range, 6);
  }, [transactions, month]);
  const overallBudget = useMemo(() => budgetsForMonth(budgets ?? [], month).find(budget => budget.scope === 'overall'), [budgets, month]);
  const budget = useMemo(() => overallBudget ? budgetStatus(overallBudget, budgets ?? [], transactions ?? []) : undefined, [overallBudget, budgets, transactions]);
  const worth = useMemo(() => netWorth(accounts ?? [], transactions ?? [], loans ?? []), [accounts, transactions, loans]);
  const health = healthScore(summary, budget, worth.netMinor);
  const monthlyCommitment = useMemo(() => (recurring ?? [])
    .filter(item => item.active && item.kind !== 'income')
    .reduce((sum, item) => sum + recurringMonthlyEquivalent(item), 0), [recurring]);
  const commitmentShare = summary.incomeMinor > 0 ? monthlyCommitment / summary.incomeMinor : null;
  const previousByCategory = new Map(previous.byCategory.map(slice => [slice.categoryId ?? '__none__', slice.amountMinor]));
  const categoryChanges = summary.byCategory
    .map(slice => {
      const previousAmount = previousByCategory.get(slice.categoryId ?? '__none__') ?? 0;
      return {
        ...slice,
        previousAmount,
        difference: slice.amountMinor - previousAmount,
        change: previousAmount > 0 ? (slice.amountMinor - previousAmount) / previousAmount : null,
      };
    })
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference))
    .slice(0, 8);

  return <div className="page">
    <PageHeader
      title="Insights"
      subtitle="Signals from your own records: changes, unusual spending, commitments and savings momentum."
      actions={<label className="field-inline month-picker"><span>Month</span><select value={month} onChange={event => setMonth(event.target.value)}>{lastNMonths(18).reverse().map(key => <option key={key} value={key}>{monthLabel(key)}</option>)}</select></label>}
    />

    <div className="insight-grid">
      <article className={`insight-card ${change !== null && change > 0 ? 'tone-warning' : 'tone-positive'}`}>
        <span className="insight-icon">{change !== null && change > 0 ? <TrendingUp size={20} /> : <TrendingDown size={20} />}</span>
        <small>Spending change</small>
        <strong>{change === null ? 'No comparison' : formatPercent(change * 100)}</strong>
        <p>{change === null ? 'There was no spending in the previous month to compare.' : change > 0 ? `You spent ${formatMoney(summary.netSpendMinor - previous.netSpendMinor)} more than in ${monthLabel(previousMonth, true)}.` : `You spent ${formatMoney(previous.netSpendMinor - summary.netSpendMinor)} less than in ${monthLabel(previousMonth, true)}.`}</p>
      </article>
      <article className="insight-card">
        <span className="insight-icon"><PiggyBank size={20} /></span>
        <small>Savings rate</small>
        <strong>{summary.savingsRate === null ? '–' : formatPercent(summary.savingsRate * 100)}</strong>
        <p>{formatMoney(summary.savingsMinor)} left after income and net spending this month.</p>
      </article>
      <article className="insight-card">
        <span className="insight-icon"><Wallet size={20} /></span>
        <small>Fixed commitments</small>
        <strong>{formatMoney(monthlyCommitment)}</strong>
        <p>{commitmentShare === null ? 'Add income to see the share of monthly income.' : `${formatPercent(commitmentShare * 100)} of this month's income is committed to recurring costs.`}</p>
      </article>
      <article className={`insight-card ${budget?.isOver ? 'tone-danger' : budget?.isNearLimit ? 'tone-warning' : 'tone-positive'}`}>
        <span className="insight-icon"><Sparkles size={20} /></span>
        <small>Health score</small>
        <strong>{health ? `${health.score} / 100` : 'Not enough data'}</strong>
        <p>{health ? `${health.label}. ${health.explanation}` : 'At least five transactions and some income are needed this month.'}</p>
      </article>
    </div>

    {insights.length > 0 ? <div className="alert alert-warning insight-alerts" role="status">
      <Lightbulb size={18} />
      <div><strong>Worth a look</strong><ul>{insights.map(insight => <li key={insight.categoryId ?? insight.message}>{insight.message}</li>)}</ul></div>
    </div> : null}

    <div className="reports-grid insight-main-grid">
      <SectionCard title="Where the money went" subtitle={monthLabel(month)}>
        {summary.byCategory.length > 0 ? <div className="donut-layout">
          <DonutChart slices={summary.byCategory} centerLabel="Net spend" />
          <div className="donut-legend">
            {summary.byCategory.slice(0, 7).map(slice => <div className="legend-row" key={slice.categoryId ?? slice.name}><span className="legend-swatch" style={{ background: slice.color }} /><span>{slice.name}</span><strong>{formatMoney(slice.amountMinor)}</strong><small>{formatPercent(slice.share * 100)}</small></div>)}
          </div>
        </div> : <EmptyState icon={<PiggyBank size={22} />} title="No spending this month" text="Expenses and refunds appear here as soon as they are recorded." />}
      </SectionCard>

      <SectionCard title="What changed" subtitle="Largest category movements versus the previous month">
        {categoryChanges.length > 0 ? <div className="stack-list">
          {categoryChanges.map(slice => <div className="stack-row" key={slice.categoryId ?? slice.name}>
            <span className="legend-swatch" style={{ background: slice.color }} />
            <div><strong>{slice.name}</strong><small>Previous month {formatMoney(slice.previousAmount)}</small></div>
            <span className={slice.difference > 0 ? 'text-negative' : 'text-positive'}>{slice.difference > 0 ? '+' : ''}{formatMoney(slice.difference)}</span>
            {slice.change === null ? <Badge tone="neutral">New</Badge> : <Badge tone={slice.change > 0 ? 'warning' : 'success'}>{formatPercent(slice.change * 100)}</Badge>}
          </div>)}
        </div> : <EmptyState icon={<ArrowUpRight size={22} />} title="Nothing to compare yet" text="Add transactions in two months to see category movements." />}
      </SectionCard>
    </div>

    <SectionCard title="Six-month rhythm" subtitle="Income and net spending">
      <IncomeExpenseBars data={months} />
    </SectionCard>

    <div className="reports-grid">
      <SectionCard title="Top merchants" subtitle={monthLabel(month)}>
        {merchantRows.length > 0 ? <div className="stack-list">{merchantRows.map(row => <div className="stack-row" key={row.merchant}><div><strong>{row.merchant}</strong><small>{row.count} expense(s)</small></div><strong>{formatMoney(row.amountMinor)}</strong></div>)}</div> : <p className="inline-empty">No merchant spending this month.</p>}
      </SectionCard>
      <SectionCard title="Monthly baseline" subtitle="Useful context for next month">
        <div className="metric-list">
          <div><span>Average daily spend</span><strong>{formatMoney(summary.averageDailySpendMinor)}</strong></div>
          <div><span>Projected month-end spend</span><strong>{formatMoney(summary.projectedSpendMinor)}</strong></div>
          <div><span>Income</span><strong className="text-positive">{formatMoney(summary.incomeMinor)}</strong></div>
          <div><span>Net spending</span><strong>{formatMoney(summary.netSpendMinor)}</strong></div>
          <div><span>Budget remaining</span><strong className={budget?.isOver ? 'text-negative' : ''}>{budget ? formatMoney(budget.remainingMinor) : 'No overall budget'}</strong></div>
        </div>
        {budget?.isOver ? <div className="inline-warning"><AlertTriangle size={15} /> The overall budget is exceeded by {formatMoney(-budget.remainingMinor)}.</div> : null}
        <div className="insight-footer-links"><ArrowDownRight size={14} /> Insights use only local transaction data.</div>
      </SectionCard>
    </div>
  </div>;
}
