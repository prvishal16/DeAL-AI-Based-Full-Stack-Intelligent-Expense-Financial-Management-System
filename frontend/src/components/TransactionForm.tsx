import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRightLeft, Check, Eye, Paperclip, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { db } from '../db/db';
import type { ISODate, ReceiptItem, Split, Transaction, TransactionType } from '../types';
import { availablePaymentMethods, VAT_RATES } from '../lib/constants';
import { currentTime, formatDate, todayISO } from '../lib/dates';
import { formatMoney, formatNumber, parseAmountDetailed, parseAmountToMinor, toBaseMinor } from '../lib/money';
import { findDuplicate } from '../lib/duplicates';
import { suggestCategoryFromMerchant } from '../lib/categorize';
import { saveDocument, saveTransaction, uid, type TransactionDraft } from '../lib/actions';
import { prepareImage } from '../lib/ocr';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, Field } from './ui';
import { DocumentViewer } from './DocumentViewer';
import { ItemsEditor, autoTitleFromItems, itemsTotalMinor as sumItems } from './ItemsEditor';
const TYPE_LABELS: {
  value: TransactionType;
  label: string;
}[] = [
  { value: 'expense', label: "Expense" },
  { value: 'income', label: "Income" },
  { value: 'transfer', label: "Transfer" },
  { value: 'refund', label: "Refund" }
];
function rateToInput(rate: number): string {
  return new Intl.NumberFormat('de-DE', {
    maximumFractionDigits: 4
  }).format(rate);
}
function parseRate(text: string): number {
  const normalized = text.replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : 0;
}

