import { Link } from 'react-router-dom';
import { ArrowRight, ReceiptText } from 'lucide-react';
import { PageHeader } from '../components/ui';
import { ReceiptScanner } from '../components/ReceiptScanner';

export default function Scanner() {
  return (
    <div className="page">
      <PageHeader
        title="AI receipt scanner"
        subtitle="TensorFlow.js text detection, canvas preprocessing and Tesseract.js recognition — all in this browser tab."
        actions={
          <Link to="/receipts" className="button button-secondary">
            <ReceiptText size={16} /> Classic scanner <ArrowRight size={15} />
          </Link>
        }
      />
      <ReceiptScanner />
    </div>
  );
}
