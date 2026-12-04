import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, CalendarClock, CheckCircle2, CreditCard, Home, Landmark, Pencil, Percent, Plus, ReceiptText, Trash2, TrendingDown } from 'lucide-react';
import { db } from '../db/db';
import type { Loan } from '../types';
import { formatDate, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney, formatPercent, parseAmountToMinor } from '../lib/money';
import { calculateEmi, loanSchedule, loanSummary, nextLoanInstallment, type AmortizationEntry } from '../lib/finance';
import { moveToTrash, recordAudit, recordLoanPayment, uid } from '../lib/actions';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, ProgressBar, SectionCard, StatCard } from '../components/ui';
interface LoanFormState {
  id?: string;
  name: string;
  lender: string;
  principalText: string;
  rateText: string;
  termText: string;
  startDate: string;
  paymentText: string;
  accountId: string;
  categoryId: string;
  includeInNetWorth: boolean;
  archived: boolean;
  notes: string;
}
function emptyForm(accountId: string, categoryId: string): LoanFormState {
  return {
    id: undefined,
    name: '',
    lender: '',
    principalText: '',
    rateText: '',
    termText: '12',
    startDate: todayISO(),
    paymentText: '',
    accountId,
    categoryId,
    includeInNetWorth: true,
    archived: false,
    notes: ''
  };
}
function formFromLoan(loan: Loan): LoanFormState {
  return {
    id: loan.id,
    name: loan.name,
    lender: loan.lender ?? '',
    principalText: (loan.principalMinor / 100).toFixed(2).replace('.', ','),
    rateText: String(loan.annualRate).replace('.', ','),
    termText: String(loan.termMonths),
    startDate: loan.startDate,
    paymentText: loan.monthlyPaymentMinor ? (loan.monthlyPaymentMinor / 100).toFixed(2).replace('.', ',') : '',
    accountId: loan.accountId,
    categoryId: loan.categoryId,
    includeInNetWorth: loan.includeInNetWorth,
    archived: loan.archived,
    notes: loan.notes ?? ''
  };
}
export default function Loans() {
  const {
    notify
  } = useToast();
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter(category => !category.archived && category.type === 'expense').toArray(), []);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<LoanFormState>(emptyForm('', ''));
  const [error, setError] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);
  const [paymentBusy, setPaymentBusy] = useState<number | null>(null);
  const activeLoans = (loans ?? []).filter(loan => !loan.archived);
  const archivedLoans = (loans ?? []).filter(loan => loan.archived);
  const summaries = useMemo(() => new Map((loans ?? []).map(loan => [loan.id, loanSummary(loan)])), [loans]);
  const nextOverall = useMemo(() => {
    let best: {
      loan: Loan;
      entry: AmortizationEntry;
    } | null = null;
    for (const loan of activeLoans) {
      const entry = nextLoanInstallment(loan);
      if (entry && (!best || entry.dueDate < best.entry.dueDate)) best = {
        loan,
        entry
      };
    }
    return best;
  }, [activeLoans]);
  const totals = useMemo(() => {
    let outstanding = 0;
    let monthly = 0;
    let interest = 0;
    for (const loan of activeLoans) {
      const summary = summaries.get(loan.id);
      if (!summary) continue;
      outstanding += summary.outstandingMinor;
      monthly += summary.monthlyPaymentMinor;
      interest += summary.totalInterestMinor;
    }
    return {
      outstanding,
      monthly,
      interest
    };
  }, [activeLoans, summaries]);
  const selectedLoan = loans?.find(loan => loan.id === selectedLoanId);
  const selectedSummary = selectedLoan ? summaries.get(selectedLoan.id) : undefined;
  const selectedSchedule = selectedLoan ? loanSchedule(selectedLoan) : [];
  const accountsMap = new Map((accounts ?? []).map(account => [account.id, account]));
  const selectedCategory = categories?.find(category => category.id === selectedLoan?.categoryId);
  function openCreate() {
    setError('');
    setForm(emptyForm(accounts?.[0]?.id ?? '', categories?.[0]?.id ?? ''));
    setFormOpen(true);
  }
  function openEdit(loan: Loan) {
    setError('');
    setForm(formFromLoan(loan));
    setFormOpen(true);
  }
  async function saveLoan() {
    const principalMinor = Math.abs(parseAmountToMinor(form.principalText) ?? 0);
    const annualRate = Number(form.rateText.replace(',', '.'));
    const termMonths = Math.max(1, Math.round(Number(form.termText) || 0));
    const paymentMinor = form.paymentText ? Math.abs(parseAmountToMinor(form.paymentText) ?? 0) : undefined;
    if (!form.name.trim()) return setError("Enter a name.");
    if (principalMinor <= 0) return setError("Enter a loan amount greater than 0.");
    if (!Number.isFinite(annualRate) || annualRate < 0) return setError("Enter a valid interest rate.");
    if (!termMonths) return setError("Enter a term in months.");
    if (!form.accountId) return setError("Choose an account.");
    if (!form.categoryId) return setError("Choose a category.");
    if (!form.startDate) return setError("Choose a start date.");
    const existing = form.id ? loans?.find(loan => loan.id === form.id) : undefined;
    const timestamp = nowTimestamp();
    const loan: Loan = {
      id: form.id ?? uid(),
      name: form.name.trim(),
      lender: form.lender.trim() || undefined,
      principalMinor,
      annualRate,
      termMonths,
      startDate: form.startDate,
      monthlyPaymentMinor: paymentMinor,
      accountId: form.accountId,
      categoryId: form.categoryId,
      paidInstallments: (existing?.paidInstallments ?? []).filter(number => number <= termMonths),
      includeInNetWorth: form.includeInNetWorth,
      archived: form.archived,
      notes: form.notes.trim() || undefined,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    await db.loans.put(loan);
    setFormOpen(false);
    notify(form.id ? "Loan updated." : "Loan created.", 'success');
  }
  async function toggleArchive(loan: Loan) {
    await db.loans.update(loan.id, {
      archived: !loan.archived,
      updatedAt: nowTimestamp()
    });
    notify(loan.archived ? "Loan reactivated." : "Loan archived.");
  }
  async function deleteLoan(loan: Loan) {
    if (!window.confirm(`Delete loan “${loan.name}”? Posted installments will remain as expenses and the loan can be restored from Trash.`)) return;
    await db.transaction('rw', db.loans, db.transactions, db.trash, async () => {
      const linked = await db.transactions.where('loanId').equals(loan.id).toArray();
      await moveToTrash('loan', loan.id, loan.name, { loan, transactionIds: linked.map(transaction => transaction.id) });
      for (const transaction of linked) {
        await db.transactions.update(transaction.id, {
          loanId: undefined,
          installmentNumber: undefined
        });
      }
      await db.loans.delete(loan.id);
    });
    await recordAudit('trash', loan.id, 'delete', `Loan moved to trash: ${loan.name}`);
    notify("Loan moved to trash.", 'success');
  }
  async function bookInstallment(loan: Loan, entry: AmortizationEntry) {
    if (!window.confirm(`Post installment ${entry.number}/${loan.termMonths} for ${formatMoney(entry.paymentMinor)} on ${formatDate(todayISO())} as an expense?`)) return;
    setPaymentBusy(entry.number);
    try {
      await recordLoanPayment(loan, entry.number, todayISO());
      notify(`Installment ${entry.number} posted.`, 'success');
    } catch (paymentError) {
      notify(paymentError instanceof Error ? paymentError.message : "The installment could not be posted.", 'error');
    } finally {
      setPaymentBusy(null);
    }
  }
  const previewEmi = (() => {
    const principal = Math.abs(parseAmountToMinor(form.principalText) ?? 0);
    const rate = Number(form.rateText.replace(',', '.')) || 0;
    const term = Math.max(1, Math.round(Number(form.termText) || 0));
    const payment = form.paymentText ? Math.abs(parseAmountToMinor(form.paymentText) ?? 0) : 0;
    return payment > 0 ? payment : calculateEmi(principal, rate, term);
  })();
  if (!loans || !accounts || !categories) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  return <div className="page">
      <PageHeader title="Loans, rent & installments" subtitle="Plan annuity loans, installment credit and rent payments, including amortization and interest." actions={<>
            <Link to="/recurring" className="button button-secondary"><Home size={16} /> Add rent</Link>
            <button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> New loan</button>
          </>} />
      

      <div className="kpi-grid">
        <StatCard label="Remaining debt" value={formatMoney(totals.outstanding)} icon={<TrendingDown size={19} />} tone="negative" detail="calculated from the amortization schedule" />
        <StatCard label="Monthly payment" value={formatMoney(totals.monthly)} icon={<CreditCard size={19} />} detail={`${activeLoans.length} active loans`} />
        <StatCard label="Total interest cost" value={formatMoney(totals.interest)} icon={<Percent size={19} />} detail="over the full term" />
        <StatCard label="Next installment" value={nextOverall ? formatDate(nextOverall.entry.dueDate) : '—'} icon={<CalendarClock size={19} />} detail={nextOverall ? `${nextOverall.loan.name} · ${formatMoney(nextOverall.entry.paymentMinor)}` : "No loan"} />
      </div>

      {activeLoans.length === 0 ? <SectionCard>
          <EmptyState icon={<Landmark size={26} />} title="No loans recorded yet" text="Track installment loans, car finance or mortgages. The amortization schedule is calculated automatically." action={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> Create loan</button>} />
        
        </SectionCard> : <div className="loan-grid">
          {activeLoans.map(loan => {
        const summary = summaries.get(loan.id);
        if (!summary) return null;
        const paidProgress = loan.termMonths > 0 ? summary.paidCount / loan.termMonths * 100 : 0;
        const next = summary.nextInstallment;
        return <article className="loan-card" key={loan.id}>
                <div className="loan-card-head">
                  <div>
                    <Badge tone="info">Loan</Badge>
                    <h2>{loan.name}</h2>
                    <p>{loan.lender || "No lender"} · {formatPercent(loan.annualRate, 2)} p.a.</p>
                  </div>
                  <div className="row-actions">
                    <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${loan.name}`} onClick={() => openEdit(loan)}><Pencil size={15} /></button>
                    <button type="button" className="icon-button icon-button-small" aria-label={`${loan.name} archivieren`} onClick={() => void toggleArchive(loan)}><Archive size={15} /></button>
                    <button type="button" className="icon-button icon-button-small danger" aria-label={`${loan.name} delete`} onClick={() => void deleteLoan(loan)}><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="loan-figures">
                  <div><span>Remaining debt</span><strong>{formatMoney(summary.outstandingMinor)}</strong></div>
                  <div><span>Monthly payment</span><strong>{formatMoney(summary.monthlyPaymentMinor)}</strong></div>
                  <div><span>Total interest</span><strong>{formatMoney(summary.totalInterestMinor)}</strong></div>
                </div>
                <div className="loan-progress">
                  <div className="project-progress-head">
                    <span>{summary.paidCount} of {loan.termMonths} installments</span>
                    <span>{formatPercent(paidProgress, 0)}</span>
                  </div>
                  <ProgressBar value={paidProgress} tone={paidProgress >= 100 ? 'success' : 'accent'} />
                </div>
                <div className="loan-next">
                  {next ? <>
                      <CalendarClock size={16} />
                      <span>Next installment {next.number}: {formatDate(next.dueDate)} · {formatMoney(next.paymentMinor)}</span>
                      <button type="button" className="button button-secondary button-small" disabled={paymentBusy === next.number} onClick={() => void bookInstallment(loan, next)}>
                        {paymentBusy === next.number ? "Posting…" : "Post"}
                      </button>
                    </> : <><CheckCircle2 size={16} /><span>All installments paid.</span></>}
                </div>
                <div className="loan-card-foot">
                  <button type="button" className="text-button" onClick={() => setSelectedLoanId(loan.id)}>
                    <ReceiptText size={14} /> View amortization schedule
                  </button>
                  <span className="muted">Account: {accountsMap.get(loan.accountId)?.name ?? '—'}</span>
                </div>
              </article>;
      })}
        </div>}

      {archivedLoans.length > 0 ? <SectionCard title="Archived loans" subtitle={`${archivedLoans.length} loan(s)`}>
          <div className="loan-archive-list">
            {archivedLoans.map(loan => <div key={loan.id} className="loan-archive-row">
                <div><strong>{loan.name}</strong><small>{formatMoney(loan.principalMinor)} · {loan.termMonths} Months</small></div>
                <div className="row-actions">
                  <button type="button" className="button button-secondary button-small" onClick={() => void toggleArchive(loan)}>Reactivate</button>
                  <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${loan.name}`} onClick={() => setSelectedLoanId(loan.id)}><ReceiptText size={15} /></button>
                  <button type="button" className="icon-button icon-button-small danger" aria-label={`${loan.name} delete`} onClick={() => void deleteLoan(loan)}><Trash2 size={15} /></button>
                </div>
              </div>)}
          </div>
        </SectionCard> : null}

      <p className="page-note">
        Remaining debt is a calculated estimate based on start date and annuity — not the actual bank balance. Installments marked paid are also recorded as expenses. For rent, use recurring payments.
      </p>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? "Edit loan" : "New loan"} size="lg">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="loan-name" required>
            <input id="loan-name" value={form.name} onChange={event => setForm({
            ...form,
            name: event.target.value
          })} placeholder="e.g. car loan" />
          </Field>
          <Field label="Lender" htmlFor="loan-lender">
            <input id="loan-lender" value={form.lender} onChange={event => setForm({
            ...form,
            lender: event.target.value
          })} placeholder="e.g. local bank" />
          </Field>
          <Field label="Loan amount" htmlFor="loan-principal" required>
            <input id="loan-principal" inputMode="decimal" value={form.principalText} onChange={event => setForm({
            ...form,
            principalText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Interest rate p.a. (%)" htmlFor="loan-rate" required>
            <input id="loan-rate" inputMode="decimal" value={form.rateText} onChange={event => setForm({
            ...form,
            rateText: event.target.value
          })} placeholder="e.g. 4.5" />
          </Field>
          <Field label="Term (months)" htmlFor="loan-term" required>
            <input id="loan-term" inputMode="numeric" value={form.termText} onChange={event => setForm({
            ...form,
            termText: event.target.value.replace(/\D/g, '')
          })} />
          </Field>
          <Field label="Start date" htmlFor="loan-start" required>
            <input id="loan-start" type="date" value={form.startDate} onChange={event => setForm({
            ...form,
            startDate: event.target.value
          })} />
          </Field>
          <Field label="Monthly payment (optional)" htmlFor="loan-payment" hint="Leave blank for automatic annuity calculation.">
            <input id="loan-payment" inputMode="decimal" value={form.paymentText} onChange={event => setForm({
            ...form,
            paymentText: event.target.value
          })} placeholder="Automatic" />
          </Field>
          <Field label="Account" htmlFor="loan-account" required>
            <select id="loan-account" value={form.accountId} onChange={event => setForm({
            ...form,
            accountId: event.target.value
          })}>
              <option value="">Choose account</option>
              {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </Field>
          <Field label="Category" htmlFor="loan-category" required>
            <select id="loan-category" value={form.categoryId} onChange={event => setForm({
            ...form,
            categoryId: event.target.value
          })}>
              <option value="">Choose category</option>
              {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="Note" htmlFor="loan-notes">
            <input id="loan-notes" value={form.notes} onChange={event => setForm({
            ...form,
            notes: event.target.value
          })} />
          </Field>
          <label className="checkbox-field">
            <input type="checkbox" checked={form.includeInNetWorth} onChange={event => setForm({
            ...form,
            includeInNetWorth: event.target.checked
          })} />
            <span>Include remaining debt in net worth</span>
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={form.archived} onChange={event => setForm({
            ...form,
            archived: event.target.checked
          })} />
            <span>Archived</span>
          </label>
          <div className="loan-preview field-full">
            <CreditCard size={18} />
            <span>Estimated monthly payment:</span>
            <strong>{formatMoney(previewEmi)}</strong>
            <span className="muted">Annuity loan, interest {form.rateText || '0'} % p.a.</span>
          </div>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setFormOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveLoan()}>Save</button>
        </div>
      </Modal>

      <Modal open={Boolean(selectedLoan && selectedSummary)} onClose={() => setSelectedLoanId(null)} title={selectedLoan ? `Amortization schedule — ${selectedLoan.name}` : "Amortization schedule"} size="xl">
        {selectedLoan && selectedSummary ? <>
            <div className="loan-detail-head">
              <div><span>Loan amount</span><strong>{formatMoney(selectedLoan.principalMinor)}</strong></div>
              <div><span>Monthly payment</span><strong>{formatMoney(selectedSummary.monthlyPaymentMinor)}</strong></div>
              <div><span>Interest cost</span><strong>{formatMoney(selectedSummary.totalInterestMinor)}</strong></div>
              <div><span>Paid</span><strong>{formatMoney(selectedSummary.paidPrincipalMinor)}</strong></div>
              <div><span>Category</span><strong>{selectedCategory?.name ?? '—'}</strong></div>
            </div>
            <div className="table-scroll table-tall" tabIndex={0}>
              <table className="data-table schedule-table">
                <thead>
                  <tr>
                    <th>No.</th><th>Due</th><th className="align-right">Remaining debt</th><th className="align-right">Interest</th><th className="align-right">Principal</th><th className="align-right">Installment</th><th>Status</th><th />
                  </tr>
                </thead>
                <tbody>
                  {selectedSchedule.map(entry => {
                const paid = selectedLoan.paidInstallments.includes(entry.number);
                return <tr key={entry.number} className={paid ? 'row-paid' : ''}>
                        <td>{entry.number}</td>
                        <td>{formatDate(entry.dueDate)}</td>
                        <td className="align-right">{formatMoney(entry.openingMinor)}</td>
                        <td className="align-right">{formatMoney(entry.interestMinor)}</td>
                        <td className="align-right">{formatMoney(entry.principalMinor)}</td>
                        <td className="align-right"><strong>{formatMoney(entry.paymentMinor)}</strong></td>
                        <td>{paid ? <Badge tone="success">Paid</Badge> : <Badge tone="neutral">Open</Badge>}</td>
                        <td className="align-right">
                          {!paid ? <button type="button" className="button button-secondary button-small" disabled={paymentBusy === entry.number} onClick={() => void bookInstallment(selectedLoan, entry)}>
                              {paymentBusy === entry.number ? "Posting…" : "Post"}
                            </button> : null}
                        </td>
                      </tr>;
              })}
                </tbody>
              </table>
            </div>
          </> : null}
      </Modal>
    </div>;
}