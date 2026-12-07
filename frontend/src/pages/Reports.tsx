import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Lightbulb, Printer, X, Bookmark, BookmarkPlus, ChartPie } from 'lucide-react';
import { Link as RouterLink } from 'react-router-dom';
import { db } from '../db/db';
import type { SavedView } from '../types';
import { uid } from '../lib/actions';
import { addDays, addMonthsToKey, currentMonth, diffDays, formatDate, lastNMonths, monthLabel, monthOf, monthRange, todayISO } from '../lib/dates';
import { budgetStatus, budgetsForMonth, categorySlices, merchantRanking, monthlySeries, netWorth, netWorthHistory, unusualSpendingInsights } from '../lib/finance';
import { formatMoney, formatPercent, safeRatio } from '../lib/money';
import { downloadText, transactionsToCsv } from '../lib/csv';
import { DonutChart, IncomeExpenseBars, NetWorthChart, SpendingHeatmap } from '../components/charts';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Modal, PageHeader, ProgressBar, SectionCard } from '../components/ui';
import { COPY } from '../lib/copy';

type PeriodPreset = 'this-month' | 'last-month' | 'last-3' | 'year' | 'custom';
const PRESET_LABELS: Record<PeriodPreset, string> = {
  'this-month': 'This month',
  'last-month': 'Last month',
  'last-3': 'Last 3 months',
  year: 'This year',
  custom: 'Custom',
};

function periodForPreset(preset: PeriodPreset, customStart: string, customEnd: string) {
  const today = todayISO();
  if (preset === 'this-month') return monthRange(currentMonth());
  if (preset === 'last-month') return monthRange(addMonthsToKey(currentMonth(), -1));
  if (preset === 'last-3') return { start: `${addMonthsToKey(currentMonth(), -2)}-01`, end: today };
  if (preset === 'year') return { start: `${today.slice(0, 4)}-01-01`, end: today };
  return customStart && customEnd && customStart <= customEnd ? { start: customStart, end: customEnd } : monthRange(currentMonth());
}

