import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownRight, ArrowUpRight, Banknote, Landmark, Scale, TrendingUp, Wallet } from 'lucide-react';
import { db } from '../db/db';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { accountBalances, loanSummary, netWorth, netWorthHistory } from '../lib/finance';
import { NetWorthChart } from '../components/charts';
import { Badge, EmptyState, PageHeader, SectionCard, StatCard } from '../components/ui';

const TYPE_LABELS: Record<string, string> = {
  bank: 'Bank account',
  savings: 'Savings',
  cash: 'Cash',
  credit: 'Credit card',
  investment: 'Investment',
  other: 'Other',
};

export default function NetWorth() {
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const [months, setMonths] = useState(12);
  const activeAccounts = useMemo(() => (accounts ?? []).filter(account => !account.archived), [accounts]);
  const activeLoans = useMemo(() => (loans ?? []).filter(loan => !loan.archived), [loans]);
  const current = useMemo(() => netWorth(accounts ?? [], transactions ?? [], loans ?? []), [accounts, transactions, loans]);
  const history = useMemo(() => netWorthHistory(accounts ?? [], transactions ?? [], loans ?? [], months), [accounts, transactions, loans, months]);
  const balances = useMemo(() => accountBalances(activeAccounts, transactions ?? []), [activeAccounts, transactions]);
  const loanRows = useMemo(() => activeLoans.map(loan => ({ loan, summary: loanSummary(loan) })), [activeLoans]);
  const previousMonth = history[history.length - 2];
  const monthChange = previousMonth ? current.netMinor - previousMonth.netMinor : null;
  const previousYearEnd = `${Number(todayISO().slice(0, 4)) - 1}-12-31`;
  const yearStart = netWorth(accounts ?? [], transactions ?? [], loans ?? [], previousYearEnd);
  const yearChange = current.netMinor - yearStart.netMinor;
  const assetGroups = useMemo(() => {
    const groups = new Map<string, number>();
    for (const account of activeAccounts) {
      const balance = balances.get(account.id) ?? 0;
      if (balance <= 0) continue;
      groups.set(account.type, (groups.get(account.type) ?? 0) + balance);
    }
    return [...groups.entries()].sort((a, b) => b[1] - a[1]);
  }, [activeAccounts, balances]);
  const liabilities = loanRows.reduce((sum, row) => sum + row.summary.outstandingMinor, 0) + activeAccounts.reduce((sum, account) => {
    const balance = balances.get(account.id) ?? 0;
    return sum + Math.max(0, -balance);
  }, 0);

  return <div className="page">
    <PageHeader
      title="Net worth"
      subtitle="Assets minus liabilities, using date-aware account balances and loan outstanding amounts."
      actions={<label className="field-inline"><span>History</span><select value={months} onChange={event => setMonths(Number(event.target.value))}><option value={6}>6 months</option><option value={12}>12 months</option><option value={24}>24 months</option></select></label>}
    />

    <div className="networth-headline">
      <div>
        <span className="eyebrow">Net worth today</span>
        <strong className={current.netMinor >= 0 ? '' : 'text-negative'}>{formatMoney(current.netMinor)}</strong>
        <p>{monthChange === null ? 'Add more history to compare.' : monthChange >= 0 ? `Up ${formatMoney(monthChange)} from last month.` : `Down ${formatMoney(-monthChange)} from last month.`}</p>
      </div>
      <div className="networth-split">
        <div><small>Assets</small><strong className="text-positive">{formatMoney(current.assetsMinor)}</strong></div>
        <Scale size={18} />
        <div><small>Liabilities</small><strong className="text-negative">{formatMoney(current.liabilitiesMinor)}</strong></div>
      </div>
    </div>

    <div className="stat-grid four">
      <StatCard label="Year-to-date change" value={`${yearChange >= 0 ? '+' : ''}${formatMoney(yearChange)}`} tone={yearChange >= 0 ? 'positive' : 'negative'} icon={yearChange >= 0 ? <TrendingUp size={19} /> : <ArrowDownRight size={19} />} detail={`Since 1 January ${todayISO().slice(0, 4)}`} />
      <StatCard label="Account assets" value={formatMoney(current.assetsMinor)} icon={<Wallet size={19} />} detail={`${activeAccounts.length} active account(s)`} />
      <StatCard label="Loan outstanding" value={formatMoney(loanRows.reduce((sum, row) => sum + row.summary.outstandingMinor, 0))} tone={liabilities > 0 ? 'negative' : 'default'} icon={<Landmark size={19} />} detail={`${activeLoans.length} active loan(s)`} />
      <StatCard label="Credit balances" value={formatMoney(activeAccounts.reduce((sum, account) => sum + (account.type === 'credit' ? balances.get(account.id) ?? 0 : 0), 0))} tone="negative" icon={<Banknote size={19} />} detail="Negative credit card balances are liabilities" />
    </div>

    <SectionCard title="Net worth trend" subtitle={`${months}-month history`}>
      {history.some(point => point.assetsMinor !== 0 || point.liabilitiesMinor !== 0) ? <NetWorthChart data={history} /> : <EmptyState icon={<Scale size={22} />} title="No net worth history yet" text="Add accounts and transactions to build a trend." />}
      <div className="chart-legend"><span><i className="legend-dot income" /> Net worth</span><span><i className="legend-dot expense" /> Zero line</span></div>
    </SectionCard>

    <div className="reports-grid">
      <SectionCard title="Asset mix" subtitle="Positive account balances by account type">
        {assetGroups.length > 0 ? <div className="stack-list">{assetGroups.map(([type, amount]) => <div className="stack-row" key={type}><div><strong>{TYPE_LABELS[type] ?? type}</strong><small>{formatMoney(amount)}</small></div><Badge tone="success">{current.assetsMinor > 0 ? `${Math.round(amount / current.assetsMinor * 100)}%` : '0%'}</Badge></div>)}</div> : <p className="inline-empty">No positive account balances.</p>}
      </SectionCard>
      <SectionCard title="Accounts" subtitle="Balances as of today">
        {activeAccounts.length > 0 ? <div className="stack-list">{activeAccounts.map(account => {
          const balance = balances.get(account.id) ?? 0;
          return <div className="stack-row" key={account.id}>
            <div><strong>{account.name}</strong><small>{TYPE_LABELS[account.type] ?? account.type}</small></div>
            <span className={balance < 0 ? 'text-negative' : balance > 0 ? 'text-positive' : 'muted'}>{formatMoney(balance)}</span>
          </div>;
        })}</div> : <EmptyState icon={<Wallet size={22} />} title="No active accounts" text="Add an account from Settings to begin tracking net worth." />}
      </SectionCard>
    </div>

    <SectionCard title="Loans and liabilities" subtitle="Outstanding principal as of today">
      {loanRows.length > 0 ? <div className="table-scroll" tabIndex={0}><table className="data-table">
        <caption className="sr-only">Loan liabilities</caption>
        <thead><tr><th>Loan</th><th>Lender</th><th className="align-right">Outstanding</th><th className="align-right">Next payment</th><th>Next due</th></tr></thead>
        <tbody>{loanRows.map(({ loan, summary }) => <tr key={loan.id}>
          <td data-label="Loan"><strong>{loan.name}</strong>{loan.includeInNetWorth ? <Badge tone="neutral">In net worth</Badge> : null}</td>
          <td data-label="Lender">{loan.lender || '–'}</td>
          <td data-label="Outstanding" className="align-right">{formatMoney(summary.outstandingMinor)}</td>
          <td data-label="Next payment" className="align-right">{summary.nextInstallment ? formatMoney(summary.nextInstallment.paymentMinor) : '–'}</td>
          <td data-label="Next due">{summary.nextInstallment ? summary.nextInstallment.dueDate : 'Paid'}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState icon={<Landmark size={22} />} title="No active loans" text="Loans marked to include in net worth reduce the total automatically." />}
    </SectionCard>

    <div className="info-tile"><ArrowUpRight size={18} /><div><strong>How net worth is measured</strong><p>Positive account balances are assets. Negative balances, credit card debt and loan outstanding amounts are liabilities. Archived accounts and loans are excluded.</p></div></div>
  </div>;
}
