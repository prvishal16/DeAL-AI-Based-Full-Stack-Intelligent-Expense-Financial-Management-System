import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownRight, ArrowUpRight, CalendarDays, Camera, ChevronLeft, ChevronRight, CreditCard, FileUp, Gauge, PiggyBank, Plus, ReceiptText, Repeat, ShieldAlert, Target, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { db } from '../db/db';
import { useSettings } from '../hooks/useSettings';
import { useQuickAdd } from '../components/QuickAdd';
import { Badge, EmptyState, ProgressBar, SectionCard, StatCard } from '../components/ui';
import { DonutChart, IncomeExpenseBars } from '../components/charts';
import { addMonthsToKey, currentMonth, formatDate, formatDuration, monthLabel, monthRange, todayISO } from '../lib/dates';
import { DATE_LOCALE } from '../lib/constants';
import { budgetStatus, budgetsForMonth, formatPeriod, healthScore, loanSummary, monthSummary, monthlySeries, netWorth, projectStats, safeToSpend, spendingChange, upcomingRecurring } from '../lib/finance';
import { formatMoney, formatPercent } from '../lib/money';
import { backupReminderDue } from '../lib/backup';
function backupAgoLabel(iso: string | undefined): string {
  if (!iso) return "No backup yet";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Backed up today";
  return `Last backed up ${days} day${days === 1 ? '' : 's'} ago`;
}
export default function Dashboard() {
  const today = todayISO();
  const [month, setMonth] = useState(currentMonth());
  const [backupDismissed, setBackupDismissed] = useState(false);
  const {
    settings,
    update
  } = useSettings();
  const {
    open: openQuickAdd
  } = useQuickAdd();
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const budgets = useLiveQuery(() => db.budgets.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  const contributions = useLiveQuery(() => db.contributions.toArray(), []);
  const summary = useMemo(() => transactions && categories ? monthSummary(transactions, month, categories) : null, [transactions, categories, month]);
  const previousSummary = useMemo(() => {
    if (!transactions || !categories) return null;
    return monthSummary(transactions, addMonthsToKey(month, -1), categories);
  }, [transactions, categories, month]);
  const series = useMemo(() => transactions && categories ? monthlySeries(transactions, categories, 6, month) : [], [transactions, categories, month]);
  if (!transactions || !categories || !accounts || !budgets || !recurring || !loans || !projects || !contributions || !summary) {
    return <div className="page-loading" aria-live="polite">
        <div className="skeleton skeleton-hero" />
        <div className="skeleton-grid">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      </div>;
  }
  const overallBudget = budgetsForMonth(budgets, month).find(budget => budget.scope === 'overall');
  const status = overallBudget ? budgetStatus(overallBudget, budgets, transactions) : undefined;
  const wealth = netWorth(accounts, transactions, loans, today);
  const health = healthScore(summary, status, wealth.netMinor);
  const safe = safeToSpend(overallBudget, budgets, transactions, recurring, today);
  const upcoming = upcomingRecurring(recurring, today, 30).slice(0, 5);
  const activeLoans = loans.filter(loan => !loan.archived);
  const loanOutstanding = activeLoans.reduce((sum, loan) => sum + loanSummary(loan, today).outstandingMinor, 0);
  const loanMonthly = activeLoans.reduce((sum, loan) => sum + loanSummary(loan, today).monthlyPaymentMinor, 0);
  const activeProjects = projects.filter(project => project.status === 'active').slice(0, 4);
  const latest = [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const incomeRange = monthRange(month);
  const incomeEntryCount = transactions.filter(transaction => transaction.type === 'income' && !transaction.excludedFromReports && (transaction.month === month || (transaction.date >= incomeRange.start && transaction.date <= incomeRange.end))).length;
  const change = previousSummary ? spendingChange(summary, previousSummary) : null;
  const backupDue = backupReminderDue(settings, transactions.length > 0) && !backupDismissed;
  const positiveCategories = summary.byCategory.filter(slice => slice.amountMinor > 0);
  const hasData = transactions.length > 0;
  const monthlyCommitments = recurring.filter(item => item.active && item.kind !== 'income').reduce((sum, item) => {
    const monthly = item.frequency === 'weekly' ? item.baseAmountMinor * 52 / 12 : item.frequency === 'quarterly' ? item.baseAmountMinor / 3 : item.frequency === 'yearly' ? item.baseAmountMinor / 12 : item.baseAmountMinor;
    return sum + Math.round(monthly / Math.max(1, item.interval));
  }, 0);
  const unbudgeted = !overallBudget;
  const categoryName = (id?: string) => categories.find(category => category.id === id)?.name ?? "Without category";
  return <div className="page dashboard-page">
      <div className="dashboard-heading">
        <div>
          <p className="eyebrow">{new Intl.DateTimeFormat(DATE_LOCALE, {
            weekday: 'long',
            day: '2-digit',
            month: 'long'
          }).format(new Date())}</p>
          <h1>Good day{settings.displayName ? `, ${settings.displayName}` : ''}</h1>
          <p className="page-subtitle">Your local financial picture for Germany. All totals in euro; original currencies stay intact.</p>
        </div>
        <div className="month-switcher" aria-label="Select month">
          <button type="button" className="icon-button" aria-label="Previous month" onClick={() => setMonth(addMonthsToKey(month, -1))}>
            <ChevronLeft size={18} />
          </button>
          <span>{monthLabel(month)}</span>
          <button type="button" className="icon-button" aria-label="Next month" onClick={() => setMonth(addMonthsToKey(month, 1))}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      {!settings.onboarded ? <section className="onboarding-card" aria-labelledby="onboarding-title">
          <div>
            <span className="eyebrow">Welcome</span>
                <h2 id="onboarding-title">Set up DeAl in three steps</h2>
            <p>Your data stays in this browser only. No account, no server, no ads.</p>
          </div>
          <ol className="setup-list">
            <li className={hasData ? 'done' : ''}><span>1</span> Add your first transaction or receipt</li>
            <li className={budgets.length > 0 ? 'done' : ''}><span>2</span> Set monthly budget</li>
            <li className={Boolean(settings.lastBackupAt) ? 'done' : ''}><span>3</span> Download backup</li>
          </ol>
          <div className="setup-actions">
            <Link to="/settings" className="button button-secondary button-small">Open settings</Link>
            <button type="button" className="button button-primary button-small" onClick={() => void update({
          onboarded: true
        })}>
              Hide setup
            </button>
          </div>
        </section> : null}

      {backupDue ? <div className="backup-banner" role="status">
          <ShieldAlert size={20} aria-hidden="true" />
          <div>
            <strong>Backup recommended</strong>
            <p>{backupAgoLabel(settings.lastBackupAt)}. Local browser data can be lost if you clear your browsing data.</p>
          </div>
          <div className="backup-actions">
            <Link to="/settings" className="button button-secondary button-small">Back up now</Link>
            <button type="button" className="icon-button" aria-label="Dismiss backup reminder" onClick={() => setBackupDismissed(true)}>
              <ChevronRight size={16} />
            </button>
          </div>
        </div> : null}

      <div className="dashboard-grid">
        <section className="hero-card">
          <div className="hero-top">
            <div>
              <span className="eyebrow">Expenses this month</span>
              <div className="hero-amount">{formatMoney(summary.netSpendMinor)}</div>
              <div className="hero-meta">
                {previousSummary && previousSummary.netSpendMinor > 0 && change !== null ? <span className={change <= 0 ? 'trend positive' : 'trend negative'}>
                    {change <= 0 ? <ArrowDownRight size={15} /> : <ArrowUpRight size={15} />}
                    {formatPercent(Math.abs(change) * 100)} vs. last month
                  </span> : <span className="muted">No comparison with last month yet</span>}
                <span className="muted">Avg {formatMoney(summary.averageDailySpendMinor)} / day</span>
              </div>
            </div>
            <div className="hero-actions">
              <button type="button" className="button button-light button-small" onClick={() => openQuickAdd({
              type: 'expense'
            })}>
                <Plus size={16} /> Expense
              </button>
              <button type="button" className="button button-ghost-light button-small" onClick={() => openQuickAdd({
              type: 'income'
            })}>
                Income
              </button>
            </div>
          </div>
          {status ? <div className="hero-budget">
              <div className="hero-budget-row">
                <span>Budget {monthLabel(month, true)}</span>
                <strong>{formatMoney(status.spentMinor)} / {formatMoney(status.limitMinor)}</strong>
              </div>
              <div className="progress-track tone-accent hero-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(status.percent, 100))} aria-label="Budget usage">
                <span className="progress-fill" style={{
              width: `${Math.min(status.percent, 100)}%`
            }} />
              </div>
              <div className="hero-budget-row">
                <span className={status.isOver ? 'text-danger' : ''}>
                  {status.isOver ? `Overdrawn by ${formatMoney(-status.remainingMinor)}` : `${formatMoney(status.remainingMinor)} left`}
                </span>
                <span>{formatPercent(status.percent)} used</span>
              </div>
              {status.rolloverMinor !== 0 ? <p className="hero-hint">Including rollover {formatMoney(status.rolloverMinor)} from previous months.</p> : null}
            </div> : <div className="hero-budget">
              <p className="hero-hint">No monthly budget yet for {monthLabel(month)}.</p>
              <Link to="/budgets" className="button button-light button-small"><Target size={15} /> Create budget</Link>
            </div>}
          <div className="hero-foot">
            <span><Gauge size={15} aria-hidden="true" /> Month-end forecast <strong>{formatMoney(summary.projectedSpendMinor)}</strong></span>
            <span><Wallet size={15} aria-hidden="true" /> Fixed costs / month <strong>{formatMoney(monthlyCommitments)}</strong></span>
          </div>
        </section>

        <section className="quick-actions-card">
          <h2>Quick add</h2>
          <div className="quick-action-grid">
            <button type="button" onClick={() => openQuickAdd({
            type: 'expense'
          })}>
              <span className="quick-icon icon-expense"><TrendingDown size={19} /></span>
              <span>Expense</span>
              <small>Add manually</small>
            </button>
            <button type="button" onClick={() => openQuickAdd({
            type: 'income'
          })}>
              <span className="quick-icon icon-income"><TrendingUp size={19} /></span>
              <span>Income</span>
              <small>Salary & more</small>
            </button>
            <Link to="/receipts">
              <span className="quick-icon icon-receipt"><Camera size={19} /></span>
              <span>Scan receipt</span>
              <small>Local OCR</small>
            </Link>
            <Link to="/import">
              <span className="quick-icon icon-import"><FileUp size={19} /></span>
              <span>Import PDF</span>
              <small>Statement</small>
            </Link>
          </div>
          <div className="quick-extra">
            <Link to="/transactions" className="link-button">All transactions <ChevronRight size={14} /></Link>
            <Link to="/reports" className="link-button">Reports <ChevronRight size={14} /></Link>
          </div>
        </section>
      </div>

      <div className="stat-grid">
        <StatCard label="Income" value={formatMoney(summary.incomeMinor)} icon={<TrendingUp size={18} />} tone="positive" detail={`${incomeEntryCount} income entr${incomeEntryCount === 1 ? 'y' : 'ies'} this month`} footer={<Link to="/income" className="text-button">Open income <ChevronRight size={14} /></Link>} />
        
        <StatCard label="Left to allocate" value={formatMoney(summary.savingsMinor)} icon={<PiggyBank size={18} />} tone={summary.savingsMinor >= 0 ? 'positive' : 'negative'} detail={summary.savingsRate === null ? "No income recorded" : `${formatPercent(summary.savingsRate * 100)} savings rate`} />
        
        <StatCard label="Safely available" value={safe === null ? "—" : formatMoney(safe)} icon={<ShieldAlert size={18} />} detail={safe === null ? <Badge tone="warning">No monthly budget</Badge> : "Budget minus remaining fixed costs"} tone={safe !== null && safe < 0 ? 'negative' : 'default'} footer={safe === null ? <Link to="/budgets" className="text-button">Create a budget <ChevronRight size={14} /></Link> : undefined} />
        
        <StatCard label="Net worth" value={formatMoney(wealth.netMinor)} icon={<Wallet size={18} />} detail={`Assets ${formatMoney(wealth.assetsMinor)} · Liabilities ${formatMoney(wealth.liabilitiesMinor)}`} />
        
      </div>

      <div className="two-column">
        <SectionCard title="Top categories" subtitle={`Spending excluding transfers · ${formatPeriod({
        start: `${month}-01`,
        end: `${month}-31`
      })}`} action={<Link to="/reports" className="text-button">Details</Link>}>
          
          {positiveCategories.length === 0 ? <EmptyState icon={<ChartDonutFallback />} title="No expenses yet" text="Add your first expense or scan a receipt." action={<button type="button" className="button button-primary button-small" onClick={() => openQuickAdd({
          type: 'expense'
        })}><Plus size={15} /> Add expense</button>} /> : <div className="category-overview">
              <DonutChart slices={positiveCategories} size={180} />
              <div className="category-list">
                {positiveCategories.slice(0, 6).map(slice => <div className="category-line" key={slice.categoryId ?? 'none'}>
                    <span className="category-dot" style={{
                background: slice.color
              }} aria-hidden="true" />
                    <span className="category-name">{slice.name}</span>
                    <span className="category-share">{formatPercent(slice.share * 100, 0)}</span>
                    <strong>{formatMoney(slice.amountMinor)}</strong>
                  </div>)}
                {positiveCategories.length > 6 ? <Link to="/reports" className="link-button">View all {positiveCategories.length} categories</Link> : null}
              </div>
            </div>}
        </SectionCard>

        <SectionCard title="Financial health" subtitle="Guidance, not financial advice" action={health ? <span className="score-badge">{health.score}<small>/100</small></span> : <Badge tone="neutral">Not enough data</Badge>}>
          
          {health ? <>
            <div className="health-summary">
              <div>
                <strong>{health.label}</strong>
                <p>{health.explanation}</p>
              </div>
              <Gauge size={42} aria-hidden="true" className="health-icon" />
            </div>
            <div className="health-facts">
              <div><span>Savings rate</span><strong>{summary.savingsRate === null ? '–' : formatPercent(summary.savingsRate * 100)}</strong></div>
              <div><span>Budget</span><strong>{status ? status.isOver ? "Overdrawn" : `${Math.round(status.percent)} %` : "Not set"}</strong></div>
              <div><span>Debt</span><strong>{formatMoney(wealth.liabilitiesMinor)}</strong></div>
            </div>
          </> : <div className="health-summary">
            <div>
              <strong>Not enough data yet</strong>
              <p>Add at least five transactions and one income entry this month to calculate a health score.</p>
            </div>
            <Gauge size={42} aria-hidden="true" className="health-icon" />
          </div>}
          {unbudgeted ? <Link to="/budgets" className="button button-secondary button-small button-block">
              <Target size={15} /> Set monthly budget
            </Link> : null}
        </SectionCard>
      </div>

      <div className="two-column">
        <SectionCard title="Recurring payments" subtitle="Next 30 days" action={<Link to="/recurring" className="text-button">Manage</Link>}>
          
          {upcoming.length === 0 ? <EmptyState icon={<Repeat size={22} />} title="No upcoming fixed costs" text="Rent, subscriptions and bills appear here with their due dates." action={<Link to="/recurring" className="button button-secondary button-small">Create recurring payment</Link>} /> : <ul className="compact-list">
              {upcoming.map(({
            item,
            dueDate,
            daysUntil,
            overdue
          }) => <li key={item.id}>
                  <span className="list-date">
                    <CalendarDays size={16} />
                    <span>{formatDate(dueDate)}</span>
                  </span>
                  <span className="list-main">
                    <strong>{item.name}</strong>
                    <small>{overdue ? "Overdue" : formatDuration(daysUntil)}</small>
                  </span>
                  <span className="list-amount">{formatMoney(item.baseAmountMinor)}</span>
                  {overdue ? <Badge tone="danger">Overdue</Badge> : daysUntil <= 7 ? <Badge tone="warning">Soon</Badge> : null}
                </li>)}
            </ul>}
          <div className="mini-total">
            <span>Monthly fixed costs (active)</span>
            <strong>{formatMoney(monthlyCommitments)}</strong>
          </div>
        </SectionCard>

        <SectionCard title="Loans & liabilities" subtitle="Calculated from amortization schedules" action={<Link to="/loans" className="text-button">Details</Link>}>
          
          <div className="loan-overview">
            <div>
              <span>Open</span>
              <strong>{formatMoney(loanOutstanding)}</strong>
            </div>
            <div>
              <span>Monthly payment</span>
              <strong>{formatMoney(loanMonthly)}</strong>
            </div>
            <CreditCard size={40} className="loan-icon" aria-hidden="true" />
          </div>
          {activeLoans.length === 0 ? <p className="inline-empty">No loans yet. Rent and installments are under “Loans & Rent”.</p> : <ul className="compact-list">
              {activeLoans.slice(0, 3).map(loan => {
            const info = loanSummary(loan, today);
            return <li key={loan.id}>
                    <span className="list-main">
                      <strong>{loan.name}</strong>
                      <small>Installment {info.nextInstallment?.number ?? '–'} of {loan.termMonths}</small>
                    </span>
                    <span className="list-amount">{formatMoney(info.outstandingMinor)}</span>
                  </li>;
          })}
            </ul>}
        </SectionCard>
      </div>

      <div className="two-column">
        <SectionCard title="Projects & savings goals" subtitle="Expenses also count toward the normal category budget" action={<Link to="/projects" className="text-button">All projects</Link>}>
          
          {activeProjects.length === 0 ? <EmptyState icon={<Target size={22} />} title="No project yet" text="For example a move, a holiday or an emergency fund." action={<Link to="/projects" className="button button-secondary button-small">Create project</Link>} /> : <div className="project-mini-grid">
              {activeProjects.map(project => {
            const stats = projectStats(project, transactions, contributions);
            return <Link to={`/projects/${project.id}`} className="project-mini" key={project.id}>
                    <div className="project-mini-head">
                      <span className="project-dot" style={{
                  background: project.color
                }} />
                      <strong>{project.name}</strong>
                      <span>{Math.round(stats.progressPercent)} %</span>
                    </div>
                    <ProgressBar value={stats.progressPercent} tone={project.kind === 'savings' ? 'success' : 'accent'} />
                    <div className="project-mini-foot">
                      <span>{formatMoney(stats.progressMinor)} of {formatMoney(stats.targetMinor)}</span>
                      <span>{project.kind === 'savings' ? 'saved' : 'spent'}</span>
                    </div>
                  </Link>;
          })}
            </div>}
        </SectionCard>

        <SectionCard title="Recent transactions" action={<Link to="/transactions" className="text-button">View all</Link>}>
          
          {latest.length === 0 ? <EmptyState icon={<ReceiptText size={22} />} title="No transactions yet" text="Start with a manual expense, a receipt scan or a bank statement." /> : <ul className="transaction-mini-list">
              {latest.map(transaction => {
            const category = categories.find(entry => entry.id === transaction.categoryId);
            const sign = transaction.type === 'income' || transaction.type === 'refund' ? '+' : transaction.type === 'transfer' ? '' : '−';
            return <li key={transaction.id}>
                    <span className="tx-avatar" style={{
                background: `${category?.color ?? '#868e96'}1a`,
                color: category?.color ?? '#868e96'
              }}>
                      {transaction.description.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="list-main">
                      <strong>{transaction.description}</strong>
                      <small>{formatDate(transaction.date)} · {transaction.type === 'transfer' ? "Transfer" : categoryName(transaction.categoryId)}</small>
                    </span>
                    <span className={`list-amount ${transaction.type === 'income' || transaction.type === 'refund' ? 'positive' : ''}`}>
                      {sign}{formatMoney(transaction.amountMinor, transaction.currency)}
                    </span>
                  </li>;
          })}
            </ul>}
        </SectionCard>
      </div>

      <SectionCard title="Month comparison" subtitle="Income and expenses over the last six months">
        {series.some(entry => entry.incomeMinor !== 0 || entry.netSpendMinor !== 0) ? <IncomeExpenseBars data={series} /> : <EmptyState icon={<ChartDonutFallback />} title="No monthly activity yet" text="Income and spending will appear here once transactions exist." />}
      </SectionCard>

      <div className="compliance-note">
        <ShieldCheckIcon />
        <p>
          <strong>Local first.</strong> All transactions live in this browser's IndexedDB. You can export backups as plain JSON or password-protected files. There is no cloud sync and no tracking.
        </p>
      </div>
    </div>;
}
function ChartDonutFallback() {
  return <Target size={22} />;
}
function ShieldCheckIcon() {
  return <ShieldAlert size={20} aria-hidden="true" />;
}