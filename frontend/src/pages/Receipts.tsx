import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, Copy, Eye, FileImage, LoaderCircle, Maximize2, PenLine, Pencil, Receipt as ReceiptIcon, RotateCcw, RotateCw, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { db } from '../db/db';
import type { ParsedReceipt, ParsedReceiptItem } from '../lib/receiptParser';
import type { ISODate, Transaction } from '../types';
import { MAX_DOCUMENT_BYTES, RECEIPT_ACCEPT, VAT_RATES, availablePaymentMethods } from '../lib/constants';
import { formatDate, formatDateTime, todayISO } from '../lib/dates';
import { formatMoney, minorToInput, parseAmountToMinor } from '../lib/money';
import { languageName } from '../lib/language';
import { cropImageBlob, prepareImage, recognizeReceipt, rotateImageBlob } from '../lib/ocr';
import { readAiScanSettings, scanReceiptWithAi } from '../lib/aiScan';
import { suggestCategoryFromMerchant } from '../lib/categorize';
import { deleteDocument, duplicateTransaction, saveDocument, saveTransaction, uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Modal, PageHeader, ProgressBar, SectionCard } from '../components/ui';
import { DocumentViewer } from '../components/DocumentViewer';
import { TransactionForm } from '../components/TransactionForm';
import { ItemsEditor, type EditableReceiptItem } from '../components/ItemsEditor';
import { useQuickAdd } from '../components/QuickAdd';
type Stage = 'idle' | 'processing' | 'crop' | 'review' | 'saved';
type CropMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';
interface CropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}
const FULL_CROP: CropRegion = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.08;
interface ReviewState {
  merchant: string;
  merchantRaw?: string;
  description: string;
  date: ISODate;
  time: string;
  amountText: string;
  currency: string;
  rateText: string;
  paymentMethod: string;
  vatRate: string;
  vatAmountText: string;
  categoryId: string;
  accountId: string;
  notes: string;
  items: ParsedReceiptItem[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function ReceiptCropEditor({
  src,
  width,
  height,
  crop,
  onChange,
}: {
  src: string;
  width: number;
  height: number;
  crop: CropRegion;
  onChange: (crop: CropRegion) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    mode: CropMode;
    startX: number;
    startY: number;
    crop: CropRegion;
    bounds: DOMRect;
  } | null>(null);

  function begin(mode: CropMode, event: ReactPointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const bounds = frameRef.current?.getBoundingClientRect();
    if (!bounds) return;
    frameRef.current?.setPointerCapture(event.pointerId);
    drag.current = { mode, startX: event.clientX, startY: event.clientY, crop, bounds };
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const dx = (event.clientX - current.startX) / current.bounds.width;
    const dy = (event.clientY - current.startY) / current.bounds.height;
    const start = current.crop;
    if (current.mode === 'move') {
      onChange({
        ...start,
        x: clamp(start.x + dx, 0, 1 - start.width),
        y: clamp(start.y + dy, 0, 1 - start.height),
      });
      return;
    }
    let x = start.x;
    let y = start.y;
    let nextWidth = start.width;
    let nextHeight = start.height;
    if (current.mode.includes('w')) {
      x = clamp(start.x + dx, 0, start.x + start.width - MIN_CROP);
      nextWidth = start.width + (start.x - x);
    }
    if (current.mode.includes('e')) {
      nextWidth = clamp(start.width + dx, MIN_CROP, 1 - start.x);
    }
    if (current.mode.includes('n')) {
      y = clamp(start.y + dy, 0, start.y + start.height - MIN_CROP);
      nextHeight = start.height + (start.y - y);
    }
    if (current.mode.includes('s')) {
      nextHeight = clamp(start.height + dy, MIN_CROP, 1 - start.y);
    }
    onChange({ x, y, width: nextWidth, height: nextHeight });
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>) {
    drag.current = null;
    if (frameRef.current?.hasPointerCapture(event.pointerId)) {
      frameRef.current.releasePointerCapture(event.pointerId);
    }
  }

  return <div
    ref={frameRef}
    className="receipt-crop-frame"
    style={{ aspectRatio: `${width} / ${height}` }}
    onPointerMove={move}
    onPointerUp={finish}
    onPointerCancel={finish}
  >
    <img src={src} alt="Receipt to crop and rotate" className="receipt-crop-image" draggable={false} />
    <div
      className="receipt-crop-box"
      style={{
        left: `${crop.x * 100}%`,
        top: `${crop.y * 100}%`,
        width: `${crop.width * 100}%`,
        height: `${crop.height * 100}%`,
      }}
      onPointerDown={(event) => begin('move', event)}
    >
      <span className="receipt-crop-grid" aria-hidden="true" />
      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => <span
        key={corner}
        className={`receipt-crop-handle handle-${corner}`}
        aria-hidden="true"
        onPointerDown={(event) => begin(corner, event)}
      />)}
    </div>
  </div>;
}

