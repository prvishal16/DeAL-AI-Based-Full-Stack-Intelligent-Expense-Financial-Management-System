import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  BookmarkPlus,
  CalendarDays,
  CheckCheck,
  Copy,
  Download,
  Paperclip,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { db } from '../db/db';
import type { SavedView, Transaction } from '../types';
import { COPY } from '../lib/copy';
import { useToast } from '../hooks/useToast';
import { useSettings } from '../hooks/useSettings';
import { Badge, EmptyState, Modal, PageHeader } from '../components/ui';
import { DynamicIcon } from '../components/Icon';
import { ItemTicker } from '../components/ItemTicker';
import { TransactionForm } from '../components/TransactionForm';
import { DocumentViewer } from '../components/DocumentViewer';
import { addMonthsToKey, currentMonth, formatDate, monthRange, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { deleteTransactionCascade, duplicateTransaction, recordAudit, uid } from '../lib/actions';
import { transactionsToCsv, downloadText } from '../lib/csv';

type PeriodFilter = 'this-month' | 'last-month' | 'last-3' | 'year' | 'all' | 'custom';
type ClearedFilter = 'all' | 'cleared' | 'open';
type SourceFilter = 'all' | 'recurring' | 'receipt' | 'manual';

const TYPE_LABEL: Record<Transaction['type'], string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  refund: 'Refund',
};

