import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, Cpu, ImagePlus, LoaderCircle, ScanText, Sparkles } from 'lucide-react';
import { db } from '../db/db';
import { CURRENCIES, MAX_DOCUMENT_BYTES, RECEIPT_ACCEPT } from '../lib/constants';
import { todayISO } from '../lib/dates';
import { minorToInput, parseAmountToMinor } from '../lib/money';
import { suggestCategoryFromMerchant } from '../lib/categorize';
import { scanReceiptInBrowser, type BrowserOcrProgress, type BrowserOcrResult } from '../lib/ocrPipeline';
import { saveDocument, saveTransaction, uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, Field, ProgressBar, SectionCard } from './ui';

interface ReviewForm {
  merchant: string;
  description: string;
  date: string;
  amount: string;
  currency: string;
  rate: string;
  categoryId: string;
  accountId: string;
  notes: string;
}

const EMPTY_PROGRESS: BrowserOcrProgress = { stage: 'Waiting for a receipt photo', progress: 0 };

export function ReceiptScanner() {
  const { settings, rateFor } = useSettings();
  const { notify } = useToast();
  const accounts = useLiveQuery(() => db.accounts.filter((account) => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter((category) => !category.archived && category.type === 'expense').toArray(), []);
  const rules = useLiveQuery(() => db.merchantRules.toArray(), []);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [result, setResult] = useState<BrowserOcrResult | null>(null);
  const [progress, setProgress] = useState<BrowserOcrProgress>(EMPTY_PROGRESS);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<ReviewForm>({
    merchant: '',
    description: '',
    date: todayISO(),
    amount: '',
    currency: 'EUR',
    rate: '',
    categoryId: '',
    accountId: '',
    notes: '',
  });

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (form.accountId || !accounts || accounts.length === 0) return;
    setForm((current) => ({ ...current, accountId: settings.defaultAccountId ?? accounts[0]?.id ?? '' }));
  }, [accounts, form.accountId, settings.defaultAccountId]);

  const overlayBoxes = useMemo(() => {
    if (!result || result.width <= 0 || result.height <= 0) return [];
    return result.regions.slice(0, 60).map((region, index) => ({
      key: index,
      style: {
        left: `${(region.x / result.width) * 100}%`,
        top: `${(region.y / result.height) * 100}%`,
        width: `${(region.width / result.width) * 100}%`,
        height: `${(region.height / result.height) * 100}%`,
      },
    }));
  }, [result]);

  function pickFile(next: File | undefined) {
    setError('');
    setSaved(false);
    setResult(null);
    setProgress(EMPTY_PROGRESS);
    if (!next) return;
    if (!next.type.startsWith('image/')) {
      setError('Choose a JPEG, PNG or WebP receipt photo.');
      return;
    }
    if (next.size > MAX_DOCUMENT_BYTES) {
      setError('The photo is larger than 15 MB. Use a smaller image.');
      return;
    }
    setFile(next);
  }

  async function scan() {
    if (!file) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = await scanReceiptInBrowser(file, {
        languages: settings.ocrLanguages,
        useEast: true,
        onProgress: setProgress,
      });
      setResult(next);
      const total = next.parsed.totalMinor ?? (next.parsed.itemSumMinor > 0 ? next.parsed.itemSumMinor : undefined);
      const currency = next.parsed.currency || 'EUR';
      const rate = rateFor(currency);
      const suggestion = suggestCategoryFromMerchant(
        next.parsed.merchant ?? '',
        next.parsed.rawText.slice(0, 600),
        categories ?? [],
        rules ?? [],
      );
      setForm({
        merchant: next.parsed.merchant ?? '',
        description: next.parsed.merchant ?? 'Receipt expense',
        date: next.parsed.date ?? todayISO(),
        amount: total !== undefined ? minorToInput(total) : '',
        currency,
        rate: currency === 'EUR' ? '' : rate > 0 ? String(rate) : '',
        categoryId: suggestion.categoryId ?? '',
        accountId: settings.defaultAccountId ?? accounts?.[0]?.id ?? '',
        notes: next.warnings.join(' · '),
      });
      notify(`Browser AI read ${next.regions.length} text regions with ${Math.round(next.confidence)}% confidence.`, 'success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The on-device scanner failed.');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!file || !result) return;
    const amountMinor = Math.abs(parseAmountToMinor(form.amount) ?? 0);
    const rate = form.currency === 'EUR' ? 1 : Number(form.rate.replace(',', '.'));
    if (amountMinor <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (!form.accountId) {
      setError('Choose an account.');
      return;
    }
    if (!form.description.trim()) {
      setError('Enter a description.');
      return;
    }
    if (form.currency !== 'EUR' && !(rate > 0)) {
      setError('Enter a valid exchange rate.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const document = await saveDocument({
        name: `Receipt ${form.date} – ${form.merchant || form.description}`.trim(),
        mime: file.type || 'image/jpeg',
        size: file.size,
        kind: 'receipt',
        blob: file,
        ocrText: result.text,
        language: result.language,
        ocrLanguage: settings.ocrLanguages.join('+'),
        ocrConfidence: result.confidence / 100,
        merchantOriginal: result.parsed.merchantRaw,
        merchantNormalized: form.merchant.trim() || undefined,
        tags: ['Receipt scan', result.usedEast ? 'EAST' : 'projection'],
      });
      await saveTransaction({
        type: 'expense',
        date: form.date,
        amountMinor,
        currency: form.currency,
        exchangeRate: rate,
        accountId: form.accountId,
        categoryId: form.categoryId || undefined,
        merchant: form.merchant.trim() || undefined,
        merchantRaw: result.parsed.merchantRaw,
        description: form.description.trim(),
        notes: form.notes.trim() || undefined,
        paymentMethod: result.parsed.paymentMethod,
        vatRate: result.parsed.vatRate,
        vatAmountMinor: result.parsed.vatAmountMinor,
        documentId: document.id,
        source: 'receipt',
        items: result.parsed.items.map((item, index) => ({
          id: uid(),
          description: item.description,
          originalDescription: item.originalDescription,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          amountMinor: item.amountMinor,
          vatRate: item.vatRate,
          vatCode: item.vatCode,
          taxClass: item.taxClass,
          categoryId: item.categoryId,
          confidence: item.confidence,
          kind: item.kind,
          originalText: item.originalText,
          sortOrder: item.sortOrder ?? index,
        })),
      });
      setSaved(true);
      notify('Receipt saved with the on-device OCR result.', 'success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The receipt could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setFile(null);
    setResult(null);
    setProgress(EMPTY_PROGRESS);
    setError('');
    setSaved(false);
    setForm({
      merchant: '',
      description: '',
      date: todayISO(),
      amount: '',
      currency: 'EUR',
      rate: '',
      categoryId: '',
      accountId: settings.defaultAccountId ?? accounts?.[0]?.id ?? '',
      notes: '',
    });
  }

  return (
    <div className="scanner-layout">
      <SectionCard title="Browser AI scanner" subtitle="EAST text detection followed by Tesseract.js line recognition. Photos never leave this device.">
        <div className="scanner-actions">
          <button type="button" className="button button-primary" onClick={() => cameraInput.current?.click()}>
            <Camera size={17} /> Take photo
          </button>
          <button type="button" className="button button-secondary" onClick={() => galleryInput.current?.click()}>
            <ImagePlus size={17} /> Choose image
          </button>
          {file ? <button type="button" className="button button-ghost" onClick={reset}>Clear</button> : null}
        </div>
        <input
          ref={cameraInput}
          type="file"
          accept={RECEIPT_ACCEPT}
          capture="environment"
          hidden
          onChange={(event) => {
            pickFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <input
          ref={galleryInput}
          type="file"
          accept={RECEIPT_ACCEPT}
          hidden
          onChange={(event) => {
            pickFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />

        {previewUrl ? (
          <div className="scanner-preview">
            <img src={previewUrl} alt="Receipt preview" />
            {overlayBoxes.map((box) => <span key={box.key} className="scanner-box" style={box.style} />)}
          </div>
        ) : (
          <div className="scanner-placeholder">
            <ScanText size={34} />
            <strong>Add a receipt to begin</strong>
            <span>Blurry, tilted and low-light photos are deskewed and binarized before detection.</span>
          </div>
        )}

        {busy ? (
          <div className="scanner-progress">
            <ProgressBar value={progress.progress * 100} label={progress.stage} showValue />
            {progress.detail ? <p className="field-hint">{progress.detail}</p> : null}
          </div>
        ) : null}

        {file ? (
          <div className="inline-actions">
            <button type="button" className="button button-primary" onClick={() => void scan()} disabled={busy}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />} Scan on this device
            </button>
          </div>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {result ? (
          <div className="scanner-meta">
            <Badge tone={result.usedEast ? 'success' : 'warning'}>{result.engine}</Badge>
            <Badge tone="info">{Math.round(result.confidence)}% confidence</Badge>
            <span>{result.regions.length} regions · {result.timings.preprocessMs} ms prep · {result.timings.detectMs} ms detect · {result.timings.ocrMs} ms OCR</span>
          </div>
        ) : null}
        {result?.warnings.length ? (
          <p className="field-hint"><AlertTriangle size={13} /> {result.warnings.join(' ')}</p>
        ) : null}
        <p className="field-hint">
          <Cpu size={13} /> TensorFlow.js EAST region detection is optional: when the model weights in <code>public/models/east/</code> are absent, a projection-profile detector takes over. Tesseract reads each crop locally.
        </p>
      </SectionCard>

      <SectionCard title="Structured result" subtitle="Edit the parsed fields, then save to Dexie or let the dual-mode sync engine push it to MongoDB.">
        {saved ? (
          <div className="scanner-saved">
            <CheckCircle2 size={22} />
            <div>
              <strong>Receipt saved</strong>
              <p>It is in your local ledger now. <Link to="/transactions">Open expenses</Link> or scan another receipt.</p>
            </div>
            <button type="button" className="button button-secondary button-small" onClick={reset}>Scan another</button>
          </div>
        ) : null}
        <div className="form-grid form-grid-2">
          <Field label="Merchant" htmlFor="scanner-merchant">
            <input id="scanner-merchant" value={form.merchant} onChange={(event) => setForm({ ...form, merchant: event.target.value })} />
          </Field>
          <Field label="Description" htmlFor="scanner-description">
            <input id="scanner-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          </Field>
          <Field label="Date" htmlFor="scanner-date">
            <input id="scanner-date" type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
          </Field>
          <Field label="Amount" htmlFor="scanner-amount">
            <input id="scanner-amount" inputMode="decimal" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} placeholder="12.90" />
          </Field>
          <Field label="Currency" htmlFor="scanner-currency">
            <select id="scanner-currency" value={form.currency} onChange={(event) => {
              const currency = event.target.value;
              const rate = rateFor(currency);
              setForm({ ...form, currency, rate: currency === 'EUR' ? '' : rate > 0 ? String(rate) : '' });
            }}>
              {CURRENCIES.map((currency) => <option key={currency.code} value={currency.code}>{currency.code} – {currency.label}</option>)}
            </select>
          </Field>
          {form.currency !== 'EUR' ? (
            <Field label="Exchange rate" htmlFor="scanner-rate" hint={`1 ${form.currency} = EUR`}>
              <input id="scanner-rate" inputMode="decimal" value={form.rate} onChange={(event) => setForm({ ...form, rate: event.target.value })} />
            </Field>
          ) : null}
          <Field label="Category" htmlFor="scanner-category">
            <select id="scanner-category" value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
              <option value="">Uncategorised</option>
              {(categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </Field>
          <Field label="Account" htmlFor="scanner-account">
            <select id="scanner-account" value={form.accountId} onChange={(event) => setForm({ ...form, accountId: event.target.value })}>
              <option value="">Choose account</option>
              {(accounts ?? []).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
            </select>
          </Field>
          <Field label="Notes" htmlFor="scanner-notes" className="field-full">
            <input id="scanner-notes" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
          </Field>
        </div>

        {result && result.parsed.items.length > 0 ? (
          <div className="scanner-items">
            <h3>Line items</h3>
            <div className="scanner-item-list">
              {result.parsed.items.map((item, index) => (
                <div className="scanner-item" key={`${item.description}-${index}`}>
                  <span>{item.description}</span>
                  <small>{item.quantity ? `${item.quantity} × ` : ''}{item.vatRate ? `${item.vatRate}% VAT` : 'No VAT'}</small>
                  <strong>{item.amountMinor !== undefined ? minorToInput(item.amountMinor) : '–'}</strong>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="form-actions">
          <button type="button" className="button button-primary" disabled={!result || saving} onClick={() => void save()}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />} {saving ? 'Saving.' : 'Save receipt & expense'}
          </button>
          <button type="button" className="button button-secondary" onClick={reset} disabled={saving}>Clear</button>
        </div>
        {!result ? <p className="field-hint">Fields fill automatically after a scan. You can also enter them manually.</p> : null}
      </SectionCard>
    </div>
  );
}
