import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRightLeft, Banknote, CheckCircle2, Clock3, Globe2, Pencil, Plus, Search, Send, Trash2, XCircle } from 'lucide-react';
import { db } from '../db/db';
import type { ISODate, Remittance, RemittanceMethod, RemittanceStatus } from '../types';
import { CURRENCIES } from '../lib/constants';
import { formatDate, todayISO } from '../lib/dates';
import { formatMoney, minorToInput, parseAmountToMinor, toBaseMinor } from '../lib/money';
import { useSettings } from '../hooks/useSettings';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { Badge, EmptyState, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';

const STATUS_LABELS: Record<RemittanceStatus, string> = { planned: 'Planned', sent: 'Sent', delivered: 'Delivered', failed: 'Failed' };
const METHOD_LABELS: Record<RemittanceMethod, string> = { bank: 'Bank transfer', cash: 'Cash pickup', digital: 'Digital wallet', other: 'Other' };
const COUNTRIES = ['India', 'Pakistan', 'Bangladesh', 'Philippines', 'Nigeria', 'Kenya', 'Mexico', 'Turkey', 'Poland', 'Romania', 'Other'];

function emptyForm(today: ISODate) {
  return {
    date: today,
    amount: '',
    currency: 'INR',
    exchangeRate: '90',
    fee: '',
    beneficiaryName: '',
    beneficiaryCountry: 'India',
    method: 'bank' as RemittanceMethod,
    status: 'planned' as RemittanceStatus,
    reference: '',
    notes: '',
  };
}

export default function Remittances() {
  const { settings } = useSettings();
  const remittances = useLiveQuery(() => db.remittances.orderBy('date').reverse().toArray(), []);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(() => emptyForm(todayISO()));
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | RemittanceStatus>('all');
  const [query, setQuery] = useState('');
  const currencies = CURRENCIES.map(currency => currency.code);

  const filtered = useMemo(() => (remittances ?? []).filter(remittance => {
    if (statusFilter !== 'all' && remittance.status !== statusFilter) return false;
    const haystack = `${remittance.beneficiaryName} ${remittance.beneficiaryCountry} ${remittance.reference ?? ''} ${remittance.notes ?? ''}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [remittances, statusFilter, query]);
  const totals = useMemo(() => {
    const rows = remittances ?? [];
    return {
      sent: rows.filter(row => row.status === 'sent' || row.status === 'delivered').reduce((sum, row) => sum + row.baseAmountMinor, 0),
      fees: rows.reduce((sum, row) => sum + toBaseMinor(row.feeMinor, row.currency, row.exchangeRate), 0),
      pending: rows.filter(row => row.status === 'planned' || row.status === 'sent').length,
      countries: new Set(rows.map(row => row.beneficiaryCountry)).size,
    };
  }, [remittances]);
  const byCountry = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of remittances ?? []) map.set(row.beneficiaryCountry, (map.get(row.beneficiaryCountry) ?? 0) + row.baseAmountMinor);
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [remittances]);

  function startCreate() {
    setEditingId(null);
    setForm(emptyForm(todayISO()));
    setError('');
    setOpen(true);
  }

  function startEdit(remittance: Remittance) {
    setEditingId(remittance.id);
    setForm({
      date: remittance.date,
      amount: minorToInput(remittance.amountMinor),
      currency: remittance.currency,
      exchangeRate: String(remittance.exchangeRate),
      fee: remittance.feeMinor ? minorToInput(remittance.feeMinor) : '',
      beneficiaryName: remittance.beneficiaryName,
      beneficiaryCountry: remittance.beneficiaryCountry,
      method: remittance.method,
      status: remittance.status,
      reference: remittance.reference ?? '',
      notes: remittance.notes ?? '',
    });
    setError('');
    setOpen(true);
  }

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm(current => ({ ...current, [key]: value }));
  }

  async function save() {
    const amountMinor = parseAmountToMinor(form.amount);
    const feeMinor = form.fee ? parseAmountToMinor(form.fee) : 0;
    const exchangeRate = Number(form.exchangeRate.replace(',', '.'));
    if (!form.beneficiaryName.trim()) return setError('Enter the beneficiary name.');
    if (!form.beneficiaryCountry.trim()) return setError('Enter the destination country.');
    if (amountMinor === null || amountMinor <= 0) return setError('Enter a valid amount.');
    if (feeMinor === null || feeMinor < 0) return setError('Enter a valid fee or leave it empty.');
    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) return setError('Enter a valid exchange rate.');
    if (form.currency === settings.baseCurrency && exchangeRate !== 1) return setError(`Use an exchange rate of 1 for ${settings.baseCurrency}.`);
    const now = new Date().toISOString();
    const baseAmountMinor = toBaseMinor(amountMinor, form.currency, exchangeRate) + toBaseMinor(feeMinor, form.currency, exchangeRate);
    if (editingId) {
      await db.remittances.update(editingId, {
        date: form.date,
        amountMinor,
        currency: form.currency,
        exchangeRate,
        baseAmountMinor,
        feeMinor,
        beneficiaryName: form.beneficiaryName.trim(),
        beneficiaryCountry: form.beneficiaryCountry.trim(),
        method: form.method,
        status: form.status,
        reference: form.reference.trim() || undefined,
        notes: form.notes.trim() || undefined,
        updatedAt: now,
      });
      await recordAudit('trash', editingId, 'update', `Remittance updated: ${form.beneficiaryName.trim()}`);
    } else {
      const remittance: Remittance = {
        id: uid(),
        date: form.date,
        amountMinor,
        currency: form.currency,
        exchangeRate,
        baseAmountMinor,
        feeMinor,
        beneficiaryName: form.beneficiaryName.trim(),
        beneficiaryCountry: form.beneficiaryCountry.trim(),
        method: form.method,
        status: form.status,
        reference: form.reference.trim() || undefined,
        notes: form.notes.trim() || undefined,
        createdAt: now,
        updatedAt: now,
      };
      await db.remittances.add(remittance);
      await recordAudit('trash', remittance.id, 'create', `Remittance created: ${remittance.beneficiaryName}`);
    }
    setOpen(false);
  }

  async function setStatus(remittance: Remittance, status: RemittanceStatus) {
    await db.remittances.update(remittance.id, { status, updatedAt: new Date().toISOString() });
    await recordAudit('trash', remittance.id, 'update', `Remittance marked ${STATUS_LABELS[status].toLowerCase()}: ${remittance.beneficiaryName}`);
  }

  async function remove(remittance: Remittance) {
    if (!window.confirm(`Delete remittance to ${remittance.beneficiaryName}? It can be restored from Trash.`)) return;
    await moveToTrash('remittance', remittance.id, `${remittance.beneficiaryName} · ${formatDate(remittance.date)}`, remittance);
    await db.remittances.delete(remittance.id);
    await recordAudit('trash', remittance.id, 'delete', `Remittance moved to trash: ${remittance.beneficiaryName}`);
  }

  return <div className="page">
    <PageHeader
      title="Remittances"
      subtitle="Track international transfers, fees, beneficiaries and delivery status separately from everyday spending."
      actions={<button type="button" className="button button-primary" onClick={startCreate}><Plus size={16} /> New remittance</button>}
    />

    <div className="stat-grid four">
      <StatCard label="Total sent" value={formatMoney(totals.sent, settings.baseCurrency)} icon={<Send size={19} />} detail="Sent and delivered transfers" />
      <StatCard label="Fees paid" value={formatMoney(totals.fees, settings.baseCurrency)} icon={<Banknote size={19} />} detail="Converted to base currency" />
      <StatCard label="In progress" value={totals.pending} icon={<Clock3 size={19} />} detail="Planned or sent" />
      <StatCard label="Corridors" value={totals.countries} icon={<Globe2 size={19} />} detail="Destination countries" />
    </div>

    <div className="reports-grid remittance-top">
      <SectionCard title="Transfers" subtitle={`${filtered.length} of ${(remittances ?? []).length} record(s)`}>
        <div className="toolbar remittance-toolbar">
          <label className="search-field"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search beneficiary, country or reference" aria-label="Search remittances" /></label>
          <label className="field-inline"><span>Status</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">All</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        {filtered.length > 0 ? <div className="table-scroll" tabIndex={0}><table className="data-table remittance-table">
          <caption className="sr-only">International remittances</caption>
          <thead><tr><th>Date</th><th>Beneficiary</th><th>Method</th><th className="align-right">Sent</th><th className="align-right">Fee</th><th>Status</th><th className="align-right">Actions</th></tr></thead>
          <tbody>{filtered.map(remittance => <tr key={remittance.id}>
            <td data-label="Date">{formatDate(remittance.date)}</td>
            <td data-label="Beneficiary"><strong>{remittance.beneficiaryName}</strong><small>{remittance.beneficiaryCountry}{remittance.reference ? ` · ${remittance.reference}` : ''}</small></td>
            <td data-label="Method">{METHOD_LABELS[remittance.method]}</td>
            <td data-label="Sent" className="align-right"><strong>{formatMoney(remittance.amountMinor, remittance.currency)}</strong><small>{formatMoney(remittance.baseAmountMinor, settings.baseCurrency)} total</small></td>
            <td data-label="Fee" className="align-right">{remittance.feeMinor > 0 ? formatMoney(remittance.feeMinor, remittance.currency) : '–'}</td>
            <td data-label="Status"><Badge tone={remittance.status === 'delivered' ? 'success' : remittance.status === 'failed' ? 'danger' : remittance.status === 'sent' ? 'accent' : 'warning'}>{STATUS_LABELS[remittance.status]}</Badge></td>
            <td data-label="Actions" className="align-right"><div className="row-actions">
              {remittance.status === 'planned' ? <button type="button" className="icon-button" title="Mark sent" aria-label="Mark sent" onClick={() => setStatus(remittance, 'sent')}><Send size={15} /></button> : null}
              {remittance.status === 'sent' ? <button type="button" className="icon-button" title="Mark delivered" aria-label="Mark delivered" onClick={() => setStatus(remittance, 'delivered')}><CheckCircle2 size={15} /></button> : null}
              {remittance.status !== 'failed' && remittance.status !== 'delivered' ? <button type="button" className="icon-button" title="Mark failed" aria-label="Mark failed" onClick={() => setStatus(remittance, 'failed')}><XCircle size={15} /></button> : null}
              <button type="button" className="icon-button" title="Edit" aria-label="Edit remittance" onClick={() => startEdit(remittance)}><Pencil size={15} /></button>
              <button type="button" className="icon-button danger" title="Delete" aria-label="Delete remittance" onClick={() => remove(remittance)}><Trash2 size={15} /></button>
            </div></td>
          </tr>)}</tbody>
        </table></div> : <EmptyState icon={<Send size={22} />} title={query || statusFilter !== 'all' ? 'No matching remittances' : 'No remittances tracked yet'} text={query || statusFilter !== 'all' ? 'Adjust the search or status filter.' : 'Record a transfer to keep beneficiary and fee history in one place.'} action={!query && statusFilter === 'all' ? <button type="button" className="button button-primary" onClick={startCreate}><Plus size={16} /> New remittance</button> : undefined} />}
      </SectionCard>

      <SectionCard title="Destination breakdown" subtitle="All-time remittance amount by country">
        {byCountry.length > 0 ? <div className="stack-list">{byCountry.map(([country, amount]) => <div className="stack-row" key={country}><span className="country-pill">{country.slice(0, 2).toUpperCase()}</span><div><strong>{country}</strong><small>{formatMoney(amount, settings.baseCurrency)}</small></div><Badge tone="neutral">{totals.sent > 0 ? `${Math.round(amount / totals.sent * 100)}%` : '0%'}</Badge></div>)}</div> : <p className="inline-empty">Destination data appears after the first transfer.</p>}
      </SectionCard>
    </div>

    <Modal open={open} onClose={() => setOpen(false)} title={editingId ? 'Edit remittance' : 'New remittance'} size="lg" footer={<><button type="button" className="button button-secondary" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={save}>{editingId ? 'Save changes' : 'Save remittance'}</button></>}>
      {error ? <div className="alert alert-danger" role="alert">{error}</div> : null}
      <div className="form-grid three">
        <label className="field"><span>Date</span><input type="date" value={form.date} onChange={event => update('date', event.target.value)} /></label>
        <label className="field"><span>Amount</span><input inputMode="decimal" value={form.amount} onChange={event => update('amount', event.target.value)} placeholder="0,00" /></label>
        <label className="field"><span>Currency</span><select value={form.currency} onChange={event => update('currency', event.target.value)}>{currencies.map(code => <option key={code} value={code}>{code}</option>)}</select></label>
      </div>
      <div className="form-grid three">
        <label className="field"><span>Exchange rate per {settings.baseCurrency}</span><input inputMode="decimal" value={form.exchangeRate} onChange={event => update('exchangeRate', event.target.value)} disabled={form.currency === settings.baseCurrency} /></label>
        <label className="field"><span>Fee (same currency)</span><input inputMode="decimal" value={form.fee} onChange={event => update('fee', event.target.value)} placeholder="0,00" /></label>
        <label className="field"><span>Method</span><select value={form.method} onChange={event => update('method', event.target.value as RemittanceMethod)}>{Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <div className="form-grid two">
        <label className="field"><span>Beneficiary</span><input value={form.beneficiaryName} onChange={event => update('beneficiaryName', event.target.value)} placeholder="Full name" /></label>
        <label className="field"><span>Destination country</span><input list="remittance-countries" value={form.beneficiaryCountry} onChange={event => update('beneficiaryCountry', event.target.value)} /><datalist id="remittance-countries">{COUNTRIES.map(country => <option key={country} value={country} />)}</datalist></label>
      </div>
      <div className="form-grid three">
        <label className="field"><span>Status</span><select value={form.status} onChange={event => update('status', event.target.value as RemittanceStatus)}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field"><span>Reference (optional)</span><input value={form.reference} onChange={event => update('reference', event.target.value)} placeholder="Transfer reference" /></label>
        <label className="field"><span>Notes (optional)</span><input value={form.notes} onChange={event => update('notes', event.target.value)} placeholder="Purpose or reminder" /></label>
      </div>
      {form.amount && parseAmountToMinor(form.amount) ? <div className="info-tile"><ArrowRightLeft size={18} /><div><strong>Total from your accounts</strong><p>{formatMoney(toBaseMinor(parseAmountToMinor(form.amount) ?? 0, form.currency, Number(form.exchangeRate.replace(',', '.')) || 1) + toBaseMinor(form.fee ? parseAmountToMinor(form.fee) ?? 0 : 0, form.currency, Number(form.exchangeRate.replace(',', '.')) || 1), settings.baseCurrency)} including the fee. Remittances stay separate from regular income and expense reports.</p></div></div> : null}
    </Modal>
  </div>;
}