export default function Reports() {
  const today = todayISO();
  const [preset, setPreset] = useState<PeriodPreset>('this-month');
  const [customStart, setCustomStart] = useState(`${today.slice(0, 4)}-01-01`);
  const [customEnd, setCustomEnd] = useState(today);
  const [accountFilter, setAccountFilter] = useState('');
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [savedViewName, setSavedViewName] = useState('');
  const [insightsOpen, setInsightsOpen] = useState(false);
  const { notify } = useToast();
  const savedViews = useLiveQuery(() => db.savedViews.where('scope').equals('reports').toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  const budgets = useLiveQuery(() => db.budgets.toArray(), []);
  const period = useMemo(() => periodForPreset(preset, customStart, customEnd), [preset, customStart, customEnd]);
  const dayCount = Math.max(1, diffDays(period.end, period.start) + 1);
  const previousPeriod = useMemo(() => {
    const previousEnd = addDays(period.start, -1);
    return { start: addDays(previousEnd, -(dayCount - 1)), end: previousEnd };
  }, [period.start, dayCount]);
  const scopedTransactions = useMemo(() => (transactions ?? []).filter(transaction => !accountFilter || transaction.accountId === accountFilter), [transactions, accountFilter]);
  const periodTransactions = useMemo(() => scopedTransactions.filter(transaction => transaction.date >= period.start && transaction.date <= period.end), [scopedTransactions, period]);
  const totals = useMemo(() => {
    let income = 0;
    let expenses = 0;
    let refunds = 0;
    let count = 0;
    for (const transaction of periodTransactions) {
      if (transaction.excludedFromReports) continue;
      if (transaction.type === 'expense') { expenses += transaction.baseAmountMinor; count += 1; }
      else if (transaction.type === 'refund') { refunds += transaction.baseAmountMinor; count += 1; }
      else if (transaction.type === 'income') { income += transaction.baseAmountMinor; count += 1; }
    }
    const netSpend = expenses - refunds;
    return { income, expenses, refunds, netSpend, savings: income - netSpend, savingsRate: income > 0 ? (income - netSpend) / income : null, count };
  }, [periodTransactions]);

  const slices = useMemo(() => categorySlices(scopedTransactions, categories ?? [], period), [scopedTransactions, categories, period]);
  const previousSlices = useMemo(() => categorySlices(scopedTransactions, categories ?? [], previousPeriod), [scopedTransactions, categories, previousPeriod]);
  const merchants = useMemo(() => merchantRanking(scopedTransactions, period, 10), [scopedTransactions, period]);
  const projectRanking = useMemo(() => {
    const totals = new Map<string, number>();
    for (const transaction of periodTransactions) {
      if (transaction.excludedFromReports || !transaction.projectId) continue;
      if (transaction.type === 'expense') totals.set(transaction.projectId, (totals.get(transaction.projectId) ?? 0) + transaction.baseAmountMinor);
      else if (transaction.type === 'refund') totals.set(transaction.projectId, (totals.get(transaction.projectId) ?? 0) - transaction.baseAmountMinor);
    }
    return (projects ?? []).map(project => ({ project, amountMinor: totals.get(project.id) ?? 0 })).filter(entry => entry.amountMinor !== 0).sort((a, b) => b.amountMinor - a.amountMinor);
  }, [periodTransactions, projects]);
  const budgetMonth = useMemo(() => { const month = monthOf(period.start); const range = monthRange(month); return period.start === range.start && period.end === range.end ? month : null; }, [period]);
  const budgetChecks = useMemo(() => { if (!budgets || !transactions || !budgetMonth) return []; return budgetsForMonth(budgets, budgetMonth).map(budget => budgetStatus(budget, budgets, transactions)).sort((a, b) => b.percent - a.percent).slice(0, 6); }, [budgets, transactions, budgetMonth]);
  const series = useMemo(() => monthlySeries(scopedTransactions, categories ?? [], 6), [scopedTransactions, categories]);
  const wealth = useMemo(() => accounts && loans ? netWorth(accounts, transactions ?? [], loans, todayISO()) : null, [accounts, transactions, loans]);
  const wealthHistory = useMemo(() => accounts && loans ? netWorthHistory(accounts, transactions ?? [], loans, 12) : [], [accounts, transactions, loans]);
  const insights = useMemo(() => categories ? unusualSpendingInsights(scopedTransactions, categories, monthOf(period.end), period.end) : [], [scopedTransactions, categories, period.end]);
  const previousSlicesMap = new Map(previousSlices.map(slice => [slice.categoryId ?? 'none', slice.amountMinor]));
  const topSlices = slices.filter(slice => slice.amountMinor > 0).slice(0, 8);
  const leftOver = totals.income - totals.netSpend;
  const savingsRate = totals.income > 0 ? leftOver / totals.income : 0;
  const netCashFlowSeries = useMemo(() => {
    const months = lastNMonths(6, currentMonth());
    return months.map(key => {
      const range = monthRange(key);
      let income = 0, netSpend = 0;
      for (const transaction of (transactions ?? [])) {
        if (transaction.excludedFromReports) continue;
        if (transaction.date < range.start || transaction.date > range.end) continue;
        if (transaction.type === 'income') income += transaction.baseAmountMinor;
        else if (transaction.type === 'expense') netSpend += transaction.baseAmountMinor;
        else if (transaction.type === 'refund') netSpend -= transaction.baseAmountMinor;
      }
      return { month: key, netCashFlow: income - netSpend, income, netSpend };
    });
  }, [transactions]);

  function exportReport() {
    if (!transactions || !categories || !accounts) return;
    const lines: string[][] = [["DeAl report"], ["Period", `${formatDate(period.start)} to ${formatDate(period.end)}`], ["Account", accountFilter ? accounts.find(account => account.id === accountFilter)?.name ?? '' : "All accounts"], [], ["Metric", "Amount in EUR"], ["Income", (totals.income / 100).toFixed(2)], ["Expenses", (totals.expenses / 100).toFixed(2)], ["Refunds", (totals.refunds / 100).toFixed(2)], ["Net spending", (totals.netSpend / 100).toFixed(2)], ["Savings", (totals.savings / 100).toFixed(2)]];
    const csv = `\uFEFF${lines.map(row => row.map(cell => `"${cell.replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
    downloadText(csv, `deal-report-${period.start}-${period.end}.csv`, 'text/csv;charset=utf-8');
  }
  function exportTransactions() {
    if (!transactions || !categories || !accounts || !projects) return;
    downloadText(transactionsToCsv(periodTransactions, categories, accounts, projects), `deal-report-transactions-${period.start}-${period.end}.csv`, 'text/csv;charset=utf-8');
  }
  async function saveReportView() {
    const name = savedViewName.trim(); if (!name) return;
    await db.savedViews.add({ id: uid(), scope: 'reports', name, query: { preset, customStart, customEnd, account: accountFilter }, createdAt: new Date().toISOString() });
    setSavedViewName(''); setSaveViewOpen(false); notify(`Saved report view "${name}".`);
  }
  function applyReportView(view: SavedView) {
    const nextPreset = view.query.preset; if (['this-month','last-month','last-3','year','custom'].includes(nextPreset)) setPreset(nextPreset as typeof preset);
    setCustomStart(view.query.customStart ?? customStart); setCustomEnd(view.query.customEnd ?? customEnd); setAccountFilter(view.query.account ?? '');
  }
  async function deleteReportView(view: SavedView) { if (!window.confirm(`Delete saved report view "${view.name}"?`)) return; await db.savedViews.delete(view.id); }

  if (!transactions || !categories || !accounts || !loans || !projects || !budgets) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  const hasData = totals.count > 0;

  return (
    <div className="page reports-page">
      <PageHeader title={COPY.reports.title} subtitle={`${period.start} – ${period.end} · ${dayCount} days`} actions={
        <>
          <button type="button" className="button button-secondary no-print" onClick={exportReport}><Download size={16} /> Report</button>
          <button type="button" className="button button-secondary no-print" onClick={() => window.print()}><Printer size={16} /> Print</button>
        </>
      } />

      <section className="report-period no-print">
        <div className="period-pill">
          {[
            { value: 'this-month', label: PRESET_LABELS['this-month'] },
            { value: 'last-month', label: PRESET_LABELS['last-month'] },
            { value: 'last-3', label: PRESET_LABELS['last-3'] },
            { value: 'year', label: PRESET_LABELS['year'] },
            { value: 'custom', label: PRESET_LABELS['custom'] },
          ].map(option => <button key={option.value} type="button" className={`period-option ${preset === option.value ? 'active' : ''}`} onClick={() => { setPreset(option.value as PeriodPreset); }}>{option.label}</button>)}
          {preset === 'custom' ? <span className="period-dot" aria-label="Custom period active" /> : null}
        </div>
        <div className="report-filter-row">
          <div className="field field-inline">
            <label htmlFor="report-account">Account</label>
            <select id="report-account" value={accountFilter} onChange={event => setAccountFilter(event.target.value)}>
              <option value="">All accounts</option>
              {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </div>
          {preset === 'custom' ? <div className="inline-fields">
              <input type="date" aria-label="Report from" value={customStart} onChange={event => setCustomStart(event.target.value)} />
              <input type="date" aria-label="Report to" value={customEnd} onChange={event => setCustomEnd(event.target.value)} />
            </div> : <span className="report-period-label">{formatDate(period.start)} – {formatDate(period.end)} · {dayCount} days</span>}
          <button type="button" className="button button-ghost button-small" onClick={() => setSaveViewOpen(true)}><BookmarkPlus size={15} /> Save view</button>
        </div>
      </section>

      {(savedViews ?? []).length > 0 ? <div className="saved-view-bar no-print" aria-label="Saved report views">
          <span className="saved-view-label"><Bookmark size={14} /> Saved views</span>
          {(savedViews ?? []).map(view => <span className="saved-view-chip" key={view.id}>
              <button type="button" onClick={() => applyReportView(view)}>{view.name}</button>
              <button type="button" className="saved-view-remove" aria-label={`Delete saved view ${view.name}`} onClick={() => void deleteReportView(view)}><X size={11} /></button>
            </span>)}
        </div> : null}

      {!hasData ? <SectionCard>
          <EmptyState icon={<ChartPie size={26} />} title="No data in the selected period" text="Choose another period or add transactions to see reports." action={<RouterLink to="/transactions" className="button button-primary">Go to transactions</RouterLink>} />
        </SectionCard> : <>
          <section className="report-cashflow no-print">
            <div className="cashflow-card">
              <div className="cashflow-row">
                <span className="cashflow-label">{COPY.reports.income}</span>
                <span className="cashflow-value positive">+{formatMoney(totals.income)}</span>
              </div>
              <div className="cashflow-row">
                <span className="cashflow-label">{COPY.reports.expenses}</span>
                <span className="cashflow-value negative">−{formatMoney(totals.netSpend)}</span>
              </div>
              <div className="cashflow-row cashflow-divider">
                <span className="cashflow-label">{COPY.reports.leftOver}</span>
                <span className={`cashflow-value ${leftOver >= 0 ? 'positive' : 'negative'}`}>{leftOver >= 0 ? '+' : ''}{formatMoney(leftOver)}</span>
              </div>
              {totals.income > 0 && <div className="cashflow-row cashflow-savings">
                  <span className="cashflow-label">{COPY.reports.savingsRate}</span>
                  <span className="savings-rate-pill">{formatPercent(savingsRate * 100)}</span>
                </div>}
            </div>
            <div className="insights-row">
              <span className="insights-count-badge">{insights.length} {insights.length === 1 ? 'insight' : 'insights'}</span>
              <button type="button" className="text-button" onClick={() => setInsightsOpen(true)}>View insights</button>
            </div>
          </section>

          <SectionCard title={COPY.reports.netCashFlow} subtitle="Last 6 months">
            <div className="net-cashflow-chart">
              {netCashFlowSeries.map(item => <div className={`net-cashflow-column ${item.netCashFlow >= 0 ? 'positive' : 'negative'}`} key={item.month}>
                  <div className="net-cashflow-bar-wrapper">
                    <div className={`net-cashflow-bar ${item.netCashFlow >= 0 ? 'positive' : 'negative'}`} style={{ height: `${Math.min(100, Math.max(2, Math.abs(item.netCashFlow) / (Math.max(1, ...netCashFlowSeries.map(m => Math.abs(m.netCashFlow)))) * 100))}%` }} />
                  </div>
                  <span className="net-cashflow-zero" />
                  <small>{monthLabel(item.month, true)}</small>
                </div>)}
            </div>
          </SectionCard>

          <div className="report-grid">
            <SectionCard title={COPY.reports.byCategory} subtitle={`${topSlices.length} categories with spending`}>
              <div className="category-breakdown">
                <DonutChart slices={topSlices} centerLabel="Expenses" />
                <div className="category-list">
                  {topSlices.map(slice => {
                    const previous = previousSlicesMap.get(slice.categoryId ?? 'none') ?? 0;
                    const change = previous > 0 ? (slice.amountMinor - previous) / previous : null;
                    const row = <>
                      <span className="category-tag"><i style={{ background: slice.color }} aria-hidden="true" />{slice.name}</span>
                      <div className="category-list-values">
                        <strong>{formatMoney(slice.amountMinor)}</strong>
                        <small>{formatPercent(slice.share * 100, 0)}{change !== null ? <span className={change > 0 ? 'text-negative' : 'text-positive'}> · {change > 0 ? '+' : ''}{formatPercent(change * 100, 0)}</span> : null}</small>
                      </div>
                    </>;
                    return slice.categoryId ? <RouterLink className="category-list-row drill-row" key={slice.categoryId} to={`/transactions?from=${period.start}&to=${period.end}&type=expense&category=${slice.categoryId}${accountFilter ? `&account=${accountFilter}` : ''}`} title={`View ${slice.name} transactions`}>{row}</RouterLink> : <div className="category-list-row" key="uncategorized">{row}</div>;
                  })}
                </div>
              </div>
            </SectionCard>
          </div>

          <SectionCard title={COPY.reports.cashFlow} subtitle="Monthly cash flow over the last six months">
            <IncomeExpenseBars data={series} />
          </SectionCard>

          <div className="report-grid">
            <SectionCard title="Top merchants" subtitle="By net spending in the period">
              {merchants.length === 0 ? <p className="inline-empty">No merchant data available.</p> : <div className="simple-bars">
                  {merchants.map(merchant => <RouterLink className="simple-bar-row drill-row" key={merchant.merchant} to={`/transactions?from=${period.start}&to=${period.end}&type=expense&q=${encodeURIComponent(merchant.merchant)}${accountFilter ? `&account=${accountFilter}` : ''}`} title={`View transactions at ${merchant.merchant}`}>
                      <div className="simple-bar-head"><span>{merchant.merchant}</span><strong>{formatMoney(merchant.amountMinor)}</strong></div>
                      <ProgressBar value={safeRatio(merchant.amountMinor, merchants[0]?.amountMinor ?? 1) * 100} />
                      <small className="muted">{merchant.count} transaction(s)</small>
                    </RouterLink>)}
                </div>}
            </SectionCard>

            <SectionCard title="Spending heatmap" subtitle="Daily spending intensity for the period">
              <SpendingHeatmap data={lastNMonths(Math.max(1, Math.min(6, Math.ceil(diffDays(period.end, period.start) / 7))), monthOf(period.end)).flatMap(month => { const range = monthRange(month); return Array.from({ length: diffDays(range.end, range.start) + 1 }, (_value, index) => { const date = addDays(range.start, index); if (date < period.start || date > period.end) return null; let amount = 0; for (const transaction of periodTransactions) { if (transaction.date !== date || transaction.excludedFromReports) continue; if (transaction.type === 'expense') amount += transaction.baseAmountMinor; else if (transaction.type === 'refund') amount -= transaction.baseAmountMinor; } return { date, amountMinor: amount }; }).filter((entry): entry is { date: string; amountMinor: number } => entry !== null); }) } weeks={Math.min(20, Math.max(4, Math.ceil(diffDays(period.end, period.start) / 7)))} />
              <p className="field-hint">Darker cells mean higher net spending that day. Refunds reduce the daily value.</p>
            </SectionCard>
          </div>

          <div className="report-grid">
            <SectionCard title="Project spending" subtitle="Net project-linked spending in this period">
              {projectRanking.length === 0 ? <p className="inline-empty">No project-linked spending in this period.</p> : <div className="simple-bars">
                  {projectRanking.map(({ project, amountMinor }) => <RouterLink className="simple-bar-row drill-row" key={project.id} to={`/projects/${project.id}`} title={`Open ${project.name}`}>
                      <div className="simple-bar-head"><span>{project.name}</span><strong>{formatMoney(amountMinor)}</strong></div>
                      <ProgressBar value={project.targetMinor > 0 ? Math.min(100, Math.max(0, amountMinor / project.targetMinor * 100)) : 0} />
                      <small className="muted">{project.kind === 'savings' ? 'Savings goal' : 'Expense project'}{project.targetMinor > 0 ? ` · target ${formatMoney(project.targetMinor)}` : ''}</small>
                    </RouterLink>)}
                </div>}
            </SectionCard>

            <SectionCard title="Budget check" subtitle={budgetMonth ? `Category budgets for ${monthLabel(budgetMonth)}` : 'Available for a single full month'}>
              {!budgetMonth ? <p className="inline-empty">Choose This month, Last month or a full custom month to compare budgets.</p> : budgetChecks.length === 0 ? <p className="inline-empty">No monthly budgets for {monthLabel(budgetMonth)}. <RouterLink to="/budgets" className="text-button">Create a budget</RouterLink></p> : <div className="simple-bars">
                  {budgetChecks.map(status => {
                    const category = categories.find(entry => entry.id === status.budget.categoryId);
                    return <div className="simple-bar-row" key={status.budget.id}>
                        <div className="simple-bar-head"><span>{category?.name ?? 'Uncategorized'}</span><strong>{formatMoney(status.spentMinor)} / {formatMoney(status.limitMinor)}</strong></div>
                        <ProgressBar value={Math.min(100, status.percent)} />
                        <div className="inline-status-row">
                          <Badge tone={status.isOver ? 'danger' : status.isNearLimit ? 'warning' : 'success'}>{status.isOver ? 'Over budget' : status.isNearLimit ? 'Near limit' : 'On track'}</Badge>
                          <small className={status.isOver ? 'text-negative' : 'muted'}>{status.isOver ? `${formatMoney(Math.abs(status.remainingMinor))} over` : `${formatMoney(status.remainingMinor)} left`}</small>
                        </div>
                      </div>;
                  })}
                </div>}
            </SectionCard>
          </div>

          <div className="report-grid">
            <SectionCard title="Net worth" subtitle="Accounts minus loans, last 12 months">
              {wealth ? <>
                  <div className="networth-headline">
                    <div><span>Current</span><strong>{formatMoney(wealth.netMinor)}</strong></div>
                    <div><span>Total assets</span><strong>{formatMoney(wealth.assetsMinor)}</strong></div>
                    <div><span>Liabilities</span><strong className="text-negative">{formatMoney(wealth.liabilitiesMinor)}</strong></div>
                  </div>
                  <NetWorthChart data={wealthHistory} />
                </> : null}
            </SectionCard>
          </div>

          <SectionCard title="Insights" subtitle={`${insights.length} ${insights.length === 1 ? 'insight' : 'insights'} detected`} action={<button type="button" className="button button-secondary button-small" onClick={() => setInsightsOpen(true)}>View all</button>}>
            <ul className="insight-list">
              {insights.slice(0, 5).map(insight => <li key={insight.message}><Lightbulb size={17} /><span>{insight.message}</span></li>)}
              {insights.length > 5 && <li className="insight-more"><button type="button" className="text-button" onClick={() => setInsightsOpen(true)}>+{insights.length - 5} more insights</button></li>}
            </ul>
          </SectionCard>

          <SectionCard title="Export all transactions" subtitle="CSV for Excel, Numbers or your tax records">
            <div className="report-export">
              <div><strong>{periodTransactions.length} transactions</strong><p className="field-hint">Includes every transaction in the period, including transfers and excluded entries.</p></div>
              <button type="button" className="button button-secondary" onClick={exportTransactions}><Download size={16} /> Transactions as CSV</button>
            </div>
          </SectionCard>

          <div className="report-footnote">
            <Badge tone="neutral">Not financial advice</Badge>
            <span>All figures are for guidance only. Tax reports are not a substitute for professional tax advice.</span>
          </div>
        </>}
      <Modal open={saveViewOpen} onClose={() => setSaveViewOpen(false)} title="Save report view" size="sm" footer={<><button type="button" className="button button-secondary" onClick={() => setSaveViewOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={() => void saveReportView()} disabled={!savedViewName.trim()}>Save view</button></>}>
        <label className="field"><span>View name</span><input value={savedViewName} onChange={event => setSavedViewName(event.target.value)} placeholder="e.g. Last 3 months, main account" autoFocus onKeyDown={event => { if (event.key === 'Enter') void saveReportView(); }} /></label>
        <p className="field-hint">Saves this period and account filter locally. No transaction data is changed.</p>
      </Modal>
      <Modal open={insightsOpen} onClose={() => setInsightsOpen(false)} title="Insights" size="lg">
        <ul className="insight-list full">
          {insights.length === 0 ? <p className="inline-empty">No insights for this period.</p> : insights.map(insight => <li key={insight.message}><Lightbulb size={17} /><div><strong>{insight.message}</strong><p className="field-hint">This insight was generated by comparing your spending patterns to the prior period.</p></div></li>)}
        </ul>
      </Modal>
    </div>
  );
}