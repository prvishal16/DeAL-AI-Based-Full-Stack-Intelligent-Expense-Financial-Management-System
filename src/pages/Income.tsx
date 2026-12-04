import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownRight, ArrowUpRight, Pencil, Plus, Repeat, Search, TrendingUp, Wallet, X } from 'lucide-react';
import { db } from '../db/db';
import type { MonthKey, Transaction } from '../types';
import { addMonthsToKey, currentMonth, formatDate, lastNMonths, monthLabel, monthRange } from '../lib/dates';
import { formatMoney, formatPercent } from '../lib/money';
import { Badge, EmptyState, Modal, PageHeader, SectionCard } from '../components/ui';
import { TransactionForm } from '../components/TransactionForm';
import { useQuickAdd } from '../components/QuickAdd';
import { COPY } from '../lib/copy';

type IncomePeriod = 'this-month' | 'last-month' | 'last-3' | 'year' | 'all';
type IncomeMode = 'all' | 'recurring' | 'one-time';

const PERIOD_LABELS: Record<IncomePeriod, string> = {
  'this-month': 'This month',
  'last-month': 'Last month',
  'last-3': 'Last 3 months',
  year: 'This year',
  all: 'All time',
};

function isRecurringIncome(transaction: Transaction): boolean {
  return transaction.source === 'recurring' || Boolean(transaction.recurringId);
}

