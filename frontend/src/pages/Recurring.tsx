import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Pause, Pencil, Play, Plus, Repeat, SkipForward, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { db } from '../db/db';
import type { RecurringItem, RecurringKind } from '../types';
import { availablePaymentMethods, CURRENCIES, FREQUENCIES, RECURRING_KINDS } from '../lib/constants';
import { addDays, formatDate, formatDuration, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney, parseAmountToMinor, toBaseMinor } from '../lib/money';
import { frequencyStep, recurringMonthlyEquivalent, upcomingRecurring } from '../lib/finance';
import { moveToTrash, recordAudit, recordRecurringPayment, skipRecurringOccurrence, snoozeRecurring, uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';
interface RecurringFormState {
  id?: string;
  name: string;
  kind: RecurringKind;
  amountText: string;
  currency: string;
  rateText: string;
  categoryId: string;
  accountId: string;
  paymentMethod: string;
  frequency: RecurringItem['frequency'];
  interval: string;
  nextDueDate: string;
  startDate: string;
  endDate: string;
  active: boolean;
  autoPost: boolean;
  merchant: string;
  notes: string;
}
function emptyForm(accountId: string, categoryId: string): RecurringFormState {
  return {
    id: undefined,
    name: '',
    kind: 'subscription',
    amountText: '',
    currency: 'EUR',
    rateText: '',
    categoryId,
    accountId,
    paymentMethod: "Direct debit",
    frequency: 'monthly',
    interval: '1',
    nextDueDate: todayISO(),
    startDate: todayISO(),
    endDate: '',
    active: true,
    autoPost: false,
    merchant: '',
    notes: ''
  };
}
function formFromItem(item: RecurringItem): RecurringFormState {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    amountText: (item.amountMinor / 100).toFixed(2).replace('.', ','),
    currency: item.currency,
    rateText: item.currency === 'EUR' ? '' : String(item.exchangeRate),
    categoryId: item.categoryId,
    accountId: item.accountId,
    paymentMethod: item.paymentMethod ?? "Direct debit",
    frequency: item.frequency,
    interval: String(item.interval),
    nextDueDate: item.nextDueDate,
    startDate: item.startDate,
    endDate: item.endDate ?? '',
    active: item.active,
    autoPost: item.autoPost,
    merchant: item.merchant ?? '',
    notes: item.notes ?? ''
  };
}
export default function Recurring() {
  const {
    rateFor,
    settings
  } = useSettings();
  const {
    notify
  } = useToast();
  const items = useLiveQuery(() => db.recurring.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<RecurringFormState>(emptyForm('', ''));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => Number(b.active) - Number(a.active) || a.nextDueDate.localeCompare(b.nextDueDate)), [items]);
  const active = sorted.filter(item => item.active);
  const inactive = sorted.filter(item => !item.active);
  const upcoming = useMemo(() => items ? upcomingRecurring(items, todayISO(), 45) : [], [items]);
  const overdue = upcoming.filter(entry => entry.overdue);
  const next30 = upcoming.filter(entry => entry.daysUntil <= 30 && !entry.overdue);
  const monthlyExpenses = active.filter(item => item.kind !== 'income').reduce((sum, item) => sum + recurringMonthlyEquivalent(item), 0);
  const monthlyIncome = active.filter(item => item.kind === 'income').reduce((sum, item) => sum + recurringMonthlyEquivalent(item), 0);
  const categoriesMap = new Map((categories ?? []).map(category => [category.id, category]));
  const accountsMap = new Map((accounts ?? []).map(account => [account.id, account]));
  function openCreate() {
    setError('');
    const firstExpenseCategory = categories?.find(category => category.type === 'expense');
    setForm(emptyForm(accounts?.[0]?.id ?? '', firstExpenseCategory?.id ?? ''));
    setFormOpen(true);
  }
  function openEdit(item: RecurringItem) {
    setError('');
    setForm(formFromItem(item));
    setFormOpen(true);
  }
  function changeKind(kind: RecurringKind) {
    const expectedType = kind === 'income' ? 'income' : 'expense';
    const category = categories?.find(entry => entry.id === form.categoryId);
    const nextCategory = category?.type === expectedType ? form.categoryId : categories?.find(entry => entry.type === expectedType)?.id ?? '';
    setForm({
      ...form,
      kind,
      categoryId: nextCategory,
      paymentMethod: kind === 'income' ? "Bank transfer" : form.paymentMethod
    });
  }
  async function saveItem() {
    const amountMinor = Math.abs(parseAmountToMinor(form.amountText) ?? 0);
    if (!form.name.trim()) return setError("Enter a name.");
    if (amountMinor <= 0) return setError("Enter an amount greater than 0.");
    if (!form.categoryId) return setError("Choose a category.");
    if (!form.accountId) return setError("Choose an account.");
    if (!form.nextDueDate) return setError("Choose the next due date.");
    if (form.endDate && form.endDate < form.nextDueDate) return setError("The end date falls before the next due date.");
    const interval = Math.max(1, Math.round(Number(form.interval) || 1));
    const exchangeRate = form.currency === 'EUR' ? 1 : Number(form.rateText.replace(',', '.'));
    if (form.currency !== 'EUR' && !(exchangeRate > 0)) return setError("Enter a valid exchange rate.");
    const timestamp = nowTimestamp();
    const existing = form.id ? items?.find(item => item.id === form.id) : undefined;
    const item: RecurringItem = {
      id: form.id ?? uid(),
      name: form.name.trim(),
      kind: form.kind,
      amountMinor,
      currency: form.currency,
      exchangeRate,
      baseAmountMinor: toBaseMinor(amountMinor, form.currency, exchangeRate),
      categoryId: form.categoryId,
      accountId: form.accountId,
      paymentMethod: form.paymentMethod,
      frequency: form.frequency,
      interval,
      nextDueDate: form.nextDueDate,
      startDate: form.startDate || form.nextDueDate,
      endDate: form.endDate || undefined,
      active: form.active,
      autoPost: form.autoPost,
      merchant: form.merchant.trim() || undefined,
      notes: form.notes.trim() || undefined,
      lastPaidDate: existing?.lastPaidDate,
      lastTransactionId: existing?.lastTransactionId,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    setSaving(true);
    try {
      await db.recurring.put(item);
      setFormOpen(false);
      notify(form.id ? "Payment updated." : "Recurring payment created.", 'success');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }
  async function payNow(item: RecurringItem) {
    if (!window.confirm(`Post "${item.name}" now as ${item.kind === 'income' ? "Income" : "Expense"} for ${formatMoney(item.amountMinor, item.currency)}?`)) return;
    setPayingId(item.id);
    try {
      const transaction = await recordRecurringPayment(item);
      notify(`Posted: ${formatMoney(transaction.amountMinor, transaction.currency)} ${item.kind === 'income' ? "Income" : "Expense"}. Next due: ${formatDate(item.frequency === 'weekly' ? addDays(item.nextDueDate, 7 * item.interval) : frequencyStep(item.nextDueDate, item.frequency, item.interval))}.`, 'success');
    } catch (payError) {
      notify(payError instanceof Error ? payError.message : "Transaction failed.", 'error');
    } finally {
      setPayingId(null);
    }
  }
  async function toggleActive(item: RecurringItem) {
    await db.recurring.update(item.id, {
      active: !item.active,
      updatedAt: nowTimestamp()
    });
    notify(item.active ? "Payment paused." : "Payment reactivated.");
  }
  async function toggleAutoPost(item: RecurringItem) {
    await db.recurring.update(item.id, {
      autoPost: !item.autoPost,
      updatedAt: nowTimestamp()
    });
    notify(item.autoPost ? "Auto-post disabled." : "Auto-post enabled.");
  }
  async function skipItem(item: RecurringItem) {
    const skippedDate = item.nextDueDate;
    await skipRecurringOccurrence(item);
    notify(`${item.name} skipped for ${formatDate(skippedDate)}.`, 'success');
  }

  async function snoozeItem(item: RecurringItem) {
    const until = addDays(item.nextDueDate, 7);
    await snoozeRecurring(item, until);
    notify(`${item.name} snoozed until ${formatDate(until)}.`, 'success');
  }

  async function deleteItem(item: RecurringItem) {
    if (!window.confirm(`Delete "${item.name}"? Existing transactions will be kept and the item can be restored from Trash.`)) return;
    await moveToTrash('recurring', item.id, item.name, item);
    await db.recurring.delete(item.id);
    await recordAudit('trash', item.id, 'delete', `Recurring item moved to trash: ${item.name}`);
    notify("Recurring payment moved to trash.", 'success');
  }
  if (!items || !categories || !accounts) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  const categoryOptions = categories.filter(category => !category.archived && category.type === (form.kind === 'income' ? 'income' : 'expense')).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const previewDates = form.nextDueDate ? Array.from({
    length: 4
  }, (_value, index) => {
    let date = form.nextDueDate;
    for (let step = 0; step < index; step += 1) {
      date = frequencyStep(date, form.frequency, Math.max(1, Number(form.interval) || 1));
    }
    return date;
  }) : [];
  return <div className="page">
      <PageHeader title="Recurring payments" subtitle="Rent, subscriptions, insurance and regular income in one place, with due date reminders." actions={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> New payment</button>} />
      

      <div className="kpi-grid">
        <StatCard label="Monthly fixed costs" value={formatMoney(monthlyExpenses)} icon={<TrendingDown size={19} />} tone="negative" detail={`${active.filter(item => item.kind !== 'income').length} active items`} />
        <StatCard label="Monthly income" value={formatMoney(monthlyIncome)} icon={<TrendingUp size={19} />} tone="positive" detail="recurring expected" />
        <StatCard label="Next 30 days" value={String(next30.length)} icon={<CalendarClock size={19} />} detail={overdue.length > 0 ? `${overdue.length} overdue` : "nothing overdue"} tone={overdue.length > 0 ? 'negative' : 'default'} />
        <StatCard label="Auto-post" value={settings.autoPostRecurring ? "Active" : "Off"} icon={<Repeat size={19} />} detail={<Link to="/settings" className="text-link">Change in settings</Link>} />
      </div>

      {overdue.length > 0 ? <div className="alert alert-warning" role="status">
          <AlertTriangle size={17} />
          <span>{overdue.length} payment(s) are overdue. Post or pause?</span>
        </div> : null}

      <div className="recurring-layout">
        <SectionCard title="Active payments" subtitle={`${active.length} item${active.length === 1 ? '' : 's'} · ${formatMoney(monthlyExpenses)} per month`}>
          {sorted.length === 0 ? <EmptyState icon={<Repeat size={24} />} title="No recurring payments yet" text="Add rent, streaming subscriptions or your salary and keep every due date in view." action={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> First payment</button>} /> : active.length === 0 ? <p className="inline-empty">All payments are paused.</p> : <div className="recurring-list">
              {active.map(item => {
            const category = categoriesMap.get(item.categoryId);
            const account = accountsMap.get(item.accountId);
            const dueEntry = upcoming.find(entry => entry.item.id === item.id);
            return <article className={`recurring-row ${dueEntry?.overdue ? 'overdue' : ''}`} key={item.id}>
                    <div className="recurring-date">
                      <span>{formatDate(item.nextDueDate).slice(0, 5)}</span>
                      <small>{dueEntry ? formatDuration(dueEntry.daysUntil) : item.frequency === 'yearly' ? "yearly" : 'planned'}</small>
                    </div>
                    <div className="recurring-main">
                      <div className="recurring-title">
                        <strong>{item.name}</strong>
                        <Badge tone={item.kind === 'income' ? 'success' : 'neutral'}>
                          {RECURRING_KINDS.find(kind => kind.value === item.kind)?.label}
                        </Badge>
                        {dueEntry?.overdue ? <Badge tone="danger">Overdue</Badge> : null}
                        {item.autoPost && settings.autoPostRecurring ? <Badge tone="info">Auto</Badge> : null}
                      </div>
                      <small>
                        {category?.name ?? "Without category"} · {account?.name ?? "Unknown account"} ·{' '}
                        {FREQUENCIES.find(frequency => frequency.value === item.frequency)?.label.toLowerCase()}
                        {item.interval > 1 ? ` (every ${item.interval})` : ''}
                        {item.currency !== 'EUR' ? ` · ${formatMoney(item.baseAmountMinor)}` : ''}
                      </small>
                      {item.endDate ? <small className="muted">Ends on {formatDate(item.endDate)}</small> : null}
                    </div>
                    <div className="recurring-amount">
                      <strong className={item.kind === 'income' ? 'text-positive' : ''}>
                        {item.kind === 'income' ? '+' : '−'}{formatMoney(item.amountMinor, item.currency)}
                      </strong>
                      <small>≈ {formatMoney(recurringMonthlyEquivalent(item))}/month</small>
                    </div>
                    <div className="row-actions recurring-actions">
                      <button type="button" className="button button-secondary button-small" disabled={payingId === item.id} onClick={() => void payNow(item)}>
                        {payingId === item.id ? <Clock size={14} className="spin" /> : <CheckCircle2 size={14} />} Post
                      </button>
                      <button type="button" className="icon-button icon-button-small" title="Skip this occurrence" aria-label={`Skip ${item.name} once`} onClick={() => void skipItem(item)}><SkipForward size={15} /></button>
                      <button type="button" className="icon-button icon-button-small" title="Snooze by one week" aria-label={`Snooze ${item.name} by one week`} onClick={() => void snoozeItem(item)}><CalendarClock size={15} /></button>
                      <button type="button" className="icon-button icon-button-small" title="Edit" aria-label={`Edit ${item.name}`} onClick={() => openEdit(item)}><Pencil size={15} /></button>
                      <button type="button" className={`icon-button icon-button-small ${item.autoPost ? 'active' : ''}`} title="Toggle auto-post" aria-label="Toggle auto-post" onClick={() => void toggleAutoPost(item)}><Repeat size={15} /></button>
                      <button type="button" className="icon-button icon-button-small" title="Pause" aria-label={`Pause ${item.name}`} onClick={() => void toggleActive(item)}><Pause size={15} /></button>
                      <button type="button" className="icon-button icon-button-small danger" title="Delete" aria-label={`${item.name} delete`} onClick={() => void deleteItem(item)}><Trash2 size={15} /></button>
                    </div>
                  </article>;
          })}
            </div>}
        </SectionCard>

        <SectionCard title="Due date calendar" subtitle="The next 45 days">
          {upcoming.length === 0 ? <p className="inline-empty">No due dates in the next 45 days.</p> : <ul className="due-list">
              {upcoming.slice(0, 10).map(entry => <li key={`${entry.item.id}-${entry.dueDate}`} className={entry.overdue ? 'overdue' : ''}>
                  <span className={`due-dot ${entry.overdue ? 'danger' : entry.daysUntil <= 7 ? 'warning' : ''}`} />
                  <div>
                    <strong>{entry.item.name}</strong>
                    <small>{formatDate(entry.dueDate)} · {formatDuration(entry.daysUntil)}</small>
                  </div>
                  <span>{formatMoney(entry.item.baseAmountMinor)}</span>
                </li>)}
            </ul>}
          {settings.autoPostRecurring ? <p className="field-hint">Auto-post is enabled globally. Items marked Auto are posted at app start when due.</p> : <p className="field-hint">Auto-post is disabled globally. You can post payments manually with Post. <Link to="/settings" className="text-link">Activate</Link></p>}
        </SectionCard>
      </div>

      {inactive.length > 0 ? <SectionCard title="Paused payments" subtitle={`${inactive.length} Item`}>
          <div className="recurring-list">
            {inactive.map(item => <article className="recurring-row muted" key={item.id}>
                <div className="recurring-date"><span>{formatDate(item.nextDueDate).slice(0, 5)}</span><small>paused</small></div>
                <div className="recurring-main">
                  <div className="recurring-title"><strong>{item.name}</strong><Badge tone="neutral">Paused</Badge></div>
                  <small>{categoriesMap.get(item.categoryId)?.name ?? "Without category"} · {formatMoney(item.amountMinor, item.currency)}</small>
                </div>
                <div className="row-actions">
                  <button type="button" className="button button-secondary button-small" onClick={() => void toggleActive(item)}><Play size={14} /> Continue</button>
                  <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${item.name}`} onClick={() => openEdit(item)}><Pencil size={15} /></button>
                  <button type="button" className="icon-button icon-button-small danger" aria-label={`${item.name} delete`} onClick={() => void deleteItem(item)}><Trash2 size={15} /></button>
                </div>
              </article>)}
          </div>
        </SectionCard> : null}

      <p className="page-note">
        Monthly equivalents smooth weekly, quarterly and yearly payments for comparison. Auto-posting is optional and fully local.
      </p>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? "Edit payment" : "New recurring payment"} size="lg">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="recurring-name" required>
            <input id="recurring-name" value={form.name} onChange={event => setForm({
            ...form,
            name: event.target.value
          })} placeholder="e.g. Netflix" />
          </Field>
          <Field label="Type" htmlFor="recurring-kind">
            <select id="recurring-kind" value={form.kind} onChange={event => changeKind(event.target.value as RecurringKind)}>
              {RECURRING_KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
            </select>
          </Field>
          <Field label="Amount" htmlFor="recurring-amount" required>
            <input id="recurring-amount" inputMode="decimal" value={form.amountText} onChange={event => setForm({
            ...form,
            amountText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Currency" htmlFor="recurring-currency">
            <select id="recurring-currency" value={form.currency} onChange={event => {
            const currency = event.target.value;
            const nextRate = rateFor(currency);
            setForm({
              ...form,
              currency,
              rateText: currency === 'EUR' ? '' : nextRate > 0 ? String(nextRate) : ''
            });
          }}>
              
              {CURRENCIES.map(currency => <option key={currency.code} value={currency.code}>{currency.code}</option>)}
            </select>
          </Field>
          {form.currency !== 'EUR' ? <Field label={`Rate (1 EUR = ${form.currency})`} htmlFor="recurring-rate">
              <input id="recurring-rate" inputMode="decimal" value={form.rateText} onChange={event => setForm({
            ...form,
            rateText: event.target.value
          })} />
            </Field> : null}
          <Field label="Category" htmlFor="recurring-category" required>
            <select id="recurring-category" value={form.categoryId} onChange={event => setForm({
            ...form,
            categoryId: event.target.value
          })}>
              <option value="">Choose category</option>
              {categoryOptions.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="Account" htmlFor="recurring-account" required>
            <select id="recurring-account" value={form.accountId} onChange={event => setForm({
            ...form,
            accountId: event.target.value
          })}>
              <option value="">Choose account</option>
              {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </Field>
          <Field label="Payment method" htmlFor="recurring-payment">
            <select id="recurring-payment" value={form.paymentMethod} onChange={event => setForm({
            ...form,
            paymentMethod: event.target.value
          })}>
              {availablePaymentMethods(settings).map(method => <option key={method} value={method}>{method}</option>)}
            </select>
          </Field>
          <Field label="Interval" htmlFor="recurring-frequency">
            <select id="recurring-frequency" value={form.frequency} onChange={event => setForm({
            ...form,
            frequency: event.target.value as RecurringItem['frequency']
          })}>
              {FREQUENCIES.map(frequency => <option key={frequency.value} value={frequency.value}>{frequency.label}</option>)}
            </select>
          </Field>
          <Field label="Every X intervals" htmlFor="recurring-interval">
            <input id="recurring-interval" inputMode="numeric" value={form.interval} onChange={event => setForm({
            ...form,
            interval: event.target.value.replace(/\D/g, '') || '1'
          })} />
          </Field>
          <Field label="Next due date" htmlFor="recurring-due" required>
            <input id="recurring-due" type="date" value={form.nextDueDate} onChange={event => setForm({
            ...form,
            nextDueDate: event.target.value
          })} />
          </Field>
          <Field label="Start date" htmlFor="recurring-start">
            <input id="recurring-start" type="date" value={form.startDate} onChange={event => setForm({
            ...form,
            startDate: event.target.value
          })} />
          </Field>
          <Field label="End date (optional)" htmlFor="recurring-end">
            <input id="recurring-end" type="date" value={form.endDate} onChange={event => setForm({
            ...form,
            endDate: event.target.value
          })} />
          </Field>
          <Field label="Merchant / payee" htmlFor="recurring-merchant">
            <input id="recurring-merchant" value={form.merchant} onChange={event => setForm({
            ...form,
            merchant: event.target.value
          })} />
          </Field>
          <Field label="Note" htmlFor="recurring-notes">
            <input id="recurring-notes" value={form.notes} onChange={event => setForm({
            ...form,
            notes: event.target.value
          })} />
          </Field>
          <div className="recurring-preview field-full">
            <span>Next dates:</span>
            {previewDates.map(date => <Badge key={date} tone="neutral">{formatDate(date)}</Badge>)}
            {form.amountText ? <span className="muted">≈ {formatMoney(recurringMonthlyEquivalent({
              ...emptyFormItem(),
              amountMinor: Math.abs(parseAmountToMinor(form.amountText) ?? 0),
              currency: form.currency,
              exchangeRate: form.currency === 'EUR' ? 1 : Number(form.rateText.replace(',', '.')) || 1,
              frequency: form.frequency,
              interval: Math.max(1, Number(form.interval) || 1),
              baseAmountMinor: toBaseMinor(Math.abs(parseAmountToMinor(form.amountText) ?? 0), form.currency, form.currency === 'EUR' ? 1 : Number(form.rateText.replace(',', '.')) || 1)
            }))}/month</span> : null}
          </div>
          <label className="checkbox-field">
            <input type="checkbox" checked={form.active} onChange={event => setForm({
            ...form,
            active: event.target.checked
          })} />
            <span>Active</span>
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={form.autoPost} onChange={event => setForm({
            ...form,
            autoPost: event.target.checked
          })} />
            <span>Post automatically when due</span>
          </label>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setFormOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveItem()} disabled={saving}>{saving ? "Saving..." : "Save"}</button>
        </div>
      </Modal>
    </div>;
}
function emptyFormItem(): RecurringItem {
  const now = nowTimestamp();
  return {
    id: 'preview',
    name: 'preview',
    kind: 'other',
    amountMinor: 0,
    currency: 'EUR',
    exchangeRate: 1,
    baseAmountMinor: 0,
    categoryId: '',
    accountId: '',
    frequency: 'monthly',
    interval: 1,
    nextDueDate: todayISO(),
    startDate: todayISO(),
    active: true,
    autoPost: false,
    createdAt: now,
    updatedAt: now
  };
}