export default function Receipts() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    settings,
    rateFor
  } = useSettings();
  const {
    notify
  } = useToast();
  const { open: openQuickAdd } = useQuickAdd();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter(category => !category.archived && category.type === 'expense').toArray(), []);
  const rules = useLiveQuery(() => db.merchantRules.toArray(), []);
  const receipts = useLiveQuery(() => db.documents.where('kind').equals('receipt').reverse().sortBy('createdAt'), []);
  const cameraInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({
    status: '',
    progress: 0
  });
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [scanEngine, setScanEngine] = useState<'on-device' | 'ai'>('on-device');
  const aiSettings = readAiScanSettings();
  const aiConfigured = aiSettings.enabled && aiSettings.hasKey;
  const [confidence, setConfidence] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [enhancedBlob, setEnhancedBlob] = useState<Blob | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [crop, setCrop] = useState<CropRegion>(FULL_CROP);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedTransaction, setSavedTransaction] = useState<Transaction | null>(null);
  const [previewDocument, setPreviewDocument] = useState<string | undefined>(undefined);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [processingFile, setProcessingFile] = useState('');
  const [previewImageOpen, setPreviewImageOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [archiveQuery, setArchiveQuery] = useState('');
  const [archiveFilter, setArchiveFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [archiveLimit, setArchiveLimit] = useState(12);
  const incoming = (location.state as { scanFile?: File } | null)?.scanFile;
  const consumedIncoming = useRef<File | null>(null);

  useEffect(() => {
    if (!blob) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  const [enhancedUrl, setEnhancedUrl] = useState('');
  useEffect(() => {
    if (!enhancedBlob) {
      setEnhancedUrl('');
      return;
    }
    const url = URL.createObjectURL(enhancedBlob);
    setEnhancedUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [enhancedBlob]);

  useEffect(() => {
    if (!incoming || consumedIncoming.current === incoming) return;
    consumedIncoming.current = incoming;
    void handleFile(incoming);
    navigate(location.pathname, { replace: true, state: null });
  }, [incoming, location.pathname, navigate]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError('');
    setSavedTransaction(null);
    if (!file.type.startsWith('image/')) {
      setError("Choose an image (JPEG, PNG or WebP). HEIC photos must be supported by your browser.");
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError("The receipt is larger than 15 MB. Please reduce the photo size.");
      return;
    }
    setProcessingFile(file.name);
    setStage('processing');
    setParsed(null);
    setReview(null);
    setEnhancedBlob(null);
    setCrop(FULL_CROP);
    setProgress({
      status: "Optimizing image",
      progress: 0.01
    });
    try {
      const optimized = await prepareImage(file, {
        maxDimension: 2400,
        enhance: false,
        quality: 0.93
      });
      setBlob(optimized.blob);
      setImageSize({ width: optimized.width, height: optimized.height });
      setStage('crop');
    } catch (prepareError) {
      setError(prepareError instanceof Error ? prepareError.message : "The image could not be prepared.");
      setStage('idle');
    } finally {
      if (cameraInput.current) cameraInput.current.value = '';
      if (uploadInput.current) uploadInput.current.value = '';
      setProcessingFile('');
    }
  }

  async function applyParsedReceipt(nextParsed: ParsedReceipt, nextConfidence: number, engine: 'on-device' | 'ai') {
    setParsed(nextParsed);
    setConfidence(nextConfidence);
    setScanEngine(engine);
    const suggestion = suggestCategoryFromMerchant(nextParsed.merchant ?? '', nextParsed.rawText.slice(0, 500), categories ?? [], rules ?? []);
    const total = nextParsed.totalMinor ?? (nextParsed.itemSumMinor > 0 ? nextParsed.itemSumMinor : undefined);
    const currency = nextParsed.currency || 'EUR';
    const rate = rateFor(currency);
    setReview({
      merchant: nextParsed.merchant ?? '',
      merchantRaw: nextParsed.merchantRaw,
      description: nextParsed.merchant ?? "Receipt",
      date: nextParsed.date ?? todayISO(),
      time: nextParsed.time ?? '',
      amountText: total !== undefined ? minorToInput(total) : '',
      currency,
      rateText: currency === 'EUR' ? '' : rate > 0 ? String(rate) : '',
      paymentMethod: nextParsed.paymentMethod ?? '',
      vatRate: nextParsed.vatRate ? String(nextParsed.vatRate) : '',
      vatAmountText: nextParsed.vatAmountMinor ? minorToInput(nextParsed.vatAmountMinor) : '',
      categoryId: suggestion.categoryId ?? '',
      accountId: settings.defaultAccountId ?? accounts?.[0]?.id ?? '',
      notes: '',
      items: nextParsed.items
    });
    setStage('review');
  }

  async function readPreparedReceipt() {
    if (!blob) return;
    setError('');
    setStage('processing');
    setProgress({ status: 'Preparing text recognition', progress: 0.02 });
    try {
      let ocrBlob = blob;
      if (crop.x > 0.001 || crop.y > 0.001 || crop.width < 0.999 || crop.height < 0.999) {
        ocrBlob = (await cropImageBlob(blob, crop)).blob;
      }
      const ai = readAiScanSettings();
      if (ai.enabled && ai.hasKey) {
        setProgress({ status: `Reading with ${ai.provider === 'gemini' ? 'Gemini' : ai.provider === 'anthropic' ? 'Claude' : 'OpenAI'}`, progress: 0.2 });
        try {
          const aiParsed = await scanReceiptWithAi(ocrBlob);
          setEnhancedBlob(null);
          await applyParsedReceipt(aiParsed, aiParsed.confidence * 100, 'ai');
          return;
        } catch (aiError) {
          notify(`${aiError instanceof Error ? aiError.message : 'AI scanning failed.'} Using on-device OCR instead.`, 'info');
          setProgress({ status: 'Preparing on-device text recognition', progress: 0.1 });
        }
      }
      const ocrFile = new File([ocrBlob], 'deal-receipt.jpg', { type: 'image/jpeg' });
      const result = await recognizeReceipt(ocrFile, setProgress);
      setEnhancedBlob(result.enhancedPreview ?? null);
      await applyParsedReceipt(result.parsed, result.confidence, 'on-device');
    } catch (ocrError) {
      setError(ocrError instanceof Error ? ocrError.message : "The receipt could not be processed.");
      setStage('crop');
    }
  }

  async function rotatePreparedReceipt(direction: 'left' | 'right') {
    if (!blob) return;
    try {
      const rotated = await rotateImageBlob(blob, direction);
      setBlob(rotated.blob);
      setImageSize({ width: rotated.width, height: rotated.height });
      setCrop(FULL_CROP);
    } catch (rotateError) {
      notify(rotateError instanceof Error ? rotateError.message : 'This image could not be rotated.', 'info');
    }
  }
  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    void handleFile(event.target.files?.[0]);
  }
  function reset() {
    setStage('idle');
    setParsed(null);
    setReview(null);
    setBlob(null);
    setEnhancedBlob(null);
    setImageSize({ width: 0, height: 0 });
    setCrop(FULL_CROP);
    setError('');
    setSavedTransaction(null);
    setProgress({
      status: '',
      progress: 0
    });
    setConfidence(0);
    setScanEngine('on-device');
  }
  async function saveReceipt() {
    if (!review || !blob) return;
    const amountMinor = Math.abs(parseAmountToMinor(review.amountText) ?? 0);
    if (amountMinor <= 0) {
      setError("Enter an amount greater than 0.");
      return;
    }
    if (!review.description.trim()) {
      setError("Please add a description.");
      return;
    }
    if (!review.accountId) {
      setError("Choose an account.");
      return;
    }
    const rate = review.currency === 'EUR' ? 1 : Number(review.rateText.replace(',', '.'));
    if (review.currency !== 'EUR' && !(rate > 0)) {
      setError("Enter a valid exchange rate.");
      return;
    }
    setSaving(true);
    setError('');
    try {
      const document = await saveDocument({
        name: `Receipt ${review.date} – ${review.merchant || review.description}`.trim(),
        mime: 'image/jpeg',
        size: blob.size,
        kind: 'receipt',
        blob,
        ocrText: parsed?.rawText,
        language: parsed?.language,
        ocrConfidence: confidence / 100,
        merchantOriginal: review.merchantRaw,
        merchantNormalized: review.merchant.trim() || undefined,
        tags: ["Receipt scan"]
      });
      const transaction = await saveTransaction({
        type: 'expense',
        date: review.date,
        time: review.time || undefined,
        amountMinor,
        currency: review.currency,
        exchangeRate: rate,
        accountId: review.accountId,
        categoryId: review.categoryId || undefined,
        merchant: review.merchant.trim() || undefined,
        merchantRaw: review.merchantRaw?.trim() || undefined,
        description: review.description.trim(),
        notes: review.notes.trim() || undefined,
        paymentMethod: review.paymentMethod || undefined,
        vatRate: review.vatRate ? Number(review.vatRate) : undefined,
        vatAmountMinor: review.vatAmountText ? Math.abs(parseAmountToMinor(review.vatAmountText) ?? 0) : undefined,
        items: review.items.filter(item => item.description.trim()).map((item, index) => ({
          id: uid(),
          description: item.description.trim(),
          originalDescription: item.originalDescription ?? item.originalText,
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
          sortOrder: index
        })),
        documentId: document.id,
        source: 'receipt'
      });
      await db.documents.update(document.id, {
        transactionId: transaction.id
      });
      setSavedTransaction(transaction);
      setStage('saved');
      notify("Receipt saved and added as an expense.", 'success');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The receipt could not be saved.");
    } finally {
      setSaving(false);
    }
  }
  async function duplicateLinked(transaction: Transaction) {
    const copy = await duplicateTransaction(transaction.id);
    if (copy) notify(`Receipt transaction copied for ${formatDate(copy.date)}.`, 'success');
  }

  async function removeReceipt(id: string) {
    const document = await db.documents.get(id);
    if (!document) return;
    if (!window.confirm(`Receipt “${document.name}” delete? The linked transaction will be kept.`)) return;
    await deleteDocument(id);
    notify("Receipt deleted.");
  }
  function updateItems(items: EditableReceiptItem[]) {
    setReview(current => current ? { ...current, items: items as ParsedReceiptItem[] } : current);
  }

  function addOtherItem(differenceMinor: number) {
    if (!review) return;
    updateItems([...review.items, {
      description: 'Other',
      amountMinor: differenceMinor,
      confidence: 1,
      kind: differenceMinor < 0 ? 'discount' : 'fee',
      originalText: 'Other',
      sortOrder: review.items.length,
    } as ParsedReceiptItem]);
  }
  async function rotateReceipt() {
    if (!blob) return;
    try {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.height;
      canvas.height = bitmap.width;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.translate(canvas.width, 0);
      context.rotate(Math.PI / 2);
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const rotated = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (rotated) setBlob(rotated);
    } catch {
      notify('This image cannot be rotated here. Retake the photo if it is sideways.', 'info');
    }
  }

  const linkedByDocument = new Map((useLiveQuery(() => db.transactions.toArray(), []) ?? []).filter(transaction => Boolean(transaction.documentId)).map(transaction => [transaction.documentId!, transaction]));
  const archiveNeedle = archiveQuery.trim().toLocaleLowerCase('en');
  const filteredArchive = (receipts ?? []).filter(receipt => {
    const linked = linkedByDocument.get(receipt.id);
    if (archiveFilter === 'linked' && !linked) return false;
    if (archiveFilter === 'unlinked' && linked) return false;
    if (!archiveNeedle) return true;
    const text = [
      receipt.name,
      receipt.merchantOriginal,
      receipt.merchantNormalized,
      receipt.createdAt,
      linked?.description,
      linked?.merchant,
      linked?.merchantRaw,
      linked?.notes,
      linked ? formatDate(linked.date) : '',
      linked ? formatMoney(linked.amountMinor, linked.currency) : '',
    ].filter(Boolean).join(' ').toLocaleLowerCase('en');
    return text.includes(archiveNeedle);
  });
  const visibleArchive = filteredArchive.slice(0, archiveLimit);
  const itemTotalMinor = review?.items.reduce((sum, item) => sum + item.amountMinor, 0) ?? 0;
  const detectedTotalMinor = review ? parseAmountToMinor(review.amountText) : null;
  const totalDifference = detectedTotalMinor !== null ? itemTotalMinor - detectedTotalMinor : null;
  const paymentMethods = availablePaymentMethods(settings);
  return <div className="page">
      <PageHeader title="Receipt scanner" subtitle="Snap a receipt, get a transaction. On-device OCR by default, with optional AI assist." actions={stage === 'crop' || stage === 'review' || stage === 'saved' ? <button type="button" className="button button-secondary" onClick={reset}><RotateCcw size={16} /> New receipt</button> : null} />
      

      {stage === 'idle' ? <section className="receipt-drop">
          <div className="receipt-drop-icon"><ReceiptIcon size={34} /></div>
          <h2>Photograph or upload a receipt</h2>
          <p>JPEG, PNG or WebP up to 15 MB. OCR runs on your device. If you enable AI scanning in Settings, the cropped photo is sent to your chosen provider instead.</p>
          <div className="receipt-drop-actions">
            <button type="button" className="button button-primary" onClick={() => cameraInput.current?.click()}>
              <Camera size={17} /> Take photo
            </button>
            <button type="button" className="button button-secondary" onClick={() => uploadInput.current?.click()}>
              <Upload size={17} /> Choose from gallery
            </button>
            <button type="button" className="button button-secondary" onClick={() => openQuickAdd({ type: 'expense' })}>
              <PenLine size={17} /> Add manually
            </button>
          </div>
          <p className="privacy-note">Tip: after choosing a photo you can rotate and crop it before recognition. Straight angles and good lighting improve results.</p>
        </section> : null}
      <input ref={cameraInput} type="file" accept={RECEIPT_ACCEPT} capture="environment" hidden onChange={onInputChange} />
      <input ref={uploadInput} type="file" accept={RECEIPT_ACCEPT} hidden onChange={onInputChange} />

      {error ? <div className="alert alert-danger" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          {stage === 'idle' || stage === 'crop' ? <button type="button" className="text-button" onClick={() => setError('')}>Close</button> : null}
        </div> : null}

      {stage === 'crop' && blob && previewUrl && imageSize.width > 0 ? <SectionCard title="Prepare the receipt" subtitle="Rotate the photo and trim it to the receipt before recognition.">
          <div className="receipt-crop-layout">
            <ReceiptCropEditor
              src={previewUrl}
              width={imageSize.width}
              height={imageSize.height}
              crop={crop}
              onChange={setCrop}
            />
            <div className="receipt-crop-controls">
              <p className="field-hint">Drag the box to move it. Drag a corner to adjust the crop. Keep the merchant, date, line items and total inside the frame.</p>
              <div className="inline-actions">
                <button type="button" className="button button-secondary button-small" onClick={() => void rotatePreparedReceipt('left')}><RotateCcw size={15} /> Rotate left</button>
                <button type="button" className="button button-secondary button-small" onClick={() => void rotatePreparedReceipt('right')}><RotateCw size={15} /> Rotate right</button>
                <button type="button" className="button button-ghost button-small" onClick={() => setCrop(FULL_CROP)}>Reset crop</button>
              </div>
              <p className="field-hint">Selected area: {Math.round(crop.width * 100)}% × {Math.round(crop.height * 100)}% of the photo.</p>
              <div className="receipt-crop-actions">
                <button type="button" className="button button-primary" onClick={() => void readPreparedReceipt()}>{aiConfigured ? <Sparkles size={16} /> : <FileImage size={16} />} Read receipt</button>
                <button type="button" className="button button-secondary" onClick={() => uploadInput.current?.click()}><Upload size={16} /> Replace</button>
              </div>
              <p className="privacy-note">{aiConfigured ? `${aiSettings.provider === 'gemini' ? 'Gemini' : aiSettings.provider === 'anthropic' ? 'Claude' : 'OpenAI'} reads the cropped photo first and on-device OCR takes over if AI fails.` : 'The cropped image is used for text recognition. The full prepared photo is kept with the saved transaction.'}</p>
            </div>
          </div>
        </SectionCard> : null}

      {stage === 'processing' ? <SectionCard title="Reading receipt" subtitle={processingFile || undefined}>
          <div className="ocr-progress">
            <LoaderCircle size={22} className="spin" />
            <div className="ocr-progress-body">
              <strong>{progress.status || "Processing"}</strong>
              <ProgressBar value={progress.progress * 100} label="OCR progress" showValue />
              <small>On the first scan, the language model and engine load from the local cache.</small>
            </div>
          </div>
        </SectionCard> : null}

      {stage === 'review' && review && parsed ? <div className="receipt-review-grid">
          <div className="receipt-review-main">
          <SectionCard title="Review detected data" subtitle="Review before saving — no scan is perfect.">
            <div className="inline-status-row">
              <Badge tone={scanEngine === 'ai' ? 'info' : confidence >= 70 ? 'success' : confidence >= 40 ? 'warning' : 'danger'}>
                {scanEngine === 'ai' ? 'AI scan' : 'On-device OCR'}
              </Badge>
              <Badge tone={confidence >= 70 ? 'success' : confidence >= 40 ? 'warning' : 'danger'}>
                {Math.round(confidence)} % confidence
              </Badge>
              {parsed.warnings.length > 0 ? <Badge tone="warning">{parsed.warnings.length} note(s)</Badge> : null}
            </div>
            {parsed.warnings.length > 0 ? <ul className="warning-list">
                {parsed.warnings.map(warning => <li key={warning}>{warning}</li>)}
              </ul> : null}
            <div className={`receipt-reconcile ${totalDifference !== null && Math.abs(totalDifference) > Math.max(5, Math.round((detectedTotalMinor ?? 0) * 0.01)) ? 'mismatch' : 'balanced'}`}>
              <div><span>Items total</span><strong>{formatMoney(itemTotalMinor, review.currency)}</strong></div>
              <div><span>Detected total</span><strong>{detectedTotalMinor !== null ? formatMoney(detectedTotalMinor, review.currency) : 'Not found'}</strong></div>
              <div><span>Difference</span><strong>{totalDifference !== null ? formatMoney(totalDifference, review.currency) : '—'}</strong></div>
              {parsed.totalSource === 'items' ? <p>The receipt total was not found, so the amount starts with the item sum. Confirm it against the photo.</p> : null}
            </div>

            <div className="form-grid form-grid-2">
              <div className="field">
                <label htmlFor="receipt-merchant">Merchant</label>
                <input id="receipt-merchant" value={review.merchant} onChange={event => setReview({
              ...review,
              merchant: event.target.value
            })} placeholder="e.g. REWE" />
                {review.merchantRaw && review.merchantRaw !== review.merchant ? <small className="field-hint">Original: {review.merchantRaw}</small> : null}
              </div>
              <div className="field">
                <label htmlFor="receipt-description">Description *</label>
                <input id="receipt-description" required value={review.description} onChange={event => setReview({
              ...review,
              description: event.target.value
            })} />
              </div>
              <div className="field">
                <label htmlFor="receipt-date">Purchase date *</label>
                <input id="receipt-date" type="date" required value={review.date} onChange={event => setReview({
              ...review,
              date: event.target.value
            })} />
              </div>
              <div className="field">
                <label htmlFor="receipt-time">Purchase time</label>
                <input id="receipt-time" type="time" value={review.time} onChange={event => setReview({
              ...review,
              time: event.target.value
            })} />
              </div>
              <div className="field">
                <label htmlFor="receipt-amount">Amount *</label>
                <input id="receipt-amount" inputMode="decimal" required value={review.amountText} onChange={event => setReview({
              ...review,
              amountText: event.target.value
            })} placeholder="0,00" />
              </div>
              <div className="field">
                <label htmlFor="receipt-currency">Currency</label>
                <select id="receipt-currency" value={review.currency} onChange={event => {
              const currency = event.target.value;
              const rate = rateFor(currency);
              setReview({
                ...review,
                currency,
                rateText: currency === 'EUR' ? '' : rate > 0 ? String(rate) : review.rateText
              });
            }}>
                
                  <option value="EUR">EUR</option>
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="GBP">GBP</option>
                  <option value="CHF">CHF</option>
                  <option value="PLN">PLN</option>
                  <option value="CZK">CZK</option>
                </select>
              </div>
              {review.currency !== 'EUR' ? <div className="field">
                  <label htmlFor="receipt-rate">Rate (1 EUR = {review.currency})</label>
                  <input id="receipt-rate" inputMode="decimal" value={review.rateText} onChange={event => setReview({
              ...review,
              rateText: event.target.value
            })} />
                </div> : null}
              <div className="field">
                <label htmlFor="receipt-category">Category</label>
                <select id="receipt-category" value={review.categoryId} onChange={event => setReview({
              ...review,
              categoryId: event.target.value
            })}>
                  <option value="">Uncategorized</option>
                  {categories?.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="receipt-account">Account *</label>
                <select id="receipt-account" required value={review.accountId} onChange={event => setReview({
              ...review,
              accountId: event.target.value
            })}>
                  <option value="">Choose account</option>
                  {accounts?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="receipt-payment">Payment method</label>
                <select id="receipt-payment" value={review.paymentMethod} onChange={event => setReview({
              ...review,
              paymentMethod: event.target.value
            })}>
                  <option value="">Not detected</option>
                  {paymentMethods.map(method => <option key={method} value={method}>{method}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="receipt-vat">VAT rate</label>
                <select id="receipt-vat" value={review.vatRate} onChange={event => setReview({
              ...review,
              vatRate: event.target.value
            })}>
                  <option value="">Unknown</option>
                  {VAT_RATES.map(rate => <option key={rate} value={rate}>{rate} %</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="receipt-vat-amount">VAT amount</label>
                <input id="receipt-vat-amount" inputMode="decimal" value={review.vatAmountText} onChange={event => setReview({
              ...review,
              vatAmountText: event.target.value
            })} placeholder="0,00" />
              </div>
              <div className="field field-full">
                <label htmlFor="receipt-notes">Note</label>
                <textarea id="receipt-notes" rows={2} value={review.notes} onChange={event => setReview({
              ...review,
              notes: event.target.value
            })} />
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="button button-ghost" onClick={reset}>Cancel</button>
              <button type="button" className="button button-primary" onClick={() => void saveReceipt()} disabled={saving}>
                {saving ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
                {saving ? "Saving…" : "Save as expense"}
              </button>
            </div>
          </SectionCard>
          </div>

          <div className="receipt-review-side">
            <SectionCard title="Receipt image" subtitle="The cleaned image is what the scanner reads." className="receipt-preview-card">
              {(enhancedUrl || previewUrl) ? <button type="button" className="receipt-preview-frame" onClick={() => setPreviewImageOpen(true)} aria-label="Open full receipt image">
                  <img src={enhancedUrl || previewUrl} alt="Scanned receipt" />
                  <span><Maximize2 size={15} /> View full size</span>
                </button> : <p className="inline-empty">The receipt image is not available.</p>}
              <div className="inline-status-row">
                {enhancedUrl ? <Badge tone="success"><Sparkles size={12} /> Enhanced</Badge> : null}
                <Badge tone="neutral">{languageName(parsed.language)}</Badge>
              </div>
              <div className="receipt-preview-actions">
                <button type="button" className="button button-secondary button-small" onClick={() => void rotateReceipt()}><RotateCw size={14} /> Rotate</button>
                <button type="button" className="button button-secondary button-small" onClick={() => cameraInput.current?.click()}><Camera size={14} /> Retake</button>
                <button type="button" className="button button-secondary button-small" onClick={() => uploadInput.current?.click()}><Upload size={14} /> Replace</button>
              </div>
              <p className="field-hint">Original merchant text and product names are kept unchanged. The saved photo is the clean, full receipt.</p>
            </SectionCard>

            <SectionCard
              title="Check the details"
              subtitle={`Items total ${formatMoney(itemTotalMinor, review.currency)}${detectedTotalMinor !== null ? ` · receipt ${formatMoney(detectedTotalMinor, review.currency)}` : ''}`}
            >
              <ItemsEditor
                items={review.items}
                onChange={updateItems}
                currency={review.currency}
                categories={categories}
                targetTotalMinor={detectedTotalMinor ?? undefined}
                targetLabel="Receipt"
                onUseItemsTotal={() => setReview(current => current ? { ...current, amountText: minorToInput(itemTotalMinor) } : current)}
                onAddOtherLine={addOtherItem}
                emptyText="No products were found. Add them, or keep the receipt total only."
              />
              <details className="ocr-details">
                <summary>Show raw OCR text</summary>
                <pre className="ocr-raw">{parsed.rawText}</pre>
              </details>
            </SectionCard>
          </div>
        </div> : null}

      {stage === 'saved' && savedTransaction ? <section className="receipt-success">
          <CheckCircle2 size={36} />
          <h2>Receipt saved</h2>
          <p>
            {formatMoney(savedTransaction.amountMinor, savedTransaction.currency)} at{' '}
            {savedTransaction.merchant || savedTransaction.description} on {formatDate(savedTransaction.date)}.
          </p>
          <div className="inline-actions">
            <Link to="/transactions" className="button button-primary">Go to transactions</Link>
            <button type="button" className="button button-secondary" onClick={reset}>Scan next receipt</button>
          </div>
        </section> : null}

      <SectionCard title="Receipt archive" subtitle={`${filteredArchive.length} of ${receipts?.length ?? 0} receipts · stored only in this app`} className="receipt-archive">
        
        <div className="receipt-archive-controls">
          <div className="search-field">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={archiveQuery} onChange={event => { setArchiveQuery(event.target.value); setArchiveLimit(12); }} placeholder="Search merchant, receipt, product or amount…" aria-label="Search receipt archive" />
          </div>
          <select value={archiveFilter} onChange={event => { setArchiveFilter(event.target.value as typeof archiveFilter); setArchiveLimit(12); }} aria-label="Receipt link status">
            <option value="all">All receipts</option>
            <option value="linked">Linked to expenses</option>
            <option value="unlinked">Not linked</option>
          </select>
        </div>
        {receipts === undefined ? <div className="skeleton" /> : receipts.length === 0 ? <EmptyState icon={<FileImage size={22} />} title="No receipts yet" text="As soon as you scan a receipt, it appears here in the archive." /> : filteredArchive.length === 0 ? <p className="inline-empty">No receipts match this search.</p> : <div className="document-grid">
            {visibleArchive.map(receipt => {
          const linked = linkedByDocument.get(receipt.id);
          return <article className="document-card" key={receipt.id}>
                  <div className="document-thumb"><ReceiptIcon size={22} /></div>
                  <div className="document-card-body">
                    <strong>{receipt.name}</strong>
                    <small>{formatDateTime(receipt.createdAt)}</small>
                    {linked ? <Badge tone="success">{formatMoney(linked.amountMinor, linked.currency)}</Badge> : <Badge tone="warning">Not linked</Badge>}
                  </div>
                  <div className="document-card-actions">
                    <button type="button" className="icon-button icon-button-small" aria-label="View receipt" onClick={() => setPreviewDocument(receipt.id)}>
                      <Eye size={15} />
                    </button>
                    {linked ? <button type="button" className="icon-button icon-button-small" aria-label="Edit linked transaction" title="Edit linked transaction" onClick={() => setEditingTransaction(linked)}>
                      <Pencil size={15} />
                    </button> : null}
                    {linked ? <button type="button" className="icon-button icon-button-small" aria-label="Duplicate linked transaction" title="Duplicate linked transaction" onClick={() => void duplicateLinked(linked)}>
                      <Copy size={15} />
                    </button> : null}
                    <button type="button" className="icon-button icon-button-small danger" aria-label="Delete receipt" onClick={() => void removeReceipt(receipt.id)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>;
        })}
          </div>}
        {filteredArchive.length > archiveLimit ? <div className="receipt-archive-more">
            <button type="button" className="button button-secondary" onClick={() => setArchiveLimit(current => current + 24)}>Show more receipts</button>
          </div> : null}
      </SectionCard>

      <DocumentViewer documentId={previewDocument} open={Boolean(previewDocument)} onClose={() => setPreviewDocument(undefined)} />

      <Modal open={previewImageOpen} onClose={() => setPreviewImageOpen(false)} title="Receipt preview" size="xl">
        {(enhancedUrl || previewUrl) ? <div className="receipt-full-preview"><img src={enhancedUrl || previewUrl} alt="Full scanned receipt" /></div> : null}
      </Modal>

      <Modal open={Boolean(editingTransaction)} onClose={() => setEditingTransaction(null)} title="Edit linked transaction" size="lg">
        {editingTransaction ? <TransactionForm key={editingTransaction.id} initial={editingTransaction} onCancel={() => setEditingTransaction(null)} onSaved={() => { setEditingTransaction(null); notify('Linked transaction updated.', 'success'); }} /> : null}
      </Modal>
    </div>;
}