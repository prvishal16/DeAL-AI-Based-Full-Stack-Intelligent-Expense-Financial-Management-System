import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarRange, ChevronLeft, ChevronRight, Pencil, Plus, Sparkles, Target, Trash2 } from 'lucide-react';
import { db } from '../db/db';
import type { Budget, MonthKey } from '../types';
import { addMonthsToKey, currentMonth, endOfMonth, formatDate, monthLabel, nowTimestamp, startOfMonth, todayISO } from '../lib/dates';
import { formatMoney, formatPercent, parseAmountToMinor } from '../lib/money';
import { budgetStatus, budgetsForMonth, monthSummary, type BudgetStatus } from '../lib/finance';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, ProgressBar, SectionCard, StatCard } from '../components/ui';
interface BudgetFormState {
  id?: string;
  name: string;
  scope: 'overall' | 'category';
  categoryId: string;
  amountText: string;
  period: 'month' | 'range';
  month: MonthKey;
  startDate: string;
  endDate: string;
  rollover: boolean;
}
function emptyForm(month: MonthKey): BudgetFormState {
  return {
    id: undefined,
    name: "Monthly budget",
    scope: 'overall',
    categoryId: '',
    amountText: '',
    period: 'month',
    month,
    startDate: startOfMonth(month),
    endDate: endOfMonth(month),
    rollover: false
  };
}
function formFromBudget(budget: Budget): BudgetFormState {
  return {
    id: budget.id,
    name: budget.name,
    scope: budget.scope,
    categoryId: budget.categoryId ?? '',
    amountText: (budget.amountMinor / 100).toFixed(2).replace('.', ','),
    period: budget.period,
    month: budget.month ?? currentMonth(),
    startDate: budget.startDate ?? startOfMonth(budget.month ?? currentMonth()),
    endDate: budget.endDate ?? endOfMonth(budget.month ?? currentMonth()),
    rollover: budget.rollover
  };
}
function statusTone(status: BudgetStatus): 'accent' | 'warning' | 'danger' | 'success' {
  if (status.isOver) return 'danger';
  if (status.isNearLimit) return 'warning';
  if (status.percent < 50) return 'success';
  return 'accent';
}
export default function Budgets() {
  const {
    notify
  } = useToast();
  const [month, setMonth] = useState(currentMonth());
  const budgets = useLiveQuery(() => db.budgets.toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter(category => !category.archived && category.type === 'expense').toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<BudgetFormState>(emptyForm(month));
  const [error, setError] = useState('');
  const monthBudgets = useMemo(() => budgets ? budgetsForMonth(budgets, month) : [], [budgets, month]);
  const rangeBudgets = useMemo(() => (budgets ?? []).filter(budget => budget.period === 'range' && budget.startDate && budget.endDate && budget.startDate <= endOfMonth(month) && budget.endDate >= startOfMonth(month)), [budgets, month]);
  const visibleBudgets = [...monthBudgets, ...rangeBudgets];
  const statuses = useMemo(() => budgets && transactions ? visibleBudgets.map(budget => budgetStatus(budget, budgets, transactions)) : [], [budgets, transactions, visibleBudgets]);
  const overallStatus = statuses.find(status => status.budget.scope === 'overall');
  const categoryStatuses = statuses.filter(status => status.budget.scope === 'category').sort((a, b) => b.percent - a.percent);
  const totalLimit = overallStatus?.limitMinor ?? statuses.filter(status => status.budget.scope === 'category').reduce((sum, status) => sum + status.limitMinor, 0);
  const totalSpent = overallStatus?.spentMinor ?? statuses.filter(status => status.budget.scope === 'category').reduce((sum, status) => sum + status.spentMinor, 0);
  const totalRemaining = totalLimit - totalSpent;
  const categoriesMap = new Map((categories ?? []).map(category => [category.id, category]));
  const history = useMemo(() => {
    if (!budgets || !transactions || !categories) return [];
    return Array.from({
      length: 6
    }, (_value, index) => {
      const historyMonth = addMonthsToKey(month, index - 5);
      const monthly = budgetsForMonth(budgets, historyMonth);
      const overall = monthly.find(budget => budget.scope === 'overall');
      const summary = monthSummary(transactions, historyMonth, categories, {
        referenceDate: endOfMonth(historyMonth)
      });
      const limit = overall ? budgetStatus(overall, budgets, transactions).limitMinor : monthly.reduce((sum, budget) => sum + budget.amountMinor, 0);
      const spent = overall ? budgetStatus(overall, budgets, transactions).spentMinor : monthly.filter(budget => budget.scope === 'category').reduce((sum, budget) => sum + budgetStatus(budget, budgets, transactions).spentMinor, 0);
      return {
        month: historyMonth,
        limit,
        spent: limit > 0 ? spent : summary.netSpendMinor,
        hasLimit: limit > 0
      };
    });
  }, [budgets, transactions, categories, month]);
  function openCreate(scope: 'overall' | 'category' = 'overall') {
    setError('');
    const next = emptyForm(month);
    if (scope === 'category') {
      next.scope = 'category';
      next.name = categories?.[0]?.name ?? "Category budget";
      next.categoryId = categories?.[0]?.id ?? '';
    }
    setForm(next);
    setFormOpen(true);
  }
  function openEdit(budget: Budget) {
    setError('');
    setForm(formFromBudget(budget));
    setFormOpen(true);
  }
  async function saveBudget() {
    const amountMinor = Math.abs(parseAmountToMinor(form.amountText) ?? 0);
    if (!form.name.trim()) {
      setError("Enter a name.");
      return;
    }
    if (amountMinor <= 0) {
      setError("Enter an amount greater than 0.");
      return;
    }
    if (form.scope === 'category' && !form.categoryId) {
      setError("Choose a category.");
      return;
    }
    if (form.period === 'range' && (!form.startDate || !form.endDate || form.startDate > form.endDate)) {
      setError("Enter a valid period.");
      return;
    }
    const existing = form.id ? budgets?.find(budget => budget.id === form.id) : budgets?.find(budget => budget.period === 'month' && budget.month === form.month && budget.scope === form.scope && (form.scope === 'overall' || budget.categoryId === form.categoryId) && form.period === 'month');
    if (!form.id && existing) {
      setError("A budget already exists for this category this month.");
      return;
    }
    const timestamp = nowTimestamp();
    const budget: Budget = {
      id: form.id ?? uid(),
      name: form.name.trim(),
      scope: form.scope,
      categoryId: form.scope === 'category' ? form.categoryId : undefined,
      amountMinor,
      period: form.period,
      month: form.period === 'month' ? form.month : undefined,
      startDate: form.period === 'range' ? form.startDate : undefined,
      endDate: form.period === 'range' ? form.endDate : undefined,
      rollover: form.rollover,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    await db.budgets.put(budget);
    setFormOpen(false);
    notify(form.id ? "Budget updated." : "Budget created.", 'success');
  }
  async function deleteBudget(budget: Budget) {
    if (!window.confirm(`Delete budget “${budget.name}”? It can be restored from Trash.`)) return;
    await moveToTrash('budget', budget.id, budget.name, budget);
    await db.budgets.delete(budget.id);
    await recordAudit('trash', budget.id, 'delete', `Budget moved to trash: ${budget.name}`);
    notify("Budget moved to trash.", 'success');
  }
  async function createSuggestions() {
    if (!budgets || !transactions || !categories) return;
    const months = [1, 2, 3].map(offset => addMonthsToKey(month, -offset));
    const averages = new Map<string, number>();
    let totalAverage = 0;
    for (const previousMonth of months) {
      const summary = monthSummary(transactions, previousMonth, categories, {
        referenceDate: endOfMonth(previousMonth)
      });
      totalAverage += summary.netSpendMinor / months.length;
      for (const slice of summary.byCategory) {
        if (!slice.categoryId || slice.amountMinor <= 0) continue;
        averages.set(slice.categoryId, (averages.get(slice.categoryId) ?? 0) + slice.amountMinor / months.length);
      }
    }
    const timestamp = nowTimestamp();
    const candidates: Budget[] = [];
    const hasOverall = monthBudgets.some(budget => budget.scope === 'overall');
    if (!hasOverall && totalAverage > 0) {
      candidates.push({
        id: uid(),
        name: `Monthly budget ${monthLabel(month)}`,
        scope: 'overall',
        amountMinor: Math.round(totalAverage / 100) * 100,
        period: 'month',
        month,
        rollover: false,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    }
    for (const [categoryId, average] of averages.entries()) {
      if (average < 100) continue;
      if (monthBudgets.some(budget => budget.categoryId === categoryId && budget.scope === 'category')) continue;
      const category = categoriesMap.get(categoryId);
      if (!category) continue;
      candidates.push({
        id: uid(),
        name: category.name,
        scope: 'category',
        categoryId,
        amountMinor: Math.round(average / 100) * 100,
        period: 'month',
        month,
        rollover: false,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    }
    if (candidates.length === 0) {
      notify("No new suggestions — budgets already exist or there is not enough spending.");
      return;
    }
    if (!window.confirm(`${candidates.length} Create budget suggestions from the 3-month average?`)) return;
    await db.budgets.bulkPut(candidates);
    notify(`${candidates.length} budget(s) suggested and created.`, 'success');
  }
  if (!budgets || !categories || !transactions) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  const isToday = month === currentMonth();
  return <div className="page">
      <PageHeader title="Budgets" subtitle="Monthly limits per category or overall. Remaining budgets can roll over to the next month." actions={<>
            <button type="button" className="button button-secondary" onClick={() => void createSuggestions()}><Sparkles size={16} /> Suggestions</button>
            <button type="button" className="button button-primary" onClick={() => openCreate('overall')}><Plus size={16} /> Budget</button>
          </>} />
      

      <div className="budget-head">
        <div className="month-switcher" aria-label="Select budget month">
          <button type="button" className="icon-button" aria-label="Previous month" onClick={() => setMonth(addMonthsToKey(month, -1))}><ChevronLeft size={18} /></button>
          <span>{monthLabel(month)}</span>
          <button type="button" className="icon-button" aria-label="Next month" onClick={() => setMonth(addMonthsToKey(month, 1))}><ChevronRight size={18} /></button>
        </div>
        {!isToday ? <button type="button" className="text-button" onClick={() => setMonth(currentMonth())}>Today</button> : null}
      </div>

      <div className="kpi-grid">
        <StatCard label={overallStatus ? "Overall budget" : "Category budgets"} value={totalLimit > 0 ? formatMoney(totalLimit) : "No budget"} detail={overallStatus ? `${formatPercent(overallStatus.percent, 0)} used` : `${statuses.length} individual budgets`} icon={<Target size={19} />} footer={totalLimit > 0 ? <ProgressBar value={totalSpent / Math.max(1, totalLimit) * 100} tone={totalRemaining < 0 ? 'danger' : totalRemaining < totalLimit * 0.2 ? 'warning' : 'accent'} /> : undefined} />
        
        <StatCard label="Spent" value={formatMoney(totalSpent)} detail="net including refunds" tone={totalRemaining < 0 ? 'negative' : 'default'} />
        <StatCard label="Available" value={formatMoney(totalRemaining)} detail={totalLimit > 0 ? "until month end" : "Create a budget first"} tone={totalRemaining < 0 ? 'negative' : 'positive'} />
        <StatCard label="Budgets" value={String(statuses.length)} detail="active this month" />
      </div>

      {statuses.length === 0 ? <SectionCard>
          <EmptyState icon={<Target size={24} />} title={`No budget yet for ${monthLabel(month)}`} text="Create an overall budget or use automatic suggestions from the last three months." action={<div className="inline-actions">
                <button type="button" className="button button-primary" onClick={() => openCreate('overall')}><Plus size={16} /> Overall budget</button>
                <button type="button" className="button button-secondary" onClick={() => void createSuggestions()}><Sparkles size={16} /> Suggestions</button>
              </div>} />
        
        </SectionCard> : <div className="budget-layout">
          {overallStatus ? <SectionCard title="Overall budget" subtitle={overallStatus.budget.name} action={<div className="row-actions">
                <button type="button" className="icon-button icon-button-small" aria-label="Edit overall budget" onClick={() => openEdit(overallStatus.budget)}><Pencil size={15} /></button>
                <button type="button" className="icon-button icon-button-small danger" aria-label="Delete overall budget" onClick={() => void deleteBudget(overallStatus.budget)}><Trash2 size={15} /></button>
              </div>}>
              <BudgetProgress status={overallStatus} compact={false} />
            </SectionCard> : <SectionCard title="Overall budget" subtitle="Not set yet">
              <p className="inline-empty">You are currently using category budgets only.</p>
              <button type="button" className="button button-secondary button-small" onClick={() => openCreate('overall')}><Plus size={15} /> Create overall budget</button>
            </SectionCard>}

          <SectionCard title="Category budgets" subtitle={`${categoryStatuses.length} budget(s) in ${monthLabel(month)}`} action={<button type="button" className="button button-secondary button-small" onClick={() => openCreate('category')}><Plus size={15} /> Category</button>}>
          
            {categoryStatuses.length === 0 ? <p className="inline-empty">No category budgets yet. See exactly where your money goes.</p> : <div className="budget-list">
                {categoryStatuses.map(status => {
            const category = status.budget.categoryId ? categoriesMap.get(status.budget.categoryId) : undefined;
            return <div className="budget-row" key={status.budget.id}>
                      <div className="budget-row-head">
                        <div className="budget-row-title">
                          <i style={{
                    background: category?.color ?? 'var(--accent)'
                  }} aria-hidden="true" />
                          <strong>{status.budget.name}</strong>
                          {status.budget.rollover && status.rolloverMinor !== 0 ? <Badge tone="info">Rollover {formatMoney(status.rolloverMinor)}</Badge> : null}
                        </div>
                        <span className="muted">{formatMoney(status.spentMinor)} / {formatMoney(status.limitMinor)}</span>
                      </div>
                      <ProgressBar value={status.percent} tone={statusTone(status)} />
                      <div className="budget-row-foot">
                        <span>{status.isOver ? `Over budget: ${formatMoney(-status.remainingMinor)}` : `Remaining ${formatMoney(status.remainingMinor)}`}</span>
                        <div className="row-actions">
                          <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${status.budget.name}`} onClick={() => openEdit(status.budget)}><Pencil size={14} /></button>
                          <button type="button" className="icon-button icon-button-small danger" aria-label={`${status.budget.name} delete`} onClick={() => void deleteBudget(status.budget)}><Trash2 size={14} /></button>
                        </div>
                      </div>
                    </div>;
          })}
              </div>}
          </SectionCard>
        </div>}

      <SectionCard title="Budget history" subtitle="The last six months compared" action={<CalendarRange size={18} />}>
        <div className="budget-history">
          {history.map(entry => {
          const percent = entry.hasLimit && entry.limit > 0 ? entry.spent / entry.limit * 100 : 0;
          return <div className="budget-history-item" key={entry.month}>
                <div className="budget-history-bar">
                  <span className={`budget-history-fill ${entry.hasLimit ? percent > 100 ? 'over' : percent > 80 ? 'warn' : '' : 'muted'}`} style={{
                height: `${entry.hasLimit ? Math.min(100, percent) : 35}%`
              }} />
                  
                </div>
                <strong>{entry.hasLimit ? formatPercent(percent, 0) : '—'}</strong>
                <small>{monthLabel(entry.month, true)}</small>
                {entry.hasLimit ? <span title={`${formatMoney(entry.spent)} of ${formatMoney(entry.limit)}`}>{formatMoney(entry.limit)}</span> : <span>No budget</span>}
              </div>;
        })}
        </div>
      </SectionCard>

      <p className="page-note">
        Budgets are guidance, not a hard limit. Refunds reduce spending in the matching period. Rollovers apply only when enabled and are calculated from the budget start date ({formatDate(todayISO())}).
      </p>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? "Edit budget" : "New budget"} size="md">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="budget-name" required className="field-full">
            <input id="budget-name" value={form.name} onChange={event => setForm({
            ...form,
            name: event.target.value
          })} placeholder="e.g. groceries" />
          </Field>
          <Field label="Type" htmlFor="budget-scope">
            <select id="budget-scope" value={form.scope} onChange={event => {
            const scope = event.target.value as 'overall' | 'category';
            setForm({
              ...form,
              scope,
              name: scope === 'overall' ? "Monthly budget" : categoriesMap.get(form.categoryId)?.name ?? "Category budget"
            });
          }}>
              
              <option value="overall">Overall budget</option>
              <option value="category">Category budget</option>
            </select>
          </Field>
          {form.scope === 'category' ? <Field label="Category" htmlFor="budget-category" required>
              <select id="budget-category" value={form.categoryId} onChange={event => {
            const category = categoriesMap.get(event.target.value);
            setForm({
              ...form,
              categoryId: event.target.value,
              name: category?.name ?? form.name
            });
          }}>
              
                <option value="">Choose category</option>
                {[...categories].sort((a, b) => a.name.localeCompare(b.name, 'en')).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </Field> : <div className="field" />}
          <Field label="Amount (EUR)" htmlFor="budget-amount" required>
            <input id="budget-amount" inputMode="decimal" value={form.amountText} onChange={event => setForm({
            ...form,
            amountText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Period" htmlFor="budget-period">
            <select id="budget-period" value={form.period} onChange={event => setForm({
            ...form,
            period: event.target.value as 'month' | 'range'
          })}>
              <option value="month">Monthly</option>
              <option value="range">Fixed period</option>
            </select>
          </Field>
          {form.period === 'month' ? <Field label="Month" htmlFor="budget-month" className="field-full">
              <input id="budget-month" type="month" value={form.month} onChange={event => setForm({
            ...form,
            month: event.target.value,
            startDate: `${event.target.value}-01`,
            endDate: endOfMonth(event.target.value)
          })} />
            </Field> : <>
              <Field label="From" htmlFor="budget-start">
                <input id="budget-start" type="date" value={form.startDate} onChange={event => setForm({
              ...form,
              startDate: event.target.value
            })} />
              </Field>
              <Field label="To" htmlFor="budget-end">
                <input id="budget-end" type="date" value={form.endDate} onChange={event => setForm({
              ...form,
              endDate: event.target.value
            })} />
              </Field>
            </>}
          <label className="checkbox-field field-full">
            <input type="checkbox" checked={form.rollover} onChange={event => setForm({
            ...form,
            rollover: event.target.checked
          })} />
            <span>Roll unused budget into the next month</span>
          </label>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setFormOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveBudget()}>Save</button>
        </div>
      </Modal>
    </div>;
}
function BudgetProgress({
  status,
  compact
}: {
  status: BudgetStatus;
  compact: boolean;
}) {
  return <div className={`budget-progress ${compact ? 'compact' : ''}`}>
      <div className="budget-progress-top">
        <div>
          <span className="muted">Spent</span>
          <strong>{formatMoney(status.spentMinor)}</strong>
        </div>
        <div>
          <span className="muted">Budget</span>
          <strong>{formatMoney(status.limitMinor)}</strong>
        </div>
        <div>
          <span className="muted">Available</span>
          <strong className={status.remainingMinor < 0 ? 'text-negative' : 'text-positive'}>{formatMoney(status.remainingMinor)}</strong>
        </div>
      </div>
      <ProgressBar value={status.percent} tone={status.isOver ? 'danger' : status.isNearLimit ? 'warning' : 'accent'} showValue label={status.period.end ? `${formatDate(status.period.start)} – ${formatDate(status.period.end)}` : undefined} />
      {status.rolloverMinor !== 0 ? <p className="field-hint">Includes a rollover of {formatMoney(status.rolloverMinor)} from last month.</p> : null}
      {status.isOver ? <p className="budget-over-note">Budget by {formatMoney(-status.remainingMinor)} exceeded.</p> : null}
    </div>;
}