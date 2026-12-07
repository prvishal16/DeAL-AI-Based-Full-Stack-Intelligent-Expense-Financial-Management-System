import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, CircleDollarSign, Pause, Play, Repeat, SkipForward, TrendingUp } from 'lucide-react';
import { db } from '../db/db';
import type { RecurringItem } from '../types';
import { addDays, diffDays, formatDate, formatDuration, todayISO } from '../lib/dates';
import { formatMoney, formatPercent } from '../lib/money';
import { frequencyStep, recurringMonthlyEquivalent, recurringOccurrencesBetween } from '../lib/finance';
import { recordRecurringPayment, skipRecurringOccurrence, snoozeRecurring } from '../lib/actions';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, PageHeader, SectionCard, StatCard } from '../components/ui';

export default function Subscriptions() {
  const { notify } = useToast();
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const [postingId, setPostingId] = useState('');
  const subscriptions = useMemo(() => (recurring ?? [])
    .filter(item => item.kind === 'subscription')
    .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)), [recurring]);
  const active = subscriptions.filter(item => item.active);
  const monthlyTotal = active.reduce((sum, item) => sum + recurringMonthlyEquivalent(item), 0);
  const yearlyTotal = active.reduce((sum, item) => sum + recurringMonthlyEquivalent(item) * 12, 0);
  const next30 = active.filter(item => item.nextDueDate <= addDays(todayISO(), 30));
  const dueNext7 = active.filter(item => item.nextDueDate <= addDays(todayISO(), 7));
  const renewals = useMemo(() => active
    .flatMap(item => recurringOccurrencesBetween(item, todayISO(), addDays(todayISO(), 60)).map(date => ({ item, date })))
    .sort((a, b) => a.date.localeCompare(b.date)), [active]);

  function priceChange(item: RecurringItem): number | null {
    const payments = (transactions ?? [])
      .filter(transaction => transaction.recurringId === item.id)
      .sort((a, b) => b.date.localeCompare(a.date));
    if (payments.length < 2) return null;
    const latest = payments[0].baseAmountMinor;
    const previous = payments.slice(1, 4).reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0) / Math.min(3, payments.length - 1);
    if (previous <= 0) return null;
    return (latest - previous) / previous;
  }

  async function post(item: RecurringItem) {
    setPostingId(item.id);
    try {
      await recordRecurringPayment(item);
      notify(`${item.name} posted.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'The subscription could not be posted.', 'error');
    } finally {
      setPostingId('');
    }
  }

  async function skip(item: RecurringItem) {
    await skipRecurringOccurrence(item);
    notify(`${item.name} skipped for ${formatDate(item.nextDueDate)}.`, 'success');
  }

  async function snooze(item: RecurringItem) {
    const until = addDays(item.nextDueDate, 7);
    await snoozeRecurring(item, until);
    notify(`${item.name} snoozed until ${formatDate(until)}.`, 'success');
  }

  async function toggle(item: RecurringItem) {
    await db.recurring.update(item.id, { active: !item.active });
    notify(item.active ? 'Subscription paused.' : 'Subscription resumed.', 'success');
  }

  return <div className="page">
    <PageHeader
      title="Subscriptions"
      subtitle="Track recurring subscriptions, renewal dates and price changes separately from other bills."
      actions={<Link to="/recurring" className="button button-primary"><Repeat size={16} /> Manage recurring</Link>}
    />

    <div className="stat-grid four">
      <StatCard label="Monthly cost" value={formatMoney(monthlyTotal)} detail={`${active.length} active subscription(s)`} icon={<CircleDollarSign size={19} />} tone="negative" />
      <StatCard label="Annual cost" value={formatMoney(yearlyTotal)} detail="Monthly equivalents × 12" tone="negative" />
      <StatCard label="Due in 7 days" value={dueNext7.length} detail={dueNext7.length > 0 ? formatMoney(dueNext7.reduce((sum, item) => sum + item.baseAmountMinor, 0)) : 'Nothing due'} icon={<CalendarClock size={19} />} />
      <StatCard label="Due in 30 days" value={next30.length} detail={formatMoney(next30.reduce((sum, item) => sum + item.baseAmountMinor, 0))} />
    </div>

    {subscriptions.length === 0 ? <SectionCard title="No subscriptions yet">
      <EmptyState icon={<Repeat size={22} />} title="Track your subscriptions" text="Add a recurring item with the type Subscription to see renewal dates, annual cost and price changes here." action={<Link to="/recurring" className="button button-primary">Add a subscription</Link>} />
    </SectionCard> : <>
      <SectionCard title="Renewal calendar" subtitle="Next 60 days">
        <div className="renewal-strip" tabIndex={0}>
          {renewals.slice(0, 18).map(occurrence => <div className={`renewal-chip ${occurrence.date < todayISO() ? 'overdue' : ''}`} key={`${occurrence.item.id}-${occurrence.date}`}>
            <span>{formatDate(occurrence.date)}</span>
            <strong>{occurrence.item.name}</strong>
            <small>{formatMoney(occurrence.item.baseAmountMinor)}</small>
          </div>)}
          {renewals.length === 0 ? <p className="inline-empty">No renewals in the next 60 days.</p> : null}
        </div>
      </SectionCard>

      <SectionCard title="Subscription list" subtitle={`${subscriptions.length} total · ${active.length} active`}>
        <div className="table-scroll" tabIndex={0}>
          <table className="data-table">
            <caption className="sr-only">Subscription list</caption>
            <thead><tr><th>Subscription</th><th>Next renewal</th><th className="align-right">Monthly</th><th className="align-right">Yearly</th><th>Price change</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {subscriptions.map(item => {
                const change = priceChange(item);
                const renewal = item.snoozedUntil && item.snoozedUntil > item.nextDueDate ? item.snoozedUntil : item.nextDueDate;
                return <tr key={item.id} className={item.active ? '' : 'row-muted'}>
                  <td data-label="Subscription">
                    <strong>{item.name}</strong>
                    <small className="table-sub">{item.merchant || item.frequency} · {item.paymentMethod || 'Payment method not set'}</small>
                  </td>
                  <td data-label="Next renewal">
                    <span className={renewal < todayISO() ? 'text-negative' : ''}>{formatDate(renewal)}</span>
                    <small className="table-sub">{formatDuration(diffDays(renewal, todayISO()))}</small>
                  </td>
                  <td data-label="Monthly" className="align-right">{formatMoney(recurringMonthlyEquivalent(item))}</td>
                  <td data-label="Yearly" className="align-right">{formatMoney(recurringMonthlyEquivalent(item) * 12)}</td>
                  <td data-label="Price change">{change === null ? <span className="muted">No history</span> : Math.abs(change) < 0.01 ? <Badge tone="neutral">Stable</Badge> : <span className={change > 0 ? 'text-negative price-change' : 'text-positive price-change'}><TrendingUp size={13} className={change < 0 ? 'flip-vertical' : ''} /> {formatPercent(change * 100)}</span>}</td>
                  <td data-label="Status">{item.active ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Paused</Badge>}{item.snoozedUntil && item.snoozedUntil >= todayISO() ? <small className="table-sub">Snoozed</small> : null}</td>
                  <td>
                    <div className="row-actions">
                      <button type="button" className="button button-secondary button-small" disabled={postingId === item.id} onClick={() => void post(item)}>{item.active ? 'Post' : 'Post once'}</button>
                      <button type="button" className="icon-button" aria-label={`Skip next ${item.name}`} onClick={() => void skip(item)}><SkipForward size={15} /></button>
                      <button type="button" className="icon-button" aria-label={`Snooze ${item.name} by one week`} onClick={() => void snooze(item)}><CalendarClock size={15} /></button>
                      <button type="button" className="icon-button" aria-label={item.active ? `Pause ${item.name}` : `Resume ${item.name}`} onClick={() => void toggle(item)}>{item.active ? <Pause size={15} /> : <Play size={15} />}</button>
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Upcoming payments" subtitle="Active subscriptions only">
        <div className="stack-list">
          {active.slice(0, 8).map(item => <div className="stack-row" key={item.id}>
            <span className="stack-date">{formatDate(item.nextDueDate)}</span>
            <div><strong>{item.name}</strong><small>{formatDuration(diffDays(item.nextDueDate, todayISO()))} · next after {formatDate(frequencyStep(item.nextDueDate, item.frequency, item.interval))}</small></div>
            <strong>{formatMoney(item.baseAmountMinor)}</strong>
          </div>)}
        </div>
      </SectionCard>
    </>}
  </div>;
}
