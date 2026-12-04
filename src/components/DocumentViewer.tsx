import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, FileText } from 'lucide-react';
import { db } from '../db/db';
import { downloadBlob } from '../lib/csv';
import { formatDateTime } from '../lib/dates';
import { Modal } from './ui';
export function DocumentViewer({
  documentId,
  open,
  onClose
}: {
  documentId?: string;
  open: boolean;
  onClose: () => void;
}) {
  const document = useLiveQuery(async () => (documentId ? db.documents.get(documentId) : undefined), [documentId]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!document) {
      setUrl(null);
      return;
    }
    const nextUrl = URL.createObjectURL(document.blob);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [document]);
  return <Modal open={open} onClose={onClose} title={document?.name ?? "Document"} size="lg">
      {!document ? <p className="inline-empty">The document is loading or was removed.</p> : <div className="document-viewer">
          {document.mime.startsWith('image/') && url ? <img src={url} alt={document.name} className="document-image-preview" /> : document.mime === 'application/pdf' && url ? <iframe src={url} title={document.name} className="document-pdf-preview" /> : <div className="document-file-placeholder">
              <FileText size={42} aria-hidden="true" />
              <p>There is no preview for this file type.</p>
            </div>}
          <div className="document-meta">
            <span>{formatDateTime(document.createdAt)}</span>
            <span>{(document.size / 1024).toFixed(0)} KB</span>
            <button type="button" className="button button-secondary button-small" onClick={() => downloadBlob(document.blob, document.name)}>
            
              <Download size={15} /> Download
            </button>
          </div>
          {document.ocrText ? <details>
              <summary>Recognized OCR text</summary>
              <pre className="ocr-raw">{document.ocrText}</pre>
            </details> : null}
        </div>}
    </Modal>;
}