import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRightLeft, Banknote, CreditCard, Landmark, Pencil, PiggyBank, Plus, TrendingUp, Trash2, Wallet } from 'lucide-react';
import { db } from '../db/db';
import type { Account, AccountType } from '../types';
import { ACCOUNT_TYPES } from '../lib/constants';
import { formatDate, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney, minorToInput, parseAmountToMinor } from '../lib/money';
import { accountBalances, netWorth, netWorthHistory } from '../lib/finance';
import { recordAudit, uid } from '../lib/actions';
import { useQuickAdd } from '../components/QuickAdd';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';
import { NetWorthChart } from '../components/charts';
const ACCOUNT_COLORS = ['#12594e', '#1971c2', '#e8590c', '#9c36b5', '#2f9e44', '#e03131', '#b7791f', '#0b7285'];
const TYPE_ICONS: Record<AccountType, typeof Landmark> = {
  bank: Landmark,
  cash: Banknote,
  savings: PiggyBank,
  credit: CreditCard,
  investment: TrendingUp,
  other: Wallet
};
interface AccountFormState {
  id?: string;
  name: string;
  type: AccountType;
  openingText: string;
  color: string;
  notes: string;
  archived: boolean;
}
function emptyForm(): AccountFormState {
  return {
    id: undefined,
    name: '',
    type: 'bank',
    openingText: '',
    color: ACCOUNT_COLORS[0],
    notes: '',
    archived: false
  };
}
function formFromAccount(account: Account): AccountFormState {
  return {
    id: account.id,
    name: account.name,
    type: account.type,
    openingText: minorToInput(account.openingBalanceMinor),
    color: account.color,
    notes: account.notes ?? '',
    archived: account.archived
  };
}
export default function Accounts() {
  const {
    notify
  } = useToast();
  const {
    open: openQuickAdd
  } = useQuickAdd();
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<AccountFormState>(emptyForm());
  const [error, setError] = useState('');
  const balances = useMemo(() => accounts && transactions ? accountBalances(accounts, transactions, todayISO()) : new Map<string, number>(), [accounts, transactions]);
  const wealth = useMemo(() => accounts && transactions && loans ? netWorth(accounts, transactions, loans, todayISO()) : null, [accounts, transactions, loans]);
  const history = useMemo(() => accounts && transactions && loans ? netWorthHistory(accounts, transactions, loans, 12) : [], [accounts, transactions, loans]);
  const lastActivity = useMemo(() => {
    const map = new Map<string, string>();
    for (const transaction of transactions ?? []) {
      const current = map.get(transaction.accountId);
      if (!current || transaction.date > current) map.set(transaction.accountId, transaction.date);
      if (transaction.toAccountId) {
        const target = map.get(transaction.toAccountId);
        if (!target || transaction.date > target) map.set(transaction.toAccountId, transaction.date);
      }
    }
    return map;
  }, [transactions]);
  const activeAccounts = (accounts ?? []).filter(account => !account.archived);
  const archivedAccounts = (accounts ?? []).filter(account => account.archived);
  function openCreate() {
    setError('');
    setForm(emptyForm());
    setFormOpen(true);
  }
  function openEdit(account: Account) {
    setError('');
    setForm(formFromAccount(account));
    setFormOpen(true);
  }
  async function saveAccount() {
    const openingBalanceMinor = parseAmountToMinor(form.openingText) ?? 0;
    if (!form.name.trim()) return setError("Enter a name.");
    const duplicate = accounts?.find(account => account.id !== form.id && account.name.trim().toLocaleLowerCase('en') === form.name.trim().toLocaleLowerCase('en'));
    if (duplicate) return setError("An account with this name already exists.");
    const existing = form.id ? accounts?.find(account => account.id === form.id) : undefined;
    const account: Account = {
      id: form.id ?? uid(),
      name: form.name.trim(),
      type: form.type,
      openingBalanceMinor,
      color: form.color,
      archived: form.archived,
      notes: form.notes.trim() || undefined,
      createdAt: existing?.createdAt ?? nowTimestamp()
    };
    await db.accounts.put(account);
    setFormOpen(false);
    notify(form.id ? "Account updated." : "Account created.", 'success');
  }
  async function toggleArchive(account: Account) {
    await db.accounts.update(account.id, {
      archived: !account.archived
    });
    notify(account.archived ? "Account reactivated." : "Account archived.");
  }
  async function deleteAccount(account: Account) {
    if (!transactions || !loans) return;
    const linkedTransactions = transactions.filter(transaction => transaction.accountId === account.id || transaction.toAccountId === account.id).length;
    const linkedLoans = loans.filter(loan => loan.accountId === account.id).length;
    if (linkedTransactions > 0 || linkedLoans > 0) {
      window.alert(`This account is still in use (${linkedTransactions} transaction(s), ${linkedLoans} loan(s)). Archive it instead to keep the history.`);
      return;
    }
    if (!window.confirm(`Permanently delete the account “${account.name}”?`)) return;
    await db.accounts.delete(account.id);
    await recordAudit('trash', account.id, 'delete', `Account deleted: ${account.name}`);
    notify("Account deleted.");
  }
  if (!accounts || !transactions || !loans || !wealth) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  const renderAccount = (account: Account) => {
    const balance = balances.get(account.id) ?? 0;
    const Icon = TYPE_ICONS[account.type];
    const last = lastActivity.get(account.id);
    const isLiability = balance < 0;
    const typeLabel = ACCOUNT_TYPES.find(type => type.value === account.type)?.label ?? account.type;
    return <article className={`account-card ${account.archived ? 'archived' : ''}`} key={account.id} style={{
      borderLeftColor: account.color
    }}>
        <div className="account-card-head">
          <div className="account-icon" style={{
          background: `${account.color}20`,
          color: account.color
        }}><Icon size={20} /></div>
          <div>
            <h3>{account.name}</h3>
            <small>{typeLabel !== account.name ? typeLabel : 'Account'}{account.archived ? " · archived" : ''}</small>
          </div>
          <div className="row-actions">
            <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${account.name}`} onClick={() => openEdit(account)}><Pencil size={15} /></button>
            <button type="button" className="icon-button icon-button-small" aria-label={account.archived ? `Reactivate ${account.name}` : `Archive ${account.name}`} onClick={() => void toggleArchive(account)}><Wallet size={15} /></button>
            {!account.archived ? <button type="button" className="icon-button icon-button-small danger" aria-label={`Delete ${account.name}`} onClick={() => void deleteAccount(account)}><Trash2 size={15} /></button> : null}
          </div>
        </div>
        <div className="account-balance">
          <span>Current balance</span>
          <strong className={isLiability ? 'text-negative' : ''}>{formatMoney(balance)}</strong>
          {account.type === 'credit' && isLiability ? <Badge tone="warning">Liability</Badge> : null}
        </div>
        <div className="account-meta">
          <span>Opening balance {formatMoney(account.openingBalanceMinor)}</span>
          <span>{last ? `Last transaction ${formatDate(last)}` : "No transactions yet"}</span>
        </div>
      </article>;
  };
  return <div className="page">
      <PageHeader title="Accounts & net worth" subtitle="Every account, card and cash balance in one place. Balances come from transactions, not estimates." actions={<>
            <button type="button" className="button button-secondary" onClick={() => openQuickAdd({
        type: 'transfer'
      })}><ArrowRightLeft size={16} /> Transfer</button>
            <button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> Account</button>
          </>} />
      

      <div className="kpi-grid">
        <StatCard label="Net worth" value={formatMoney(wealth.netMinor)} icon={<Wallet size={19} />} tone={wealth.netMinor >= 0 ? 'positive' : 'negative'} detail="Total assets minus liabilities" />
        <StatCard label="Total assets" value={formatMoney(wealth.assetsMinor)} icon={<TrendingUp size={19} />} detail="Cash, bank and investment balances" />
        <StatCard label="Liabilities" value={formatMoney(wealth.liabilitiesMinor)} icon={<CreditCard size={19} />} tone="negative" detail="Negative balances and loan debt" />
        <StatCard label="Accounts" value={String(accounts.length)} icon={<Landmark size={19} />} detail={`${activeAccounts.length} active · ${archivedAccounts.length} archived`} />
      </div>

      <div className="account-layout">
        <div>
          {activeAccounts.length === 0 ? <SectionCard>
              <EmptyState icon={<Landmark size={24} />} title="No accounts yet" text="Add your checking account or cash to calculate balances." action={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> Create account</button>} />
            </SectionCard> : <div className="account-grid">
              {activeAccounts.map(renderAccount)}
            </div>}

          {archivedAccounts.length > 0 ? <SectionCard title="Archived accounts" subtitle="Kept in historical reports">
              <div className="account-grid">{archivedAccounts.map(renderAccount)}</div>
            </SectionCard> : null}
        </div>

        <SectionCard title="Wealth trend" subtitle="Net worth over the last 12 months">
          <div className="networth-headline">
            <div><span>Net worth today</span><strong>{formatMoney(wealth.netMinor)}</strong></div>
            <div><span>Total assets</span><strong>{formatMoney(wealth.assetsMinor)}</strong></div>
            <div><span>Debt</span><strong className="text-negative">{formatMoney(wealth.liabilitiesMinor)}</strong></div>
          </div>
          <NetWorthChart data={history} />
          <p className="field-hint">History reflects the calculated loan balance at each month end.</p>
          <Link to="/reports" className="button button-secondary button-small">Detailed reports</Link>
        </SectionCard>
      </div>

      <p className="page-note">
        Transfers between accounts do not change net worth. Negative credit card balances are treated as liabilities. Accounts with transactions can only be archived, not deleted.
      </p>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? "Edit account" : "New account"} size="md">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="account-name" required className="field-full">
            <input id="account-name" value={form.name} onChange={event => setForm({
            ...form,
            name: event.target.value
          })} placeholder="e.g. checking account" />
          </Field>
          <Field label="Account type" htmlFor="account-type">
            <select id="account-type" value={form.type} onChange={event => setForm({
            ...form,
            type: event.target.value as AccountType
          })}>
              {ACCOUNT_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </Field>
          <Field label="Opening balance (EUR)" htmlFor="account-opening" hint="May be negative, for example for credit cards.">
            <input id="account-opening" inputMode="decimal" value={form.openingText} onChange={event => setForm({
            ...form,
            openingText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Note" htmlFor="account-notes" className="field-full">
            <input id="account-notes" value={form.notes} onChange={event => setForm({
            ...form,
            notes: event.target.value
          })} />
          </Field>
          <Field label="Color" htmlFor="account-color" className="field-full">
            <div className="color-options" id="account-color">
              {ACCOUNT_COLORS.map(color => <button key={color} type="button" className={`color-swatch ${form.color === color ? 'selected' : ''}`} style={{
              background: color
            }} aria-label={`Color ${color}`} aria-pressed={form.color === color} onClick={() => setForm({
              ...form,
              color
            })} />)}
            </div>
          </Field>
          <label className="checkbox-field field-full">
            <input type="checkbox" checked={form.archived} onChange={event => setForm({
            ...form,
            archived: event.target.checked
          })} />
            <span>Archive account (hide from new transactions)</span>
          </label>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setFormOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveAccount()}>Save</button>
        </div>
      </Modal>
    </div>;
}