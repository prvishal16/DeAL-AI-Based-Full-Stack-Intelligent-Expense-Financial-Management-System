import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarDays, ChartPie, CreditCard, Crown, FileText, FolderKanban, History, Landmark, Receipt, Repeat, Search, Send, Settings, Sparkles, Tags, TrendingUp, Upload, Wallet } from 'lucide-react';
import { db } from '../db/db';
import type { Transaction } from '../types';
import { formatDate } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { Modal } from './ui';
import { TransactionForm } from './TransactionForm';

const PAGES = [
  { path: '/', label: 'Dashboard', keywords: 'overview home', icon: <ChartPie size={15} /> },
  { path: '/transactions', label: 'Transactions', keywords: 'expenses income refunds transfer search', icon: <Receipt size={15} /> },
  { path: '/income', label: 'Income', keywords: 'salary freelance benefits inflow earnings', icon: <TrendingUp size={15} /> },
  { path: '/receipts', label: 'Receipts', keywords: 'scan document photo ocr', icon: <FileText size={15} /> },
  { path: '/import', label: 'Import statement', keywords: 'csv camt mt940 bank upload', icon: <Upload size={15} /> },
  { path: '/budgets', label: 'Budgets', keywords: 'limits spending targets', icon: <ChartPie size={15} /> },
  { path: '/reports', label: 'Reports & analysis', keywords: 'charts tax export period', icon: <ChartPie size={15} /> },
  { path: '/projects', label: 'Projects & goals', keywords: 'savings contribution target', icon: <FolderKanban size={15} /> },
  { path: '/recurring', label: 'Recurring payments', keywords: 'subscription bill rent skip snooze', icon: <Repeat size={15} /> },
  { path: '/loans', label: 'Loans', keywords: 'debt emi installment amortization', icon: <CreditCard size={15} /> },
  { path: '/accounts', label: 'Accounts', keywords: 'balance bank cash credit', icon: <Landmark size={15} /> },
  { path: '/documents', label: 'Documents', keywords: 'receipt invoice contract files', icon: <FileText size={15} /> },
  { path: '/insights', label: 'Insights', keywords: 'health savings unusual trends', icon: <Sparkles size={15} /> },
  { path: '/cash-flow', label: 'Cash flow forecast', keywords: 'forecast balance runway', icon: <CalendarDays size={15} /> },
  { path: '/net-worth', label: 'Net worth', keywords: 'wealth assets liabilities', icon: <Wallet size={15} /> },
  { path: '/calendar', label: 'Calendar', keywords: 'month day schedule due', icon: <CalendarDays size={15} /> },
  { path: '/planning', label: 'Planning scenarios', keywords: 'scenario retirement inflation', icon: <Sparkles size={15} /> },
  { path: '/household', label: 'Household', keywords: 'shared split members settle', icon: <Wallet size={15} /> },
  { path: '/remittances', label: 'Remittances', keywords: 'international transfer beneficiary', icon: <Send size={15} /> },
  { path: '/categories', label: 'Categories', keywords: 'merge archive tags', icon: <Tags size={15} /> },
  { path: '/subscriptions', label: 'Subscriptions', keywords: 'renewals price increase recurring', icon: <Repeat size={15} /> },
  { path: '/activity', label: 'Activity & trash', keywords: 'history audit restore deleted', icon: <History size={15} /> },
  { path: '/plan', label: 'Plan & upgrade', keywords: 'pricing free pro plus stripe billing', icon: <Crown size={15} /> },
  { path: '/settings', label: 'Settings', keywords: 'backup currency theme preferences', icon: <Settings size={15} /> },
];

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const transactions = useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray(), []);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Transaction | null>(null);
  const normalized = query.trim().toLowerCase();
  const transactionResults = useMemo(() => {
    if (normalized.length < 2) return [];
    return (transactions ?? []).filter(transaction => {
      const itemText = (transaction.items ?? []).map(item => item.description).join(' ');
      const text = [transaction.description, transaction.merchant, transaction.merchantRaw, transaction.notes, (transaction.tags ?? []).join(' '), itemText, formatDate(transaction.date), formatMoney(transaction.amountMinor, transaction.currency)].filter(Boolean).join(' ').toLowerCase();
      return text.includes(normalized);
    }).slice(0, 8);
  }, [transactions, normalized]);
  const pageResults = useMemo(() => {
    if (normalized.length < 2) return PAGES.slice(0, 4);
    return PAGES.filter(page => `${page.label} ${page.keywords}`.toLowerCase().includes(normalized));
  }, [normalized]);

  function closeAll() {
    setEditing(null);
    setQuery('');
    onClose();
  }

  function go(path: string) {
    closeAll();
    navigate(path);
  }

  return <Modal open={open} onClose={closeAll} title={editing ? 'Edit transaction' : 'Search'} size="md" className="global-search-modal">
    {editing ? <TransactionForm initial={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); closeAll(); }} /> : <>
      <label className="global-search-input">
        <Search size={18} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search transactions, pages and features" aria-label="Global search" autoFocus />
        <kbd>Ctrl K</kbd>
      </label>
      {normalized.length < 2 ? <p className="field-hint">Type at least two characters. Journal descriptions, merchants and notes are searched locally.</p> : null}
      {transactionResults.length > 0 ? <div className="global-search-section">
        <h3>Transactions</h3>
        {transactionResults.map(transaction => <button key={transaction.id} type="button" className="global-search-result" onClick={() => setEditing(transaction)}>
          <span className="result-icon"><Receipt size={15} /></span>
          <span><strong>{transaction.description}</strong><small>{formatDate(transaction.date)} · {transaction.merchant || transaction.type}</small></span>
          <strong className={transaction.type === 'income' ? 'text-positive' : 'text-negative'}>{formatMoney(transaction.amountMinor, transaction.currency)}</strong>
        </button>)}
      </div> : null}
      {pageResults.length > 0 ? <div className="global-search-section">
        <h3>Go to</h3>
        {pageResults.map(page => <button key={page.path} type="button" className="global-search-result" onClick={() => go(page.path)}>
          <span className="result-icon">{page.icon}</span>
          <span><strong>{page.label}</strong><small>{page.keywords}</small></span>
          <ArrowRight size={15} />
        </button>)}
      </div> : null}
      {normalized.length >= 2 && transactionResults.length === 0 && pageResults.length === 0 ? <p className="inline-empty">No results for "{query.trim()}".</p> : null}
    </>}
  </Modal>;
}
