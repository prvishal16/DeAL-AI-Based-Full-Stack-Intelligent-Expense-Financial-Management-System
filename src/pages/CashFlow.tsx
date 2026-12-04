import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CalendarClock, Landmark, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { db } from '../db/db';
import { addMonthsToKey, currentMonth, monthLabel, monthOf, monthRange, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';
import {
  accountBalances,
  loanSchedule,
  netWorth,
  recurringOccurrencesBetween,
} from '../lib/finance';
import { useSettings } from '../hooks/useSettings';
import { PageHeader, SectionCard, StatCard } from '../components/ui';

interface ForecastPoint {
  month: string;
  openingMinor: number;
  incomeMinor: number;
  expenseMinor: number;
  netMinor: number;
  closingMinor: number;
  recurringMinor: number;
  loansMinor: number;
  variableMinor: number;
}

function CashFlowChart({ points }: { points: ForecastPoint[] }) {
  const width = 700;
  const height = 260;
  const padding = { top: 20, right: 18, bottom: 30, left: 18 };
  const values = points.flatMap(point => [point.closingMinor, 0]);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const range = max - min || 1;
  const xAt = (index: number) => padding.left + index / Math.max(1, points.length - 1) * (width - padding.left - padding.right);
  const yAt = (value: number) => padding.top + (1 - (value - min) / range) * (height - padding.top - padding.bottom);
  const line = points.map((point, index) => `${xAt(index)},${yAt(point.closingMinor)}`).join(' ');
  const area = `${padding.left},${yAt(0)} ${line} ${width - padding.right},${yAt(0)}`;
  return <div className="chart-scroll" tabIndex={0}>
    <svg viewBox={`0 0 ${width} ${height}`} className="line-chart cashflow-chart" role="img" aria-label={`Projected cash flow: ${points.map(point => `${monthLabel(point.month)} ${formatMoney(point.closingMinor)}`).join(', ')}`}>
      {[0, 0.25, 0.5, 0.75, 1].map(fraction => {
        const y = padding.top + fraction * (height - padding.top - padding.bottom);
        return <line key={fraction} x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="chart-grid" />;
      })}
      <line x1={padding.left} x2={width - padding.right} y1={yAt(0)} y2={yAt(0)} className="chart-zero" />
      <polygon points={area} className="cashflow-area" />
      <polyline points={line} fill="none" className="line-path" />
      {points.map((point, index) => <g key={point.month}>
        <circle cx={xAt(index)} cy={yAt(point.closingMinor)} r={4} className={point.closingMinor < 0 ? 'line-point negative' : 'line-point'}>
          <title>{`${monthLabel(point.month)}: ${formatMoney(point.closingMinor)}`}</title>
        </circle>
        <text x={xAt(index)} y={height - 8} textAnchor="middle" className="chart-axis-label">{monthLabel(point.month, true)}</text>
      </g>)}
    </svg>
  </div>;
}

export default function CashFlow() {
  const { settings } = useSettings();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const loans = useLiveQuery(() => db.loans.filter(loan => !loan.archived).toArray(), []);
  const [horizon, setHorizon] = useState(6);
  const [adjustment, setAdjustment] = useState('0');
  const adjustmentMinor = Math.round((Number(adjustment.replace(',', '.')) || 0) * 100);

  const startBalance = useMemo(() => {
    const balances = accountBalances(accounts ?? [], transactions ?? [], todayISO());
    return (accounts ?? []).reduce((sum, account) => sum + (balances.get(account.id) ?? 0), 0);
  }, [accounts, transactions]);
  const worth = useMemo(() => netWorth(accounts ?? [], transactions ?? [], loans ?? []), [accounts, transactions, loans]);
  const baseline = useMemo(() => {
    const completedMonths = [-1, -2, -3].map(offset => addMonthsToKey(currentMonth(), offset));
    let variableSpend = 0;
    let recurringSpend = 0;
    let ordinaryIncome = 0;
    let recurringIncome = 0;
    for (const month of completedMonths) {
      for (const transaction of transactions ?? []) {
        if (transaction.month !== month || transaction.excludedFromReports) continue;
        if (transaction.type === 'expense' || transaction.type === 'refund') {
          const signed = transaction.type === 'refund' ? -transaction.baseAmountMinor : transaction.baseAmountMinor;
          if (transaction.source === 'recurring' || transaction.recurringId) recurringSpend += signed;
          else variableSpend += signed;
        }
        if (transaction.type === 'income') {
          if (transaction.source === 'recurring' || transaction.recurringId) recurringIncome += transaction.baseAmountMinor;
          else ordinaryIncome += transaction.baseAmountMinor;
        }
      }
    }
    return {
      variableMinor: Math.round(variableSpend / 3),
      incomeMinor: Math.round(ordinaryIncome / 3),
    };
  }, [transactions]);

  const forecast = useMemo<ForecastPoint[]>(() => {
    const points: ForecastPoint[] = [];
    let balance = startBalance;
    const today = todayISO();
    for (let index = 0; index < horizon; index += 1) {
      const month = addMonthsToKey(currentMonth(), index + 1);
      const range = monthRange(month);
      const start = index === 0 && today > range.start ? today : range.start;
      let scheduledExpense = 0;
      let scheduledIncome = 0;
      for (const item of recurring ?? []) {
        if (!item.active || item.kind === 'income') continue;
        const dates = recurringOccurrencesBetween(item, start, range.end);
        scheduledExpense += dates.length * item.baseAmountMinor;
      }
      for (const item of recurring ?? []) {
        if (!item.active || item.kind !== 'income') continue;
        const dates = recurringOccurrencesBetween(item, start, range.end);
        scheduledIncome += dates.length * item.baseAmountMinor;
      }
      let loansMinor = 0;
      for (const loan of loans ?? []) {
        const paid = new Set(loan.paidInstallments ?? []);
        for (const entry of loanSchedule(loan)) {
          if (paid.has(entry.number)) continue;
          if (monthOf(entry.dueDate) !== month) continue;
          loansMinor += entry.paymentMinor;
        }
      }
      const incomeMinor = Math.max(0, baseline.incomeMinor) + scheduledIncome + (adjustmentMinor > 0 ? adjustmentMinor : 0);
      const variableMinor = Math.max(0, baseline.variableMinor) + (adjustmentMinor < 0 ? -adjustmentMinor : 0);
      const expenseMinor = variableMinor + scheduledExpense + loansMinor;
      const netMinor = incomeMinor - expenseMinor;
      points.push({
        month,
        openingMinor: balance,
        incomeMinor,
        expenseMinor,
        netMinor,
        closingMinor: balance + netMinor,
        recurringMinor: scheduledExpense,
        loansMinor,
        variableMinor,
      });
      balance += netMinor;
    }
    return points;
  }, [startBalance, horizon, baseline, recurring, loans, adjustmentMinor]);

  const final = forecast[forecast.length - 1]?.closingMinor ?? startBalance;
  const lowest = forecast.reduce((lowestPoint, point) => point.closingMinor < lowestPoint.closingMinor ? point : lowestPoint, forecast[0]);
  const nextMonth = forecast[0];
  const scheduledCount = useMemo(() => (recurring ?? []).filter(item => item.active).length, [recurring]);
  const runwayMonths = forecast.findIndex(point => point.closingMinor < 0);

  return <div className="page">
    <PageHeader
      title="Cash flow"
      subtitle="A forward view of account balances using recurring commitments, loan installments and your recent baseline."
      actions={<div className="inline-actions">
        <label className="field-inline"><span>Horizon</span><select value={horizon} onChange={event => setHorizon(Number(event.target.value))}><option value={3}>3 months</option><option value={6}>6 months</option><option value={12}>12 months</option></select></label>
      </div>}
    />

    <div className="stat-grid four">
      <StatCard label="Liquid balance today" value={formatMoney(startBalance)} icon={<Wallet size={19} />} detail={`Net worth ${formatMoney(worth.netMinor)}`} />
      <StatCard label={`Projected in ${horizon} months`} value={formatMoney(final)} tone={final >= startBalance ? 'positive' : 'negative'} icon={final >= startBalance ? <TrendingUp size={19} /> : <TrendingDown size={19} />} detail={`${final >= startBalance ? '+' : ''}${formatMoney(final - startBalance)} change`} />
      <StatCard label="Lowest projected point" value={lowest ? formatMoney(lowest.closingMinor) : formatMoney(startBalance)} detail={lowest ? monthLabel(lowest.month) : 'No forecast'} tone={lowest && lowest.closingMinor < 0 ? 'negative' : 'default'} />
      <StatCard label="Next month net" value={nextMonth ? formatMoney(nextMonth.netMinor) : '–'} detail={nextMonth ? `${formatMoney(nextMonth.incomeMinor)} in · ${formatMoney(nextMonth.expenseMinor)} out` : 'No forecast'} icon={<CalendarClock size={19} />} />
    </div>

    {runwayMonths >= 0 ? <div className="alert alert-danger" role="alert"><AlertTriangle size={18} /><div><strong>Balance turns negative in {monthLabel(forecast[runwayMonths].month)}</strong><p>Adjust the monthly buffer, reduce scheduled costs or add income to keep the projection positive.</p></div></div> : null}

    <div className="reports-grid cashflow-top">
      <SectionCard title="Projected balance" subtitle={`Starting from ${formatMoney(startBalance)} · ${scheduledCount} active recurring item(s)`}>
        <CashFlowChart points={forecast} />
        <div className="chart-legend"><span><i className="legend-dot income" /> Closing balance</span><span><i className="legend-dot expense" /> Zero line</span></div>
      </SectionCard>
      <SectionCard title="Assumptions" subtitle="Change the buffer to test a different monthly rhythm">
        <div className="metric-list">
          <div><span>Variable spending baseline</span><strong>{formatMoney(baseline.variableMinor)} / month</strong></div>
          <div><span>Ordinary income baseline</span><strong>{formatMoney(baseline.incomeMinor)} / month</strong></div>
          <div><span>Scheduled recurring items</span><strong>{scheduledCount} active</strong></div>
          <div><span>Loan installments included</span><strong>{(loans ?? []).length} loan(s)</strong></div>
        </div>
        <label className="field cashflow-adjustment">
          <span>Monthly change to test</span>
          <input inputMode="decimal" value={adjustment} onChange={event => setAdjustment(event.target.value)} placeholder="0" />
          <span className="field-hint">Positive values add income; negative values add expenses. Base currency: {settings.baseCurrency}.</span>
        </label>
        <div className="info-tile"><Landmark size={18} /><div><strong>How this is calculated</strong><p>Recurring due dates, unpaid loan installments and the average of your last three completed months. Transfers are excluded.</p></div></div>
      </SectionCard>
    </div>

    <SectionCard title="Month by month" subtitle="Opening balance, scheduled costs, variable costs and closing balance">
      <div className="table-scroll" tabIndex={0}>
        <table className="data-table">
          <caption className="sr-only">Cash flow forecast by month</caption>
          <thead><tr><th>Month</th><th className="align-right">Opening</th><th className="align-right">Income</th><th className="align-right">Recurring</th><th className="align-right">Loans</th><th className="align-right">Variable</th><th className="align-right">Net</th><th className="align-right">Closing</th></tr></thead>
          <tbody>{forecast.map(point => <tr key={point.month} className={point.closingMinor < 0 ? 'row-negative' : ''}>
            <td data-label="Month"><strong>{monthLabel(point.month)}</strong></td>
            <td data-label="Opening" className="align-right">{formatMoney(point.openingMinor)}</td>
            <td data-label="Income" className="align-right text-positive">{formatMoney(point.incomeMinor)}</td>
            <td data-label="Recurring" className="align-right">{formatMoney(point.recurringMinor)}</td>
            <td data-label="Loans" className="align-right">{formatMoney(point.loansMinor)}</td>
            <td data-label="Variable" className="align-right">{formatMoney(point.variableMinor)}</td>
            <td data-label="Net" className={`align-right ${point.netMinor >= 0 ? 'text-positive' : 'text-negative'}`}>{point.netMinor >= 0 ? '+' : ''}{formatMoney(point.netMinor)}</td>
            <td data-label="Closing" className={`align-right ${point.closingMinor < 0 ? 'text-negative' : ''}`}><strong>{formatMoney(point.closingMinor)}</strong></td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="field-hint">Averages use the last three completed months. This forecast is guidance, not a bank balance guarantee.</p>
    </SectionCard>
  </div>;
}