function dayHeaderLabel(date: string): string {
  const today = todayISO();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = yesterday.toISOString().slice(0, 10);

  if (date === today) return COPY.expenses.today;
  if (date === yesterdayKey) return COPY.expenses.yesterday;

  const d = new Date(date + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ExpensesPage() {
  const today = todayISO();
  const [searchParams] = useSearchParams();
  const linkedFrom = searchParams.get('from') ?? '';
  const linkedTo = searchParams.get('to') ?? '';
  const linkedCategory = searchParams.get('category') ?? '';
  const linkedAccount = searchParams.get('account') ?? '';
  const linkedType = searchParams.get('type');
  const linkedSource = searchParams.get('source');
  const linkedSearch = searchParams.get('q') ?? '';
  const initialPeriod: PeriodFilter =
    linkedFrom && linkedTo ? 'custom' : 'this-month';
  const initialType: 'all' | Transaction['type'] =
    linkedType === 'expense' || linkedType === 'income' || linkedType === 'transfer' || linkedType === 'refund'
      ? linkedType
      : 'all';
  const initialSource: SourceFilter =
    linkedSource === 'recurring' || linkedSource === 'receipt' || linkedSource === 'manual' ? linkedSource : 'all';
  const { notify } = useToast();
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const savedViews = useLiveQuery(() => db.savedViews.where('scope').equals('transactions').toArray(), []);
  const [search, setSearch] = useState(linkedSearch);
  const [period, setPeriod] = useState<PeriodFilter>(initialPeriod);
  const [customStart, setCustomStart] = useState(linkedFrom ?? `${currentMonth()}-01`);
  const [customEnd, setCustomEnd] = useState(linkedTo ?? today);
  const [typeFilter, setTypeFilter] = useState<'all' | Transaction['type']>(initialType);
  const [categoryFilter, setCategoryFilter] = useState(linkedCategory);
  const [accountFilter, setAccountFilter] = useState(linkedAccount);
  const [projectFilter, setProjectFilter] = useState('');
  const [clearedFilter, setClearedFilter] = useState<ClearedFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(initialSource);
  const [visibleCount, setVisibleCount] = useState(50);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [refundSource, setRefundSource] = useState<Transaction | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [previewDocument, setPreviewDocument] = useState<string | undefined>(undefined);
  const [filtersOpen, setFiltersOpen] = useState(
    Boolean(linkedCategory || linkedAccount || linkedType || linkedSource || (linkedFrom && linkedTo)),
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [savedViewName, setSavedViewName] = useState('');
  const [swipeAction, setSwipeAction] = useState<{ id: string; kind: 'delete' | 'duplicate' } | null>(null);
  const undoRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const periodRange = useMemo(() => {
    const current = currentMonth();
    if (period === 'this-month') return monthRange(current);
    if (period === 'last-month') return monthRange(addMonthsToKey(current, -1));
    if (period === 'last-3') {
      return {
        start: `${addMonthsToKey(current, -2)}-01`,
        end: monthRange(current).end,
      };
    }
    if (period === 'year') return {
      start: `${today.slice(0, 4)}-01-01`,
      end: today,
    };
    if (period === 'custom') return {
      start: customStart ?? '1970-01-01',
      end: customEnd ?? today,
    };
    return {
      start: '1970-01-01',
      end: today,
    };
  }, [period, customStart, customEnd, today]);

  const categoryMap = useMemo(() => new Map((categories ?? []).map(category => [category.id, category])), [categories]);
  const projectMap = useMemo(() => new Map((projects ?? []).map(project => [project.id, project])), [projects]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('en');
    return [...(transactions ?? [])]
      .filter(transaction => {
        if (transaction.date < periodRange.start || transaction.date > periodRange.end) return false;
        if (typeFilter !== 'all' && transaction.type !== typeFilter) return false;
        if (categoryFilter && transaction.categoryId !== categoryFilter) return false;
        if (accountFilter && transaction.accountId !== accountFilter && transaction.toAccountId !== accountFilter) return false;
        if (projectFilter && transaction.projectId !== projectFilter) return false;
        if (clearedFilter === 'cleared' && !transaction.cleared) return false;
        if (clearedFilter === 'open' && transaction.cleared) return false;
        if (sourceFilter === 'recurring' && transaction.source !== 'recurring' && !transaction.recurringId) return false;
        if (sourceFilter === 'receipt' && !transaction.documentId) return false;
        if (sourceFilter === 'manual' && transaction.source !== 'manual') return false;
        if (!query) return true;
        const itemText = (transaction.items ?? []).map(item => item.description).join(' ');
        const categoryName = transaction.categoryId ? categoryMap.get(transaction.categoryId)?.name ?? '' : '';
        const text = [
          transaction.description,
          transaction.merchant,
          transaction.merchantRaw,
          transaction.notes,
          transaction.tags.join(' '),
          itemText,
          categoryName,
          transaction.date,
          formatDate(transaction.date),
          formatMoney(transaction.amountMinor, transaction.currency),
        ]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase('en');
        return text.includes(query);
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [
    transactions,
    search,
    periodRange,
    typeFilter,
    categoryFilter,
    accountFilter,
    projectFilter,
    clearedFilter,
    sourceFilter,
    categoryMap,
  ]);

  const grouped = useMemo(() => {
    const groups = new Map<string, Transaction[]>();
    for (const transaction of filtered) {
      const key = transaction.date;
      const bucket = groups.get(key) ?? [];
      bucket.push(transaction);
      groups.set(key, bucket);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [filtered]);

  const totals = useMemo(() => {
    let expenses = 0;
    let income = 0;
    let transfers = 0;
    for (const transaction of filtered) {
      if (transaction.excludedFromReports) continue;
      if (transaction.type === 'expense') expenses += transaction.baseAmountMinor;
      else if (transaction.type === 'refund') expenses -= transaction.baseAmountMinor;
      else if (transaction.type === 'income') income += transaction.baseAmountMinor;
      else if (transaction.type === 'transfer') transfers += 1;
    }
    return { expenses, income, transfers };
  }, [filtered]);

  const activeQuickFilter =
    typeFilter !== 'all' && sourceFilter === 'all'
      ? typeFilter
      : sourceFilter !== 'all' && typeFilter === 'all'
        ? sourceFilter
        : typeFilter === 'all' && sourceFilter === 'all'
          ? 'all'
          : '';
  const hasFilters =
    Boolean(search || typeFilter !== 'all' || sourceFilter !== 'all' || categoryFilter || accountFilter || projectFilter || period !== 'this-month' || clearedFilter !== 'all');

  const visibleDays = grouped.slice(0, visibleCount);

  const repeatingCount = (recurring ?? []).filter(item => item.active).length;
  const repeatingAmount = (recurring ?? []).filter(item => item.active).reduce((sum, item) => sum + item.amountMinor, 0);
  const loanCount = (loans ?? []).filter(loan => !loan.archived).length;
  const loanOutstanding = (loans ?? []).filter(loan => !loan.archived).reduce((sum, loan) => {
    const paid = (loan.paidInstallments ?? []).reduce((s, p) => s + p, 0);
    return sum + loan.principalMinor - paid;
  }, 0);

  function resetFilters() {
    setSearch('');
    setPeriod('this-month');
    setTypeFilter('all');
    setCategoryFilter('');
    setAccountFilter('');
    setProjectFilter('');
    setClearedFilter('all');
    setSourceFilter('all');
    setVisibleCount(50);
  }
  function applyQuickFilter(
    filter:
      | 'all'
      | 'expense'
      | 'income'
      | 'transfer'
      | 'refund'
      | 'recurring'
      | 'receipt'
      | 'manual',
  ) {
    setTypeFilter(filter === 'expense' || filter === 'income' || filter === 'transfer' || filter === 'refund' ? filter : 'all');
    setSourceFilter(filter === 'recurring' || filter === 'receipt' || filter === 'manual' ? filter : 'all');
    setVisibleCount(50);
  }

  function applySavedView(view: SavedView) {
    const query = view.query;
    setSearch(query.search ?? '');
    setPeriod((query.period as PeriodFilter) ?? 'this-month');
    setCustomStart(query.customStart ?? `${currentMonth()}-01`);
    setCustomEnd(query.customEnd ?? today);
    setTypeFilter((query.type as 'all' | Transaction['type']) ?? 'all');
    setCategoryFilter(query.category ?? '');
    setAccountFilter(query.account ?? '');
    setProjectFilter(query.project ?? '');
    setClearedFilter((query.cleared as ClearedFilter) ?? 'all');
    setSourceFilter((query.source as SourceFilter) ?? 'all');
    setVisibleCount(50);
    notify(`Saved view "${view.name}" applied.`);
  }

  async function saveCurrentView() {
    const name = savedViewName.trim();
    if (!name) return;
    await db.savedViews.add({
      id: uid(),
      scope: 'transactions',
      name,
      query: {
        search,
        period,
        customStart,
        customEnd,
        type: typeFilter,
        category: categoryFilter,
        account: accountFilter,
        project: projectFilter,
        cleared: clearedFilter,
        source: sourceFilter,
      },
      createdAt: new Date().toISOString(),
    });
    setSavedViewName('');
    setSaveViewOpen(false);
    notify(`Saved view "${name}" created.`);
  }

  async function deleteSavedView(view: SavedView) {
    if (!window.confirm(`Delete saved view "${view.name}"?`)) return;
    await db.savedViews.delete(view.id);
  }

  function toggleSelected(id: string) {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function bulkUpdate(patch: Partial<Transaction>, summary: string) {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    for (const id of ids) await db.transactions.update(id, { ...patch, updatedAt: new Date().toISOString() });
    await recordAudit('transaction', ids[0], 'update', `${ids.length} transaction(s): ${summary}`);
    setSelectedIds(new Set());
    notify(summary, 'success');
  }

  async function bulkDelete() {
    if (selectedIds.size === 0 || !window.confirm(`Delete ${selectedIds.size} selected transaction(s)? They will be moved to Trash.`)) return;
    for (const id of [...selectedIds]) await deleteTransactionCascade(id);
    setSelectedIds(new Set());
    notify('Selected transactions moved to trash.', 'success');
  }

  function openCreate() {
    if (!accounts || accounts.length === 0) {
      notify('Create an account first.', 'error');
      return;
    }
    setEditing(null);
    setRefundSource(null);
    setFormOpen(true);
  }

  function openEdit(transaction: Transaction) {
    setRefundSource(null);
    setEditing(transaction);
    setFormOpen(true);
  }

  function openRefund(transaction: Transaction) {
    setEditing(null);
    setRefundSource(transaction);
    setFormOpen(true);
  }

  async function handleDelete(transaction: Transaction) {
    const confirmed = window.confirm(
      `Delete the transaction "${transaction.description}" for ${formatMoney(transaction.amountMinor, transaction.currency)}?`,
    );
    if (!confirmed) return;
    await deleteTransactionCascade(transaction.id);
    notify('Transaction deleted.', 'success');
  }

  async function handleDuplicate(transaction: Transaction) {
    const copy = await duplicateTransaction(transaction.id);
    if (copy) notify(`Transaction copied for ${formatDate(copy.date)} saved.`);
  }

  function cancelSwipe() {
    if (undoRef.current) {
      clearTimeout(undoRef.current);
      undoRef.current = null;
    }
    setSwipeAction(null);
  }

  async function performSwipeDelete(transaction: Transaction) {
    cancelSwipe();
    setSwipeAction({ id: transaction.id, kind: 'delete' });
    undoRef.current = setTimeout(() => {
      handleDelete(transaction);
      setSwipeAction(null);
    }, 4000);
  }

  async function performSwipeDuplicate(transaction: Transaction) {
    cancelSwipe();
    setSwipeAction({ id: transaction.id, kind: 'duplicate' });
    await handleDuplicate(transaction);
    setSwipeAction(null);
  }

  function exportCsv() {
    if (!transactions || !categories || !accounts || !projects) return;
    const csv = transactionsToCsv(filtered, categories, accounts, projects);
    downloadText(csv, `deal-transactions-${today}.csv`, 'text/csv;charset=utf-8');
  }

  if (!transactions || !categories || !accounts || !projects) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }

  return (
    <div className="page">
      <PageHeader
        title={COPY.expenses.title}
        subtitle={`${filtered.length} transaction${filtered.length === 1 ? '' : 's'} in this period`}
        actions={
          <>
            <button type="button" className="button button-secondary" onClick={exportCsv}>
              <Download size={16} /> CSV
            </button>
            <button type="button" className="button button-primary" onClick={openCreate}>
              <Plus size={16} /> New transaction
            </button>
          </>
        }
      />

      <section className="expense-summary">
        <div className="summary-tile">
          <div className="summary-tile-body">
            <div className="summary-tile-label">{COPY.expenses.repeatingBills}</div>
            <div className="summary-tile-value">{repeatingCount} active</div>
            <div className="summary-tile-sub">{formatMoney(repeatingAmount)} per cycle</div>
          </div>
          <button type="button" className="summary-tile-link" onClick={() => void window.location.assign('/recurring')}>
            Open
          </button>
        </div>
        <div className="summary-tile">
          <div className="summary-tile-body">
            <div className="summary-tile-label">{COPY.expenses.loans}</div>
            <div className="summary-tile-value">{loanCount}</div>
            <div className="summary-tile-sub">{formatMoney(loanOutstanding)} outstanding</div>
          </div>
          <button type="button" className="summary-tile-link" onClick={() => void window.location.assign('/loans')}>
            Open
          </button>
        </div>
        <div className="summary-tile summary-tile-primary">
          <div className="summary-tile-body">
            <div className="summary-tile-label">Spending this period</div>
            <div className="summary-tile-value">{formatMoney(totals.expenses)}</div>
            <div className="summary-tile-sub">{totals.income > 0 ? `${Math.round(((totals.income - totals.expenses) / totals.income) * 100)}% saved` : ''}</div>
          </div>
        </div>
      </section>

      <div className="period-pill">
        {[
          { value: 'this-month', label: COPY.expenses.thisMonth },
          { value: 'last-month', label: 'Last month' },
          { value: 'last-3', label: 'Last 3 months' },
          { value: 'year', label: 'This year' },
        ].map(option => (
          <button
            key={option.value}
            type="button"
            className={`period-option ${period === option.value ? 'active' : ''}`}
            onClick={() => {
              setPeriod(option.value as PeriodFilter);
              setVisibleCount(50);
            }}
          >
            {option.label}
          </button>
        ))}
        {period === 'custom' ? <span className="period-dot" aria-label="Custom period active" /> : null}
        <button type="button" className="period-custom" onClick={() => setFiltersOpen(true)}>
          Custom range
        </button>
      </div>

      <div className="tx-filter-chips" role="group" aria-label="Quick transaction filters">
        {([
          ['all', 'All'],
          ['expense', 'Expenses'],
          ['income', 'Income'],
          ['transfer', 'Transfers'],
          ['refund', 'Refunds'],
          ['recurring', 'Recurring'],
          ['receipt', 'Receipt attached'],
          ['manual', 'Manual'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={activeQuickFilter === value ? 'active' : ''}
            aria-pressed={activeQuickFilter === value}
            onClick={() => applyQuickFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {(savedViews ?? []).length > 0 ? (
        <div className="saved-view-bar" aria-label="Saved views">
          <span className="saved-view-label"><Bookmark size={14} /> Saved views</span>
          {(savedViews ?? []).map(view => (
            <span className="saved-view-chip" key={view.id}>
              <button type="button" onClick={() => applySavedView(view)}>
                {view.name}
              </button>
              <button type="button" className="saved-view-remove" aria-label={`Delete saved view ${view.name}`} onClick={() => void deleteSavedView(view)}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <section className="filter-bar">
        <div className="search-field">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            placeholder="Search products, merchant, description, category, amount, date, note or tag"
            aria-label="Search transactions"
            value={search}
            onChange={event => {
              setSearch(event.target.value);
              setVisibleCount(50);
            }}
          />
          {search ? (
            <button type="button" className="icon-button icon-button-small" aria-label="Clear search" onClick={() => setSearch('')}>
              <X size={14} />
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className={`button button-secondary button-small ${filtersOpen ? 'active' : ''}`}
          onClick={() => setFiltersOpen(current => !current)}
          aria-expanded={filtersOpen}
        >
          Filter
          {hasFilters ? <span className="filter-dot" aria-label="Filter active" /> : null}
        </button>
        {hasFilters ? (
          <button type="button" className="text-button" onClick={resetFilters}>
            Reset
          </button>
        ) : null}
        <button type="button" className="button button-ghost button-small" onClick={() => setSaveViewOpen(true)}>
          <BookmarkPlus size={15} /> Save view
        </button>
      </section>

      {filtersOpen ? (
        <section className="filter-panel" aria-label="Advanced filters">
          <div className="form-grid form-grid-3">
            <div className="field">
              <label htmlFor="filter-period">Period</label>
              <select id="filter-period" value={period} onChange={event => setPeriod(event.target.value as PeriodFilter)}>
                <option value="this-month">This month</option>
                <option value="last-month">Last month</option>
                <option value="last-3">Last 3 months</option>
                <option value="year">This year</option>
                <option value="all">Entire period</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-type">Type</label>
              <select id="filter-type" value={typeFilter} onChange={event => setTypeFilter(event.target.value as typeof typeFilter)}>
                <option value="all">All types</option>
                <option value="expense">Expenses</option>
                <option value="income">Income</option>
                <option value="refund">Refunds</option>
                <option value="transfer">Transfers</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-source">Source</label>
              <select id="filter-source" value={sourceFilter} onChange={event => setSourceFilter(event.target.value as SourceFilter)}>
                <option value="all">All sources</option>
                <option value="recurring">Recurring</option>
                <option value="receipt">Receipt attached</option>
                <option value="manual">Manual</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-category">Category</label>
              <select id="filter-category" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}>
                <option value="">All categories</option>
                {categories.map(category => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-account">Account</label>
              <select id="filter-account" value={accountFilter} onChange={event => setAccountFilter(event.target.value)}>
                <option value="">All accounts</option>
                {accounts.map(account => (
                  <option key={account.id} value={account.id}>{account.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-project">Project</label>
              <select id="filter-project" value={projectFilter} onChange={event => setProjectFilter(event.target.value)}>
                <option value="">All projects</option>
                {projects.map(project => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="filter-cleared">Cleared status</label>
              <select id="filter-cleared" value={clearedFilter} onChange={event => setClearedFilter(event.target.value as ClearedFilter)}>
                <option value="all">All transactions</option>
                <option value="cleared">Cleared only</option>
                <option value="open">Open only</option>
              </select>
            </div>
            {period === 'custom' ? (
              <div className="field">
                <label htmlFor="filter-start">From / to</label>
                <div className="inline-fields">
                  <input id="filter-start" type="date" value={customStart} onChange={event => setCustomStart(event.target.value)} />
                  <input aria-label="End date" type="date" value={customEnd} onChange={event => setCustomEnd(event.target.value)} />
                </div>
              </div>
            ) : (
              <div className="filter-range-note">
                <CalendarDays size={16} />
                <span>{formatDate(periodRange.start)} · {formatDate(periodRange.end)}</span>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {swipeAction ? (
        <div className="swipe-undo" role="status" aria-live="polite">
          {swipeAction.kind === 'delete' ? (
            <>
              <span>Transaction will be deleted.</span>
              <button type="button" className="text-button" onClick={cancelSwipe}>
                <Undo2 size={14} /> Undo
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {selectedIds.size > 0 ? (
        <div className="bulk-bar" role="status" aria-live="polite">
          <strong>{selectedIds.size} selected</strong>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => void bulkUpdate({ cleared: true }, `${selectedIds.size} transaction(s) marked as cleared.`)}
          >
            <CheckCheck size={14} /> Mark cleared
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => void bulkUpdate({ cleared: false }, `${selectedIds.size} transaction(s) marked as open.`)}
          >
            Mark open
          </button>
          <select
            aria-label="Assign category to selected transactions"
            value=""
            onChange={event => {
              if (event.target.value) void bulkUpdate({ categoryId: event.target.value === '__none__' ? undefined : event.target.value }, `${selectedIds.size} transaction(s) recategorized.`);
            }}
          >
            <option value="">Assign category</option>
            <option value="__none__">Uncategorized</option>
            {categories.map(category => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </select>
          <button type="button" className="button button-danger button-small" onClick={() => void bulkDelete()}>
            <Trash2 size={14} /> Delete
          </button>
          <button type="button" className="text-button" onClick={() => setSelectedIds(new Set())}>
            Clear selection
          </button>
        </div>
      ) : null}

      <section className="expense-list">
        {visibleDays.length === 0 ? (
          <EmptyState
            icon={<Receipt size={24} />}
            title={hasFilters ? 'No matching transactions' : COPY.expenses.noExpenses}
            text={hasFilters ? 'Adjust the search or filters.' : 'Add your first expense manually, by receipt scan or account import.'}
            action={
              hasFilters ? (
                <button type="button" className="button button-secondary" onClick={resetFilters}>
                  Reset filters
                </button>
              ) : (
                <button type="button" className="button button-primary" onClick={openCreate}>
                  <Plus size={16} /> First transaction
                </button>
              )
            }
          />
        ) : (
          <div className="day-group-list">
            {visibleDays.map(([dateKey, dayTransactions]) => (
              <section key={dateKey} className="day-group">
                <h3 className="day-header">{dayHeaderLabel(dateKey)}</h3>
                <div className="expense-rows">
                  {dayTransactions.map(transaction => (
                    <ExpenseRow
                      key={transaction.id}
                      transaction={transaction}
                      categoryMap={categoryMap}
                      projectMap={projectMap}
                      isSelected={selectedIds.has(transaction.id)}
                      onSelect={() => toggleSelected(transaction.id)}
                      onEdit={openEdit}
                      onRefund={openRefund}
                      onDuplicate={transaction => performSwipeDuplicate(transaction)}
                      onDelete={transaction => performSwipeDelete(transaction)}
                      onShowReceipt={documentId => setPreviewDocument(documentId)}
                    />
                  ))}
                </div>
              </section>
            ))}
            {filtered.length > visibleDays.length ? (
              <button type="button" className="button button-secondary button-small load-more" onClick={() => setVisibleCount(current => current + 100)}>
                Load more
              </button>
            ) : null}
          </div>
        )}
      </section>

      <Modal
        open={saveViewOpen}
        onClose={() => setSaveViewOpen(false)}
        title="Save current view"
        size="sm"
        footer={
          <>
            <button type="button" className="button button-secondary" onClick={() => setSaveViewOpen(false)}>
              Cancel
            </button>
            <button type="button" className="button button-primary" onClick={() => void saveCurrentView()} disabled={!savedViewName.trim()}>
              Save view
            </button>
          </>
        }
      >
        <label className="field">
          <span>View name</span>
          <input
            value={savedViewName}
            onChange={event => setSavedViewName(event.target.value)}
            placeholder="e.g. Open card expenses"
            autoFocus
            onKeyDown={event => {
              if (event.key === 'Enter') void saveCurrentView();
            }}
          />
        </label>
        <p className="field-hint">Saves the current search, period and filters locally. Applying the view does not change any transaction data.</p>
      </Modal>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={refundSource ? 'Add refund' : editing ? 'Edit transaction' : 'New transaction'}
        size="lg"
      >
        <TransactionForm
          key={refundSource?.id ?? editing?.id ?? 'new'}
          initial={editing ?? undefined}
          presetRefundSource={refundSource ?? undefined}
          onCancel={() => setFormOpen(false)}
          onSaved={() => setFormOpen(false)}
        />
      </Modal>

      <DocumentViewer documentId={previewDocument} open={Boolean(previewDocument)} onClose={() => setPreviewDocument(undefined)} />

      <button type="button" className="floating-add" aria-label="New transaction" onClick={openCreate}>
        <Plus size={24} />
      </button>
    </div>
  );
}

function ExpenseRow({
  transaction,
  categoryMap,
  projectMap,
  isSelected,
  onSelect,
  onEdit,
  onRefund,
  onDuplicate,
  onDelete,
  onShowReceipt,
}: {
  transaction: Transaction;
  categoryMap: Map<string, { name: string; icon: string; color: string }>;
  projectMap: Map<string, { name: string }>;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onEdit: (transaction: Transaction) => void;
  onRefund: (transaction: Transaction) => void;
  onDuplicate: (transaction: Transaction) => void;
  onDelete: (transaction: Transaction) => void;
  onShowReceipt: (documentId: string) => void;
}) {
  const category = transaction.categoryId ? categoryMap.get(transaction.categoryId) : undefined;
  const project = transaction.projectId ? projectMap.get(transaction.projectId) : undefined;
  const translateRef = useRef<number>(0);
  const touchStartRef = useRef<number>(0);
  const isDelete = transaction.type === 'expense';
  const { settings } = useSettings();
  const itemList = (transaction.items ?? []).map(item => item.description.trim()).filter(Boolean);

  const rowStyle = {
    transform: `translateX(${translateRef.current}px)`,
    transition: 'none',
  };

  function onTouchStart(event: React.TouchEvent) {
    touchStartRef.current = event.touches[0].clientX;
  }

  function onTouchMove(event: React.TouchEvent) {
    const dx = event.touches[0].clientX - touchStartRef.current;
    const clamped = Math.max(-130, Math.min(130, dx));
    translateRef.current = clamped;
  }

  function onTouchEnd() {
    const dx = translateRef.current;
    if (dx < -70) {
      if (isDelete) onDelete(transaction);
    } else if (dx > 70) {
      onDuplicate(transaction);
    }
    translateRef.current = 0;
  }

  return (
    <article
      className={`expense-row ${isSelected ? 'row-selected' : ''}`}
      style={rowStyle}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onClick={() => onEdit(transaction)}
    >
      <div className="row-check" onClick={event => event.stopPropagation()}>
        <input
          type="checkbox"
          aria-label={`Select ${transaction.description}`}
          checked={isSelected}
          onChange={() => onSelect(transaction.id)}
        />
      </div>
      <div className="row-body">
        <div className="row-icon">
          <DynamicIcon name={category?.icon ?? 'Tag'} size={16} strokeWidth={2} />
        </div>
        <div className="row-main">
          <div className="row-merchant">
            <strong>{transaction.merchant || transaction.description}</strong>
          </div>
          <div className="row-items">
            {itemList.length > 0 ? <ItemTicker items={itemList} direction={settings.tickerDirection} /> : null}
          </div>
          <div className="row-meta">
            {transaction.merchant && transaction.merchant !== transaction.description ? `${transaction.merchant} · ` : ''}
            {TYPE_LABEL[transaction.type]}
            {transaction.currency !== 'EUR' ? ` · ${formatMoney(transaction.amountMinor, transaction.currency)}` : ''}
          </div>
        </div>
        <div className="row-amount">
          <span
            className={`amount ${transaction.type === 'income' || transaction.type === 'refund' ? 'positive' : transaction.type === 'transfer' ? 'muted' : ''}`}>
            {transaction.type === 'income' || transaction.type === 'refund' ? '+' : transaction.type === 'transfer' ? '' : '−'}
            {formatMoney(transaction.amountMinor, transaction.currency)}
          </span>
          {transaction.currency !== 'EUR' ? <small className="table-sub">≈ {formatMoney(transaction.baseAmountMinor)}</small> : null}
        </div>
        <span className="row-date">{formatDate(transaction.date)}</span>
      </div>
      <div className="row-actions">
        {transaction.source === 'receipt' ? <Badge tone="accent" size="sm"><Receipt size={11} /> Receipt</Badge> : null}
        {transaction.source === 'import' ? <Badge tone="neutral" size="sm">Import</Badge> : null}
        {transaction.excludedFromReports ? <Badge tone="warning" size="sm">Excluded</Badge> : null}
        {transaction.cleared ? <Badge tone="success" size="sm">Cleared</Badge> : null}
        {project ? <Badge tone="info" size="sm">{project.name}</Badge> : null}
        <div className="row-swipe-actions">
          <button type="button" className="icon-button icon-button-small" title="Show receipt" aria-label="Show receipt" onClick={event => {
            event.stopPropagation();
            if (transaction.documentId) onShowReceipt(transaction.documentId);
          }}>
            <Paperclip size={15} />
          </button>
          {transaction.type === 'expense' ? (
            <button type="button" className="icon-button icon-button-small" title="Add refund" aria-label="Add refund" onClick={event => {
              event.stopPropagation();
              onRefund(transaction);
            }}>
              <RotateCcw size={15} />
            </button>
          ) : null}
          <button type="button" className="icon-button icon-button-small" title="Edit" aria-label="Edit transaction" onClick={event => {
            event.stopPropagation();
            onEdit(transaction);
          }}>
            <Pencil size={15} />
          </button>
          <button type="button" className="icon-button icon-button-small" title="Duplicate" aria-label="Duplicate transaction" onClick={event => {
            event.stopPropagation();
            onDuplicate(transaction);
          }}>
            <Copy size={15} />
          </button>
          <button type="button" className="icon-button icon-button-small danger" title="Delete" aria-label="Delete transaction" onClick={event => {
            event.stopPropagation();
            onDelete(transaction);
          }}>
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    </article>
  );
}