export function TransactionForm({
  initial,
  presetType = 'expense',
  presetDate,
  presetRefundSource,
  presetDescription,
  presetAmountText,
  onSaved,
  onCancel
}: {
  initial?: Transaction;
  presetType?: TransactionType;
  presetDate?: ISODate;
  presetRefundSource?: Transaction;
  presetDescription?: string;
  presetAmountText?: string;
  onSaved?: (transaction: Transaction) => void;
  onCancel: () => void;
}) {
  const {
    settings,
    rateFor
  } = useSettings();
  const {
    notify
  } = useToast();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter(category => !category.archived).toArray(), []);
  const projects = useLiveQuery(() => db.projects.filter(project => project.status === 'active').toArray(), []);
  const rules = useLiveQuery(() => db.merchantRules.toArray(), []);
  const refundCandidates = useLiveQuery(() => db.transactions.where('type').equals('expense').sortBy('date').then(list => list.reverse().slice(0, 200)), []);
  const source = presetRefundSource;
  const [type, setType] = useState<TransactionType>(source ? 'refund' : initial?.type ?? presetType);
  const [amountText, setAmountText] = useState(source ? formatNumber(source.amountMinor) : initial ? formatNumber(initial.amountMinor) : presetAmountText ?? '');
  const [amountResolution, setAmountResolution] = useState<'decimal' | 'grouping' | null>(null);
  const [currency, setCurrency] = useState(source?.currency ?? initial?.currency ?? 'EUR');
  const [rateText, setRateText] = useState(source ? rateToInput(source.exchangeRate) : initial ? rateToInput(initial.exchangeRate) : '');
  const [date, setDate] = useState(initial?.date ?? presetDate ?? todayISO());
  const [time, setTime] = useState(initial?.time ?? currentTime());
  const [description, setDescription] = useState(source ? source.description ? `Refund: ${source.description}` : "Refund" : initial?.description ?? presetDescription ?? '');
  const [merchant, setMerchant] = useState(source?.merchant ?? initial?.merchant ?? initial?.payer ?? '');
  const [categoryId, setCategoryId] = useState(source?.categoryId ?? initial?.categoryId ?? '');
  const [accountId, setAccountId] = useState(source?.accountId ?? initial?.accountId ?? settings.defaultAccountId ?? '');
  const [toAccountId, setToAccountId] = useState(initial?.toAccountId ?? '');
  const [paymentMethod, setPaymentMethod] = useState(source?.paymentMethod ?? initial?.paymentMethod ?? "Girocard");
  const [projectId, setProjectId] = useState(source?.projectId ?? initial?.projectId ?? '');
  const [tagsText, setTagsText] = useState(initial?.tags.join(', ') ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [excluded, setExcluded] = useState(initial?.excludedFromReports ?? false);
  const [refundOfId, setRefundOfId] = useState(source?.id ?? initial?.refundOfId ?? '');
  const [vatRate, setVatRate] = useState(initial?.vatRate ? String(initial.vatRate) : '');
  const [vatAmountText, setVatAmountText] = useState(initial?.vatAmountMinor ? formatNumber(initial.vatAmountMinor) : '');
  const [splitRows, setSplitRows] = useState<{
    id: string;
    categoryId: string;
    amountText: string;
  }[]>(initial?.splits?.map(split => ({
    id: split.id,
    categoryId: split.categoryId,
    amountText: formatNumber(split.amountMinor)
  })) ?? []);
  const [items, setItems] = useState<ReceiptItem[]>(() => (initial?.items ?? []).map((item, index) => ({ ...item, sortOrder: item.sortOrder ?? index })));
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [removeExistingReceipt, setRemoveExistingReceipt] = useState(false);
  const [receiptViewerOpen, setReceiptViewerOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(Boolean(initial));
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(initial?.splits?.length || initial?.excludedFromReports || initial?.vatRate || initial?.items?.length));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  useEffect(() => {
    if (!accountId && accounts && accounts.length > 0) setAccountId(accounts[0].id);
  }, [accounts, accountId]);
  useEffect(() => {
    if (currency !== 'EUR' && !initial) {
      const rate = rateFor(currency);
      if (rate > 0) setRateText(rateToInput(rate));
    }
  }, [currency, rateFor, initial]);
  const parsedAmount = parseAmountDetailed(amountText);
  const resolvedAmountMinor = parsedAmount?.ambiguous
    ? amountResolution === 'grouping'
      ? parsedAmount.alternatives?.[1] ?? 0
      : amountResolution === 'decimal'
        ? parsedAmount.alternatives?.[0] ?? 0
        : 0
    : parsedAmount?.minor ?? 0;
  const amountMinor = Math.abs(resolvedAmountMinor);
  const effectiveRate = currency === 'EUR' ? 1 : parseRate(rateText);
  const baseMinor = toBaseMinor(amountMinor, currency, effectiveRate);
  const vatAmountMinor = vatAmountText.trim() ? Math.abs(parseAmountToMinor(vatAmountText) ?? 0) : 0;
  const vatAmountAmbiguous = Boolean(vatAmountText.trim() && parseAmountDetailed(vatAmountText)?.ambiguous);
  const ambiguousSplit = splitRows.some(row => row.amountText.trim() && parseAmountDetailed(row.amountText)?.ambiguous);
  const categoryOptions = useMemo(() => (categories ?? []).filter(category => category.type === (type === 'income' ? 'income' : 'expense')), [categories, type]);
  const groupedCategories = useMemo(() => {
    const groups = new Map<string, typeof categoryOptions>();
    for (const category of categoryOptions) {
      const list = groups.get(category.group) ?? [];
      list.push(category);
      groups.set(category.group, list);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'en'));
  }, [categoryOptions]);
  function changeType(nextType: TransactionType) {
    setType(nextType);
    setDuplicateWarning(null);
    if (nextType === 'transfer') {
      setCategoryId('');
      setRefundOfId('');
    } else if (nextType === 'income' && categoryId && categories) {
      const currentCategory = categories.find(category => category.id === categoryId);
      if (currentCategory?.type === 'expense') setCategoryId('');
    } else if (nextType === 'expense' && categoryId && categories) {
      const currentCategory = categories.find(category => category.id === categoryId);
      if (currentCategory?.type === 'income') setCategoryId('');
    }
  }
  function applyRefundSource(id: string) {
    setRefundOfId(id);
    const source = (refundCandidates ?? []).find(transaction => transaction.id === id);
    if (!source) return;
    setAmountText(formatNumber(source.amountMinor));
    setCurrency(source.currency);
    setRateText(rateToInput(source.exchangeRate));
    setMerchant(source.merchant ?? '');
    setDescription(source.description ? `Refund: ${source.description}` : "Refund");
    setCategoryId(source.categoryId ?? '');
    setAccountId(source.accountId);
    setProjectId(source.projectId ?? '');
    setPaymentMethod(source.paymentMethod ?? "Girocard");
  }
  function suggestIfNeeded() {
    if (categoryId || type === 'transfer' || !categories || !rules) return;
    const suggestion = suggestCategoryFromMerchant(merchant || description, description, categories, rules, type === 'income' ? 'income' : 'expense');
    if (suggestion.categoryId) setCategoryId(suggestion.categoryId);
  }
  function updateSplit(id: string, patch: Partial<{
    categoryId: string;
    amountText: string;
  }>) {
    setSplitRows(current => current.map(row => row.id === id ? {
      ...row,
      ...patch
    } : row));
  }
  const itemsTotalMinor = sumItems(items);
  const itemTitle = autoTitleFromItems(items);
  function addOtherItem(differenceMinor: number) {
    setItems(current => [...current, {
      id: uid(),
      description: 'Other',
      amountMinor: differenceMinor,
      kind: differenceMinor < 0 ? 'discount' : 'fee',
      originalText: 'Other',
      sortOrder: current.length,
    }]);
  }
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const splits: Split[] | undefined = type === 'expense' && splitRows.length > 0 ? splitRows.map(row => ({
      id: row.id,
      categoryId: row.categoryId,
      amountMinor: Math.abs(parseAmountToMinor(row.amountText) ?? 0)
    })) : undefined;
    const draft: TransactionDraft = {
      type,
      date,
      time,
      amountMinor,
      currency,
      exchangeRate: effectiveRate,
      accountId,
      toAccountId: type === 'transfer' ? toAccountId : undefined,
      categoryId: type === 'transfer' ? undefined : categoryId || undefined,
      projectId: projectId || undefined,
      merchant: merchant || undefined,
      merchantRaw: initial?.merchantRaw,
      payer: type === 'income' ? merchant || initial?.payer : undefined,
      description,
      notes,
      tags: tagsText.split(',').map(tag => tag.trim()).filter(Boolean),
      paymentMethod,
      vatRate: vatRate ? Number(vatRate) : undefined,
      vatAmountMinor: vatAmountMinor || undefined,
      splits,
      items: type === 'transfer' ? undefined : items.filter(item => item.description.trim()).map((item, index) => ({
        ...item,
        description: item.description.trim(),
        sortOrder: index,
      })),
      refundOfId: refundOfId || undefined,
      excludedFromReports: excluded,
      source: initial?.source ?? 'manual',
      documentId: initial?.documentId
    };
    if (!description.trim() && merchant.trim()) draft.description = merchant.trim();
    if (!draft.description?.trim()) draft.description = categoryOptions.find(category => category.id === categoryId)?.name ?? '';
    if (parsedAmount?.ambiguous && !amountResolution) {
      setError('Choose how to interpret the amount before saving.');
      return;
    }
    if (ambiguousSplit) {
      setError('A split amount has an ambiguous decimal separator. Write it more clearly, for example 1.234,56 or 1234.56.');
      return;
    }
    if (vatAmountAmbiguous) {
      setError('The VAT amount has an ambiguous decimal separator. Write it more clearly, for example 1.234,56 or 1234.56.');
      return;
    }
    if (!(amountMinor > 0)) {
      setError("Enter a valid amount greater than 0.");
      return;
    }
    if (type === 'transfer' && !toAccountId) {
      setError("Choose a destination account.");
      return;
    }
    if (currency !== 'EUR' && !(effectiveRate > 0)) {
      setError("Enter an exchange rate greater than 0.");
      return;
    }
    if (splitRows.length > 0) {
      const splitSum = splitRows.reduce((sum, row) => sum + Math.abs(parseAmountToMinor(row.amountText) ?? 0), 0);
      if (Math.abs(splitSum - amountMinor) > 1) {
        setError("Split amounts must add up to the total.");
        return;
      }
      if (splitRows.some(row => !row.categoryId)) {
        setError("Choose a category for each split amount.");
        return;
      }
    }
    setSaving(true);
    try {
      if (!initial && (type === 'expense' || type === 'income' || type === 'refund') && !duplicateWarning) {
        const existing = await db.transactions.toArray();
        const duplicate = findDuplicate({
          date,
          amountMinor: baseMinor,
          description: draft.description,
          merchant,
          type,
          accountId
        }, existing);
        if (duplicate) {
          setDuplicateWarning(`${duplicate.transaction.date === date ? "On the same day" : `On ${formatDate(duplicate.transaction.date)}`} already exists “${duplicate.transaction.description}” for ${formatMoney(duplicate.transaction.baseAmountMinor)}. ${duplicate.reason}.`);
          setSaving(false);
          return;
        }
      }
      let documentId = initial?.documentId;
      if (removeExistingReceipt) documentId = undefined;
      if (attachedFile) {
        let blob: Blob = attachedFile;
        if (attachedFile.type.startsWith('image/')) {
          const prepared = await prepareImage(attachedFile, {
            maxDimension: 2000
          });
          blob = prepared.blob;
        }
        if (blob.size > 15 * 1024 * 1024) throw new Error("The attachment is larger than 15 MB.");
        const document = await saveDocument({
          name: attachedFile.name || "Receipt",
          mime: blob.type || attachedFile.type,
          size: blob.size,
          kind: 'receipt',
          blob,
          tags: []
        });
        documentId = document.id;
      }
      const transaction = await saveTransaction({
        ...draft,
        documentId
      }, initial?.id);
      if (documentId && (attachedFile || !initial?.documentId)) {
        await db.documents.update(documentId, { transactionId: transaction.id });
      }
      notify(initial ? "Transaction updated." : "Transaction saved.");
      onSaved?.(transaction);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The transaction could not be saved.");
    } finally {
      setSaving(false);
    }
  }
  return <form onSubmit={handleSubmit} className="transaction-form" noValidate>
    <div className="type-switcher" role="group" aria-label="Transaction type">
      {TYPE_LABELS.map(option => <button key={option.value} type="button" className={type === option.value ? 'active' : ''} aria-pressed={type === option.value} onClick={() => changeType(option.value)}>
        {option.label}
      </button>)}
    </div>

    {!initial ? <div className="form-mode-bar">
      <div>
        <strong>{detailsOpen ? 'Full details' : 'Quick entry'}</strong>
        <span>{detailsOpen ? 'Products, VAT, splits, projects and notes are available.' : 'Amount, date, description, account and category are enough to save.'}</span>
      </div>
      <button type="button" className="button button-ghost button-small" onClick={() => setDetailsOpen(current => !current)}>
        {detailsOpen ? 'Use quick entry' : 'Add more details'}
      </button>
    </div> : null}

    {type === 'refund' ? <Field label="Original expense" htmlFor="tx-refund-source" hint="The refund reduces spending in the selected category.">
      <select id="tx-refund-source" value={refundOfId} onChange={event => applyRefundSource(event.target.value)}>
        <option value="">Not linked</option>
        {(refundCandidates ?? []).map(transaction => <option key={transaction.id} value={transaction.id}>
          {formatDate(transaction.date)} · {transaction.description} · {formatMoney(transaction.amountMinor, transaction.currency)}
        </option>)}
      </select>
    </Field> : null}

    <div className="form-grid form-grid-2">
      <Field label="Amount" htmlFor="tx-amount">
        <div className="amount-input">
          <input id="tx-amount" inputMode="decimal" value={amountText} onChange={event => {
            setAmountText(event.target.value);
            setAmountResolution(null);
            setDuplicateWarning(null);
          }} placeholder="0,00" autoFocus={!initial} aria-describedby={parsedAmount?.ambiguous ? 'tx-amount-ambiguity' : undefined} />
          <select aria-label="Currency" value={currency} onChange={event => setCurrency(event.target.value)}>
            {[settings.baseCurrency, settings.secondaryCurrency, ...settings.extraCurrencies].filter((code, index, list) => list.indexOf(code) === index).map(code => <option key={code} value={code}>{code}</option>)}
          </select>
        </div>
        {parsedAmount?.ambiguous && parsedAmount.alternatives ? <div className="amount-ambiguity" id="tx-amount-ambiguity">
          <p>This amount could be read in two ways. Choose the intended value:</p>
          <div className="amount-ambiguity-options" role="group" aria-label="Amount interpretation">
            <button type="button" className={amountResolution === 'decimal' ? 'is-selected' : ''} aria-pressed={amountResolution === 'decimal'} onClick={() => setAmountResolution('decimal')}>
              {formatMoney(parsedAmount.alternatives[0], currency)}
              <span>decimal</span>
            </button>
            <button type="button" className={amountResolution === 'grouping' ? 'is-selected' : ''} aria-pressed={amountResolution === 'grouping'} onClick={() => setAmountResolution('grouping')}>
              {formatMoney(parsedAmount.alternatives[1], currency)}
              <span>thousands separator</span>
            </button>
          </div>
        </div> : null}
      </Field>

      <Field label="Date" htmlFor="tx-date">
        <div className="inline-fields">
          <input id="tx-date" type="date" value={date} onChange={event => setDate(event.target.value)} />
          <input type="time" aria-label="Time" value={time} onChange={event => setTime(event.target.value)} />
        </div>
      </Field>
    </div>

    {currency !== 'EUR' ? <div className="form-grid form-grid-2 rate-box">
      <Field label={`Exchange rate (1 € = ? ${currency})`} htmlFor="tx-rate" hint={`Equivalent to ${formatMoney(baseMinor)}. The rate is saved with the transaction.`}>
        <input id="tx-rate" inputMode="decimal" value={rateText} onChange={event => setRateText(event.target.value)} placeholder="e.g. 90.50" />
      </Field>
      <div className="rate-preview">
        <span>Converted</span>
        <strong>{formatMoney(baseMinor)}</strong>
      </div>
    </div> : null}

    <Field label={type === 'transfer' ? 'Description' : 'Description / merchant'} htmlFor="tx-description">
      <input id="tx-description" value={description} onChange={event => {
        setDescription(event.target.value);
        setDuplicateWarning(null);
      }} onBlur={suggestIfNeeded} placeholder={type === 'transfer' ? "e.g. transfer to savings" : "e.g. weekly shop"} />
    </Field>

    <div className="form-grid form-grid-2">
      <Field label="Account" htmlFor="tx-account" required>
        <select id="tx-account" value={accountId} onChange={event => setAccountId(event.target.value)} required>
          <option value="">Choose account</option>
          {(accounts ?? []).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </Field>
      {type === 'transfer' ? <Field label="Destination account" htmlFor="tx-target">
        <select id="tx-target" value={toAccountId} onChange={event => setToAccountId(event.target.value)}>
          <option value="">Choose destination account</option>
          {(accounts ?? []).filter(account => account.id !== accountId).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
        </select>
      </Field> : <Field label="Category" htmlFor="tx-category">
        <select id="tx-category" value={categoryId} onChange={event => {
          setCategoryId(event.target.value);
          setDuplicateWarning(null);
        }}>
          <option value="">Without category</option>
          {groupedCategories.map(([group, options]) => <optgroup key={group} label={group}>
            {options.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </optgroup>)}
        </select>
      </Field>}
    </div>

    {type !== 'transfer' ? <div className="form-grid form-grid-2">
      <Field label={type === 'income' ? "Source / payer" : "Merchant / payee"} htmlFor="tx-merchant">
        <input id="tx-merchant" value={merchant} onChange={event => {
          setMerchant(event.target.value);
          setDuplicateWarning(null);
        }} onBlur={suggestIfNeeded} placeholder={type === 'income' ? 'e.g. Employer or client' : 'e.g. REWE'} />
      </Field>
      <Field label="Payment method" htmlFor="tx-payment">
        <select id="tx-payment" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}>
          {availablePaymentMethods(settings).map(method => <option key={method} value={method}>{method}</option>)}
        </select>
      </Field>
    </div> : <p className="form-hint-box">
      <ArrowRightLeft size={16} aria-hidden="true" /> Transfers count as neither expenses nor income. They only change account balances.
    </p>}

    {detailsOpen ? <>
      {type !== 'transfer' ? <div className="form-grid form-grid-2">
        <Field label="Project / savings goal" htmlFor="tx-project">
          <select id="tx-project" value={projectId} onChange={event => setProjectId(event.target.value)}>
            <option value="">No project</option>
            {(projects ?? []).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </Field>
        <Field label="Tags" htmlFor="tx-tags" hint="Comma-separated, e.g. holiday, reimbursed">
          <input id="tx-tags" value={tagsText} onChange={event => setTagsText(event.target.value)} placeholder="holiday, family" />
        </Field>
      </div> : null}

      <Field label="Notes" htmlFor="tx-notes">
        <textarea id="tx-notes" rows={2} value={notes} onChange={event => setNotes(event.target.value)} placeholder="Optional" />
      </Field>
    </> : null}

    {type !== 'transfer' ? <div className="transaction-items-section">
      <ItemsEditor
        items={items}
        onChange={(next) => setItems(next.map((item) => ({ ...item, id: item.id ?? uid() })))}
        currency={currency}
        categories={categoryOptions}
        targetTotalMinor={amountMinor}
        targetLabel="Transaction"
        onUseItemsTotal={() => setAmountText(formatNumber(itemsTotalMinor))}
        onAddOtherLine={addOtherItem}
        emptyText="No products added. The category and description will be used instead."
      />
      {itemTitle && !description.trim() ? <button type="button" className="text-button" onClick={() => setDescription(itemTitle)}>Use item names as title: {itemTitle}</button> : null}
    </div> : null}

    <div className="attachment-row">
      <label className="button button-secondary button-small" htmlFor="tx-attachment">
        <Paperclip size={15} /> Attach receipt
        <input id="tx-attachment" type="file" accept="image/*,application/pdf" capture="environment" hidden onChange={event => {
          const file = event.target.files?.[0] ?? null;
          if (file && file.size > 15 * 1024 * 1024) {
            setError("The attachment is larger than 15 MB.");
            return;
          }
          setAttachedFile(file);
          setRemoveExistingReceipt(false);
        }} />

      </label>
      {attachedFile ? <span className="attachment-name">
        {attachedFile.name}
        <button type="button" className="icon-button icon-button-small" aria-label="Remove attachment" onClick={() => setAttachedFile(null)}>
          <Trash2 size={13} />
        </button>
      </span> : initial?.documentId && !removeExistingReceipt ? <span className="attachment-name">
        Receipt attached
        <button type="button" className="text-button" onClick={() => setReceiptViewerOpen(true)}><Eye size={13} /> View</button>
        <button type="button" className="text-button" onClick={() => setRemoveExistingReceipt(true)}>Remove</button>
      </span> : <span className="field-hint">Optional: photo or PDF (max. 15 MB)</span>}
    </div>

    <details open={advancedOpen} onToggle={event => setAdvancedOpen((event.target as HTMLDetailsElement).open)}>
      <summary>Advanced: splits, tax, exclusion</summary>
      <div className="advanced-body">
        {type === 'expense' ? <div className="split-section">
            <div className="section-mini-head">
              <div>
                <strong>Split amounts</strong>
                <p className="field-hint">Split an expense across several categories.</p>
              </div>
              <button type="button" className="button button-secondary button-small" onClick={() => setSplitRows(current => [...current, {
                id: uid(),
                categoryId: '',
                amountText: ''
              }])}>
                <Plus size={14} /> Split amount
              </button>
            </div>
            {splitRows.length === 0 ? <p className="inline-empty">No split — the main category is used.</p> : splitRows.map((row, index) => <div className="split-row" key={row.id}>
              <select aria-label={`Split category ${index + 1}`} value={row.categoryId} onChange={event => updateSplit(row.id, {
              categoryId: event.target.value
              })}>
                <option value="">Category</option>
                {categoryOptions.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
              <input aria-label={`Amount / split amount ${index + 1}`} inputMode="decimal" placeholder="0,00" aria-invalid={Boolean(row.amountText.trim() && parseAmountDetailed(row.amountText)?.ambiguous)} value={row.amountText} onChange={event => updateSplit(row.id, {
                amountText: event.target.value
              })} />
              <button type="button" className="icon-button" aria-label="Remove split" onClick={() => setSplitRows(current => current.filter(entry => entry.id !== row.id))}>
                <Trash2 size={15} />
              </button>
            </div>)}
            {splitRows.length > 0 ? <p className={`field-hint ${Math.abs(splitRows.reduce((sum, row) => sum + Math.abs(parseAmountToMinor(row.amountText) ?? 0), 0) - amountMinor) > 1 ? 'text-danger' : ''}`}>
              Split: {formatMoney(splitRows.reduce((sum, row) => sum + Math.abs(parseAmountToMinor(row.amountText) ?? 0), 0), currency)} of {formatMoney(amountMinor, currency)}
            </p> : null}
            {ambiguousSplit ? <p className="field-hint text-danger">A split amount is ambiguous. Write it more clearly, for example 1.234,56 or 1234.56.</p> : null}
          </div> : null}

        <div className="form-grid form-grid-3">
          <Field label="VAT rate" htmlFor="tx-vat-rate">
            <select id="tx-vat-rate" value={vatRate} onChange={event => setVatRate(event.target.value)}>
              <option value="">No tax rate</option>
              {VAT_RATES.map(rate => <option key={rate} value={rate}>{rate} %</option>)}
            </select>
          </Field>
          <Field label="VAT amount" htmlFor="tx-vat-amount">
            <input id="tx-vat-amount" inputMode="decimal" aria-invalid={vatAmountAmbiguous} value={vatAmountText} onChange={event => setVatAmountText(event.target.value)} placeholder="0,00" />
            {vatAmountAmbiguous ? <p className="field-hint text-danger">Ambiguous amount. Write it more clearly, for example 1.234,56 or 1234.56.</p> : null}
          </Field>
          <div className="field checkbox-field">
            <label htmlFor="tx-excluded">
              <input id="tx-excluded" type="checkbox" checked={excluded} onChange={event => setExcluded(event.target.checked)} />
              Exclude from reports
            </label>
            <p className="field-hint">The account balance is still included.</p>
          </div>
        </div>
      </div>
    </details>

    {duplicateWarning ? <div className="warning-box" role="alert">
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        <strong>Possible duplicate</strong>
        <p>{duplicateWarning}</p>
        <button type="submit" className="button button-warning button-small" disabled={saving}>
          Save anyway
        </button>
      </div>
    </div> : null}

    {error ? <p className="form-error" role="alert">{error}</p> : null}

    <div className="form-actions">
      <button type="button" className="button button-ghost" onClick={onCancel}>Cancel</button>
      <button type="submit" className="button button-primary" disabled={saving}>
        {saving ? "Saving…" : duplicateWarning ? "Save anyway" : <><Check size={16} /> {initial ? "Save changes" : "Save transaction"}</>}
      </button>
    </div>
    <div className="form-footnote">
      <Badge tone="neutral">{initial ? "Edit" : "New transaction"}</Badge>
      {excluded ? <Badge tone="warning">Excluded from reports</Badge> : null}
    </div>
    {initial?.documentId ? <DocumentViewer documentId={initial.documentId} open={receiptViewerOpen} onClose={() => setReceiptViewerOpen(false)} /> : null}
  </form>;
}