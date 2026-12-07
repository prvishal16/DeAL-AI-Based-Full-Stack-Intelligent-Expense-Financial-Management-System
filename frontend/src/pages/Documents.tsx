import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Eye, FileArchive, FileImage, FileText, LoaderCircle, Plus, ReceiptText, Search, Trash2, Upload } from 'lucide-react';
import { db } from '../db/db';
import type { DocumentKind, StoredDocument } from '../types';
import { MAX_DOCUMENT_BYTES } from '../lib/constants';
import { formatDate, formatDateTime } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { deleteDocument, saveDocument } from '../lib/actions';
import { downloadBlob } from '../lib/csv';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, SectionCard } from '../components/ui';
import { DocumentViewer } from '../components/DocumentViewer';
const KIND_LABELS: Record<DocumentKind, string> = {
  receipt: "Receipt",
  invoice: "Bill",
  contract: "Contract",
  other: "Other"
};
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
export default function Documents() {
  const {
    notify
  } = useToast();
  const documents = useLiveQuery(() => db.documents.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | DocumentKind>('all');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<DocumentKind>('invoice');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewDocument, setPreviewDocument] = useState<string | undefined>(undefined);
  const transactionByDocument = new Map((transactions ?? []).filter(transaction => transaction.documentId).map(transaction => [transaction.documentId!, transaction]));
  const totalBytes = (documents ?? []).reduce((sum, document) => sum + document.size, 0);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('en');
    return [...(documents ?? [])].filter(document => {
      if (kindFilter !== 'all' && document.kind !== kindFilter) return false;
      if (!query) return true;
      return [document.name, document.notes, document.tags.join(' '), document.ocrText].filter(Boolean).join(' ').toLocaleLowerCase('en').includes(query);
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [documents, search, kindFilter]);
  function resetUpload() {
    setFile(null);
    setName('');
    setKind('invoice');
    setNotes('');
    setTags('');
    setError('');
    if (fileInput.current) fileInput.current.value = '';
  }
  function openUpload() {
    resetUpload();
    setUploadOpen(true);
  }
  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    if (selected.size > MAX_DOCUMENT_BYTES) {
      setError("The file is larger than 15 MB.");
      return;
    }
    setFile(selected);
    if (!name) setName(selected.name.replace(/\.[^.]+$/, ''));
    setError('');
  }
  async function upload() {
    if (!file) return setError("Choose a file.");
    if (!name.trim()) return setError("Enter a name.");
    setSaving(true);
    setError('');
    try {
      const stored = await saveDocument({
        name: name.trim(),
        mime: file.type || 'application/octet-stream',
        size: file.size,
        kind,
        blob: file.slice(0, file.size, file.type || 'application/octet-stream'),
        notes: notes.trim() || undefined,
        tags: tags.split(',').map(tag => tag.trim()).filter(Boolean)
      });
      notify("Document saved.", 'success');
      setUploadOpen(false);
      setPreviewDocument(stored.id);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Upload failed.");
    } finally {
      setSaving(false);
    }
  }
  async function remove(document: StoredDocument) {
    if (!window.confirm(`Document “${document.name}” delete? Linked transactions will be kept.`)) return;
    await deleteDocument(document.id);
    notify("Document deleted.");
  }
  function iconFor(document: StoredDocument) {
    if (document.mime.startsWith('image/')) return <FileImage size={22} />;
    if (document.mime === 'application/pdf') return <FileText size={22} />;
    return <FileArchive size={22} />;
  }
  return <div className="page">
      <PageHeader title="Document archive" subtitle="Store receipts, invoices and contracts locally. Linked documents appear directly on transactions." actions={<>
            <Link to="/receipts" className="button button-secondary"><ReceiptText size={16} /> Scan receipt</Link>
            <button type="button" className="button button-primary" onClick={openUpload}><Plus size={16} /> Document</button>
          </>} />
      

      <div className="summary-strip">
        <div><span>Documents</span><strong>{(documents ?? []).length}</strong></div>
        <div><span>Storage used</span><strong>{formatBytes(totalBytes)}</strong></div>
        <div><span>Linked</span><strong>{transactionByDocument.size}</strong></div>
        <div><span>Receipts</span><strong>{(documents ?? []).filter(document => document.kind === 'receipt').length}</strong></div>
      </div>

      <section className="filter-bar">
        <div className="search-field">
          <Search size={17} aria-hidden="true" />
          <input type="search" placeholder="Search name, note, tag or OCR text…" aria-label="Search documents" value={search} onChange={event => setSearch(event.target.value)} />
          
        </div>
        <div className="field field-inline">
          <label htmlFor="document-kind-filter">Type</label>
          <select id="document-kind-filter" value={kindFilter} onChange={event => setKindFilter(event.target.value as 'all' | DocumentKind)}>
            <option value="all">All</option>
            {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </section>

      {!documents || !transactions ? <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div> : filtered.length === 0 ? (documents ?? []).length === 0 ? <SectionCard>
            <EmptyState icon={<FileArchive size={26} />} title="No documents yet" text="Upload invoices, contracts or warranties. Everything stays in your browser." action={<button type="button" className="button button-primary" onClick={openUpload}><Upload size={16} /> First document</button>} />
        
          </SectionCard> : <SectionCard>
            <EmptyState title="No results" text="Adjust the search or document type." action={<button type="button" className="button button-secondary" onClick={() => {
        setSearch('');
        setKindFilter('all');
      }}>Reset filters</button>} />
          </SectionCard> : <div className="document-grid archive-grid">
          {filtered.map(document => {
        const transaction = transactionByDocument.get(document.id);
        return <article className="document-card archive-card" key={document.id}>
                <div className="document-thumb">{iconFor(document)}</div>
                <div className="document-card-body">
                  <div className="document-title-row">
                    <strong>{document.name}</strong>
                    <Badge tone="neutral">{KIND_LABELS[document.kind]}</Badge>
                  </div>
                  <small>{formatDateTime(document.createdAt)} · {formatBytes(document.size)}</small>
                  {document.notes ? <p>{document.notes}</p> : null}
                  {document.tags.length > 0 ? <div className="tag-list">{document.tags.map(tag => <span key={tag} className="tag">{tag}</span>)}</div> : null}
                  {transaction ? <div className="document-link">
                      <ReceiptText size={13} />
                      <span>{transaction.description}</span>
                      <strong>{formatMoney(transaction.amountMinor, transaction.currency)}</strong>
                      <small>{formatDate(transaction.date)}</small>
                    </div> : <span className="muted document-unlinked">Not linked to a transaction</span>}
                </div>
                <div className="document-card-actions archive-actions">
                  <button type="button" className="icon-button icon-button-small" aria-label={`${document.name} ansehen`} onClick={() => setPreviewDocument(document.id)}><Eye size={15} /></button>
                  <button type="button" className="icon-button icon-button-small" aria-label={`Download ${document.name}`} onClick={() => downloadBlob(document.blob, document.name)}><Download size={15} /></button>
                  <button type="button" className="icon-button icon-button-small danger" aria-label={`${document.name} delete`} onClick={() => void remove(document)}><Trash2 size={15} /></button>
                </div>
              </article>;
      })}
        </div>}

      <p className="page-note">Documents are stored as blobs in IndexedDB and count toward browser storage. A regular backup includes all documents too.</p>

      <Modal open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload document" size="md">
        <div className="form-grid form-grid-2">
          <Field label="File" htmlFor="document-file" required className="field-full">
            <input ref={fileInput} id="document-file" type="file" accept="image/*,application/pdf,.doc,.docx,.txt,.csv" onChange={onFileChange} />
            <p className="field-hint">Up to 15 MB. Images and PDFs can be viewed directly in the app.</p>
          </Field>
          <Field label="Display name" htmlFor="document-name" required>
            <input id="document-name" value={name} onChange={event => setName(event.target.value)} placeholder="e.g. electricity bill 2026" />
          </Field>
          <Field label="Type" htmlFor="document-kind">
            <select id="document-kind" value={kind} onChange={event => setKind(event.target.value as DocumentKind)}>
              {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field label="Note" htmlFor="document-notes" className="field-full">
            <textarea id="document-notes" rows={2} value={notes} onChange={event => setNotes(event.target.value)} />
          </Field>
          <Field label="Tags" htmlFor="document-tags" hint="Comma-separated, e.g. tax, housing" className="field-full">
            <input id="document-tags" value={tags} onChange={event => setTags(event.target.value)} />
          </Field>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setUploadOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void upload()} disabled={saving}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />}
            {saving ? "Saving…" : "Upload"}
          </button>
        </div>
      </Modal>

      <DocumentViewer documentId={previewDocument} open={Boolean(previewDocument)} onClose={() => setPreviewDocument(undefined)} />
    </div>;
}