export default function Income() {
  const { open: openQuickAdd } = useQuickAdd();
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const [month, setMonth] = useState<MonthKey>(currentMonth());
  const [period, setPeriod] = useState<IncomePeriod>('this-month');
  const [mode, setMode] = useState<IncomeMode>('all');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(80);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [quickRepayOpen, setQuickRepayOpen] = useState(false);

  const categoryMap = useMemo(() => new Map((categories ?? []).map(category => [category.id, category])), [categories]);
  const accountMap = useMemo(() => new Map((accounts ?? []).map(account => [account.id, account])), [accounts]);
  const income = useMemo(() => (transactions ?? []).filter(transaction => transaction.type === 'income' && !transaction.excludedFromReports), [transactions]);

  const thisMonthRange = monthRange(month);
  const previousMonthRange = monthRange(addMonthsToKey(month, -1));
  const thisMonthIncome = useMemo(() => income.filter(transaction => transaction.date >= thisMonthRange.start && transaction.date <= thisMonthRange.end), [income, thisMonthRange.start, thisMonthRange.end]);
  const previousMonthIncome = useMemo(() => income.filter(transaction => transaction.date >= previousMonthRange.start && transaction.date <= previousMonthRange.end), [income, previousMonthRange.start, previousMonthRange.end]);

  const periodRange = useMemo(() => {
    const end = monthRange(month).end;
    if (period === 'this-month') return monthRange(month);
    if (period === 'last-month') return monthRange(addMonthsToKey(month, -1));
    if (period === 'last-3') return { start: monthRange(addMonthsToKey(month, -2)).start, end };
    if (period === 'year') return { start: `${month.slice(0, 4)}-01-01`, end };
    return { start: '1970-01-01', end };
  }, [month, period]);

  const periodIncome = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('en');
    return income.filter(transaction => {
      if (transaction.date < periodRange.start || transaction.date > periodRange.end) return false;
      if (mode === 'recurring' && !isRecurringIncome(transaction)) return false;
      if (mode === 'one-time' && isRecurringIncome(transaction)) return false;
      if (!query) return true;
      const categoryName = transaction.categoryId ? categoryMap.get(transaction.categoryId)?.name ?? '' : '';
      const text = [transaction.description, transaction.merchant, transaction.payer, transaction.notes, transaction.tags.join(' '), categoryName, transaction.date, formatDate(transaction.date), formatMoney(transaction.amountMinor, transaction.currency)].filter(Boolean).join(' ').toLocaleLowerCase('en');
      return text.includes(query);
    }).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [income, periodRange, mode, search, categoryMap]);

  const totals = useMemo(() => {
    const total = thisMonthIncome.reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0);
    const previous = previousMonthIncome.reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0);
    const recurringAmount = thisMonthIncome.filter(isRecurringIncome).reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0);
    const oneTimeAmount = total - recurringAmount;
    const change = previous > 0 ? (total - previous) / previous : null;
    return {
      total,
      previous,
      recurring: recurringAmount,
      oneTime: oneTimeAmount,
      change,
      average: thisMonthIncome.length > 0 ? Math.round(total / thisMonthIncome.length) : 0,
    };
  }, [thisMonthIncome, previousMonthIncome]);

  const trend = useMemo(() => {
    const months = lastNMonths(6, month);
    const values = months.map(key => {
      const range = monthRange(key);
      return {
        month: key,
        amountMinor: income.filter(transaction => transaction.date >= range.start && transaction.date <= range.end).reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0),
      };
    });
    const max = Math.max(1, ...values.map(value => value.amountMinor));
    return values.map(value => ({ ...value, share: value.amountMinor / max }));
  }, [income, month]);

  const repeatingIncome = useMemo(() => {
    return (recurring ?? []).filter(item => item.active && item.kind === 'income').map(item => ({
      ...item,
      sourceName: item.name,
    }));
  }, [recurring]);

  const oneTimeThisMonth = useMemo(() => {
    return thisMonthIncome.filter(transaction => !isRecurringIncome(transaction)).sort((a, b) => b.date.localeCompare(a.date));
  }, [thisMonthIncome]);

  if (!transactions || !categories || !accounts) {
    return <div className="page-loading" aria-live="polite"><div className="skeleton skeleton-hero" /><div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /></div></div>;
  }

  return (
    <div className="page income-page">
      <PageHeader
        title={COPY.income.title}
        subtitle={`${thisMonthIncome.length} income entr${thisMonthIncome.length === 1 ? 'y' : 'ies'} this month`}
        actions={
          <button type="button" className="button button-primary" onClick={() => openQuickAdd({ type: 'income' })}>
            <Plus size={16} /> Add Income
          </button>
        }
      />

      <SectionCard className="income-big-card" title="THIS MONTH INCOME">
        <div className="income-big-card-body">
          <div className="income-big-amount">{formatMoney(totals.total)}</div>
          <div className="income-big-meta">
            {totals.change !== null && (
              <span className={`trend ${totals.change >= 0 ? 'positive' : 'negative'}`}>
                {totals.change >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                {formatPercent(Math.abs(totals.change) * 100)} vs. last month
              </span>
            )}
            <span>{thisMonthIncome.length} entr{thisMonthIncome.length === 1 ? 'y' : 'ies'}</span>
          </div>
        </div>
        <div className="income-big-period">
          <select value={month} onChange={event => setMonth(event.target.value as MonthKey)} aria-label="Income month">
            {lastNMonths(12, currentMonth()).map(key => <option key={key} value={key}>{monthLabel(key)}</option>)}
          </select>
        </div>
      </SectionCard>

      <SectionCard title="Income · Last 6 months · EUR">
        {trend.every(item => item.amountMinor === 0) ? <p className="inline-empty">No income entries in this period.</p> : <div className="income-trend" tabIndex={0}>
            {trend.map(item => <div className="income-trend-column" key={item.month}>
              <span className="income-trend-value">{item.amountMinor > 0 ? formatMoney(item.amountMinor) : ''}</span>
              <div className="income-trend-track"><span style={{ height: item.amountMinor > 0 ? `${Math.max(3, item.share * 100)}%` : '3%' }} className={item.month === month ? 'current' : ''} /></div>
              <small>{monthLabel(item.month, true)}</small>
            </div>)}
          </div>}
      </SectionCard>

      <div className="income-overview-grid">
        <SectionCard title={COPY.income.repeating} subtitle={`${repeatingIncome.length} active`}>
          {repeatingIncome.length === 0 ? <p className="inline-empty">No recurring income set up. Add one from Recurring.</p> : <ul className="income-repeating-list">
              {repeatingIncome.map(item => <li key={item.id} className="income-repeating-item">
                <div className="income-repeating-main">
                  <strong>{item.name}</strong>
                  <small>Every {item.interval} month{item.interval > 1 ? 's' : ''} · {item.sourceName || 'Unknown source'}</small>
                </div>
                <strong>{formatMoney(item.amountMinor)}</strong>
              </li>)}
            </ul>}
        </SectionCard>

        <SectionCard title={COPY.income.oneOff} subtitle={`${oneTimeThisMonth.length} this month`}>
          {oneTimeThisMonth.length === 0 ? <p className="inline-empty">No one-off income this month.</p> : <ul className="income-oneoff-list">
              {oneTimeThisMonth.slice(0, 10).map(transaction => <li key={transaction.id} className="income-oneoff-item">
                <div className="income-oneoff-main">
                  <strong>{transaction.merchant || transaction.description}</strong>
                  <small>{transaction.payer ? `From ${transaction.payer}` : 'Unknown source'} · {formatDate(transaction.date)}</small>
                </div>
                <strong>+{formatMoney(transaction.amountMinor, transaction.currency)}</strong>
              </li>)}
              {oneTimeThisMonth.length > 10 && <li className="income-oneoff-more">+{oneTimeThisMonth.length - 10} more</li>}
            </ul>}
        </SectionCard>
      </div>

      <div className="income-actions-bar">
        <button type="button" className="button button-primary" onClick={() => openQuickAdd({ type: 'income' })}><Plus size={16} /> Add income</button>
        <button type="button" className="button button-secondary" onClick={() => setQuickRepayOpen(true)}><ArrowUpRight size={16} /> Quick friend repayment</button>
        <button type="button" className="button button-secondary" onClick={() => openQuickAdd({ type: 'transfer' })}><Wallet size={16} /> Move money</button>
      </div>

      <SectionCard title="Income history" subtitle={`${periodIncome.length} entries · ${PERIOD_LABELS[period]}`}>
        <div className="income-history-controls">
          <div className="search-field">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={search} onChange={event => { setSearch(event.target.value); setVisibleCount(80); }} placeholder="Search source, description, category, amount or date…" aria-label="Search income" />
            {search ? <button type="button" className="icon-button icon-button-small" aria-label="Clear search" onClick={() => setSearch('')}> <X size={14} /> </button> : null}
          </div>
          <select value={period} onChange={event => { setPeriod(event.target.value as IncomePeriod); setVisibleCount(80); }} aria-label="Income period">
            {(Object.keys(PERIOD_LABELS) as IncomePeriod[]).map(key => <option key={key} value={key}>{PERIOD_LABELS[key]}</option>)}
          </select>
          <select value={mode} onChange={event => { setMode(event.target.value as IncomeMode); setVisibleCount(80); }} aria-label="Income type">
            <option value="all">All income</option>
            <option value="recurring">Recurring</option>
            <option value="one-time">One-time</option>
          </select>
        </div>

        {periodIncome.length === 0 ? <EmptyState icon={<TrendingUp size={24} />} title={search || mode !== 'all' ? 'No matching income' : 'No income yet'} text={search || mode !== 'all' ? 'Adjust the search or filters.' : 'Add your salary, freelance payment or any other income.'} action={!search && mode === 'all' ? <button type="button" className="button button-primary" onClick={() => openQuickAdd({ type: 'income' })}><Plus size={16} /> Add income</button> : undefined} /> : <div className="income-history">
            {periodIncome.slice(0, visibleCount).map(transaction => {
              const category = transaction.categoryId ? categoryMap.get(transaction.categoryId) : undefined;
              const account = accountMap.get(transaction.accountId);
              return <article className="income-row" key={transaction.id}>
                <span className="income-row-icon"><ArrowUpRight size={16} /></span>
                <div className="income-row-main">
                  <strong>{transaction.merchant || transaction.description}</strong>
                  <small>{transaction.description}{transaction.payer ? ` · From ${transaction.payer}` : ''}{category ? ` · ${category.name}` : ''}{account ? ` · ${account.name}` : ''}</small>
                  <div className="tx-badges">
                    {isRecurringIncome(transaction) ? <Badge tone="info"><Repeat size={12} /> Recurring</Badge> : <Badge tone="neutral">One-time</Badge>}
                    {transaction.documentId ? <Badge tone="accent">Receipt attached</Badge> : null}
                    {transaction.excludedFromReports ? <Badge tone="warning">Excluded</Badge> : null}
                  </div>
                </div>
                <div className="income-row-amount">
                  <strong>+{formatMoney(transaction.amountMinor, transaction.currency)}</strong>
                  {transaction.currency !== 'EUR' ? <small>{formatMoney(transaction.baseAmountMinor)}</small> : null}
                </div>
                <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${transaction.description}`} onClick={() => setEditing(transaction)}><Pencil size={14} /></button>
              </article>;
            })}
            {periodIncome.length > visibleCount ? <button type="button" className="button button-secondary" onClick={() => setVisibleCount(current => current + 100)}>Show more income</button> : null}
          </div>}
      </SectionCard>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit income" size="lg">
        {editing ? <TransactionForm key={editing.id} initial={editing} onCancel={() => setEditing(null)} onSaved={() => setEditing(null)} /> : null}
      </Modal>

      <Modal open={quickRepayOpen} onClose={() => setQuickRepayOpen(false)} title="Quick friend repayment" size="md">
        <TransactionForm
          initial={{
            id: 'new-quick-repay',
            type: 'income',
            date: new Date().toISOString().slice(0, 10),
            month: new Date().toISOString().slice(0, 7),
            time: new Date().toTimeString().slice(0, 5),
            amountMinor: 0,
            currency: 'EUR',
            exchangeRate: 1,
            baseAmountMinor: 0,
            accountId: (accounts?.[0]?.id ?? ''),
            categoryId: undefined,
            projectId: undefined,
            merchant: undefined,
            merchantRaw: undefined,
            description: 'Friend repayment',
            notes: '',
            tags: [],
            paymentMethod: 'Cash',
            vatRate: undefined,
            vatAmountMinor: undefined,
            splits: undefined,
            items: undefined,
            documentId: undefined,
            refundOfId: undefined,
            recurringId: undefined,
            loanId: undefined,
            installmentNumber: undefined,
            excludedFromReports: false,
            cleared: false,
            source: 'manual',
            importHash: undefined,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            payer: '',
          }}
          onCancel={() => setQuickRepayOpen(false)}
          onSaved={() => setQuickRepayOpen(false)}
        />
      </Modal>
    </div>
  );
}