import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Repeat } from 'lucide-react';
import { db } from '../db/db';
import type { ISODate } from '../types';
import { addMonthsToKey, currentMonth, daysInMonth, formatDate, monthLabel, monthRange, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { recurringOccurrencesBetween } from '../lib/finance';
import { useSettings } from '../hooks/useSettings';
import { useQuickAdd } from '../components/QuickAdd';
import { Badge, PageHeader, SectionCard } from '../components/ui';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function dateFor(month: string, day: number): ISODate {
  return `${month}-${String(day).padStart(2, '0')}`;
}

export default function CalendarPage() {
  const { settings } = useSettings();
  const { open: openQuickAdd } = useQuickAdd();
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.filter(item => item.active).toArray(), []);
  const [month, setMonth] = useState(currentMonth());
  const [selected, setSelected] = useState(todayISO());
  const weekStartsMonday = settings.weekStartsOn !== 'sunday';
  const labels = weekStartsMonday ? WEEKDAYS : [...WEEKDAYS.slice(6), ...WEEKDAYS.slice(0, 6)];
  const currentRange = monthRange(month);
  const today = todayISO();

  const byDate = useMemo(() => {
    const map = new Map<string, { expenseMinor: number; incomeMinor: number; count: number }>();
    for (const transaction of transactions ?? []) {
      if (transaction.date < currentRange.start || transaction.date > currentRange.end) continue;
      const entry = map.get(transaction.date) ?? { expenseMinor: 0, incomeMinor: 0, count: 0 };
      entry.count += 1;
      if (transaction.type === 'expense' || transaction.type === 'refund') {
        entry.expenseMinor += transaction.type === 'refund' ? -transaction.baseAmountMinor : transaction.baseAmountMinor;
      } else if (transaction.type === 'income') {
        entry.incomeMinor += transaction.baseAmountMinor;
      }
      map.set(transaction.date, entry);
    }
    return map;
  }, [transactions, currentRange.start, currentRange.end]);

  const dueByDate = useMemo(() => {
    const map = new Map<string, { name: string; amountMinor: number; kind: string }[]>();
    for (const item of recurring ?? []) {
      for (const date of recurringOccurrencesBetween(item, currentRange.start, currentRange.end)) {
        const list = map.get(date) ?? [];
        list.push({ name: item.name, amountMinor: item.baseAmountMinor, kind: item.kind });
        map.set(date, list);
      }
    }
    return map;
  }, [recurring, currentRange.start, currentRange.end]);

  const cells = useMemo(() => {
    const first = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1, 12);
    const offset = weekStartsMonday ? (first.getDay() + 6) % 7 : first.getDay();
    const count = daysInMonth(month);
    const result: { date: ISODate; inMonth: boolean }[] = [];
    for (let index = offset; index > 0; index -= 1) {
      const previous = new Date(first);
      previous.setDate(first.getDate() - index);
      result.push({ date: dateFor(`${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`, previous.getDate()), inMonth: false });
    }
    for (let day = 1; day <= count; day += 1) result.push({ date: dateFor(month, day), inMonth: true });
    let nextDay = 1;
    while (result.length % 7 !== 0 || result.length < 35) {
      const nextMonth = addMonthsToKey(month, 1);
      result.push({ date: dateFor(nextMonth, nextDay), inMonth: false });
      nextDay += 1;
    }
    return result;
  }, [month, weekStartsMonday]);

  const selectedTransactions = (transactions ?? []).filter(transaction => transaction.date === selected).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const selectedDue = dueByDate.get(selected) ?? [];
  const monthExpenses = [...byDate.values()].reduce((sum, entry) => sum + entry.expenseMinor, 0);
  const monthIncome = [...byDate.values()].reduce((sum, entry) => sum + entry.incomeMinor, 0);

  return <div className="page">
    <PageHeader
      title="Calendar"
      subtitle="Transactions and recurring due dates in one monthly view."
      actions={<div className="inline-actions">
        <button type="button" className="button button-secondary button-small" onClick={() => { setMonth(currentMonth()); setSelected(todayISO()); }}>Today</button>
        <button type="button" className="icon-button" aria-label="Previous month" onClick={() => { const next = addMonthsToKey(month, -1); setMonth(next); setSelected(next + '-01'); }}><ChevronLeft size={18} /></button>
        <button type="button" className="icon-button" aria-label="Next month" onClick={() => { const next = addMonthsToKey(month, 1); setMonth(next); setSelected(next + '-01'); }}><ChevronRight size={18} /></button>
      </div>}
    />

    <div className="calendar-summary">
      <div><small>Month</small><strong>{monthLabel(month)}</strong></div>
      <div><small>Spending</small><strong className="text-negative">{formatMoney(monthExpenses)}</strong></div>
      <div><small>Income</small><strong className="text-positive">{formatMoney(monthIncome)}</strong></div>
      <div><small>Transactions</small><strong>{(transactions ?? []).filter(transaction => transaction.date >= currentRange.start && transaction.date <= currentRange.end).length}</strong></div>
    </div>

    <div className="calendar-layout">
      <SectionCard className="calendar-card" title={monthLabel(month)} subtitle={`Week starts ${weekStartsMonday ? 'Monday' : 'Sunday'}`} action={<div className="inline-actions">
        <button type="button" className="button button-primary button-small" onClick={() => openQuickAdd({ type: 'expense', date: selected })}><Plus size={15} /> Add on selected day</button>
      </div>}>
        <div className="calendar-grid" role="grid" aria-label={`Calendar for ${monthLabel(month)}`}>
          <div className="calendar-week" role="row">
            {labels.map(label => <div className="calendar-weekday" key={label} role="columnheader">{label}</div>)}
          </div>
          {Array.from({ length: Math.ceil(cells.length / 7) }, (_, weekIndex) => cells.slice(weekIndex * 7, weekIndex * 7 + 7)).map(week => (
            <div className="calendar-week" role="row" key={week[0]?.date}>
              {week.map(cell => {
                const entry = byDate.get(cell.date);
                const due = dueByDate.get(cell.date) ?? [];
                const isToday = cell.date === today;
                return <button key={cell.date} type="button" role="gridcell" aria-label={`${formatDate(cell.date)}${entry ? `, ${entry.count} transactions` : ''}${due.length ? `, ${due.length} recurring due` : ''}`} className={`calendar-day ${cell.inMonth ? '' : 'outside'} ${cell.date === selected ? 'selected' : ''} ${isToday ? 'today' : ''}`} onClick={() => { setSelected(cell.date); if (cell.date.slice(0, 7) !== month) setMonth(cell.date.slice(0, 7)); }}>
                  <span className="calendar-day-number">{Number(cell.date.slice(8, 10))}</span>
                  <span className="calendar-day-events">
                    {entry && entry.expenseMinor !== 0 ? <span className="calendar-amount expense">{formatMoney(entry.expenseMinor)}</span> : null}
                    {entry && entry.incomeMinor > 0 ? <span className="calendar-amount income">+{formatMoney(entry.incomeMinor)}</span> : null}
                    {due.length > 0 ? <span className="calendar-due-dot" title={`${due.length} recurring due`}><Repeat size={11} /> {due.length}</span> : null}
                  </span>
                </button>;
              })}
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard className="calendar-day-panel" title={formatDate(selected)} subtitle="Selected day" action={<button type="button" className="button button-secondary button-small" onClick={() => openQuickAdd({ type: 'expense', date: selected })}><Plus size={14} /> Add</button>}>
        {selectedDue.length > 0 ? <div className="calendar-due-list">
          <h3><Repeat size={15} /> Recurring due</h3>
          {selectedDue.map((entry, index) => <div className="stack-row" key={`${entry.name}-${index}`}><div><strong>{entry.name}</strong><small>{entry.kind}</small></div><span>{formatMoney(entry.amountMinor)}</span></div>)}
        </div> : null}
        <h3 className="calendar-subhead"><CalendarDays size={15} /> Transactions</h3>
        {selectedTransactions.length > 0 ? <div className="stack-list calendar-transactions">
          {selectedTransactions.map(transaction => <div className="stack-row" key={transaction.id}>
            <div><strong>{transaction.description}</strong><small>{transaction.merchant || transaction.paymentMethod || 'Transaction'} · {transaction.type}</small></div>
            <span className={transaction.type === 'income' ? 'text-positive' : transaction.type === 'transfer' ? 'muted' : 'text-negative'}>
              {transaction.type === 'income' ? '+' : transaction.type === 'transfer' ? '' : '−'}{formatMoney(transaction.amountMinor, transaction.currency)}
            </span>
            {transaction.cleared ? <Badge tone="success">Cleared</Badge> : <Badge tone="neutral">Open</Badge>}
          </div>)}
        </div> : <p className="inline-empty">No transactions on this day.</p>}
      </SectionCard>
    </div>
  </div>;
}
