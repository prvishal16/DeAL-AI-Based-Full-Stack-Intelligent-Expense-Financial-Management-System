import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Share2, Wallet } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { todayISO } from '../lib/dates';
import { parseAmountToMinor } from '../lib/money';
import { TransactionForm } from '../components/TransactionForm';
import { EmptyState, PageHeader, SectionCard } from '../components/ui';

export default function ShareTarget() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const title = params.get('title') ?? '';
  const text = params.get('text') ?? '';
  const url = params.get('url') ?? '';
  const shared = useMemo(() => {
    const content = [title, text, url].filter(Boolean).join('\n');
    const amountMatch = content.match(/(?:€|eur|inr|usd|gbp|\$|₹)?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{2})?)/i);
    const amountMinor = amountMatch ? parseAmountToMinor(amountMatch[1]) : null;
    const description = (title || text.split('\n').find(line => line.trim() && !line.startsWith('http')) || 'Shared expense').trim().slice(0, 120);
    return { content, description, amountText: amountMinor ? (amountMinor / 100).toFixed(2) : '' };
  }, [title, text, url]);

  return <div className="page">
      <PageHeader title="Shared item" subtitle="Review what was shared into DeAl, then save it as a transaction." />
    {!shared.content ? <SectionCard>
      <EmptyState icon={<Share2 size={24} />} title="Nothing was shared" text="Use your device's share menu and choose DeAl to send a receipt note or payment confirmation here." action={<button type="button" className="button button-primary" onClick={() => navigate('/transactions')}>Open transactions</button>} />
    </SectionCard> : !accounts || accounts.length === 0 ? <SectionCard>
      <EmptyState icon={<Wallet size={24} />} title="Create an account first" text="Transactions need an account. Your shared text will stay available while you add one." action={<button type="button" className="button button-primary" onClick={() => navigate('/settings')}>Open settings</button>} />
    </SectionCard> : <SectionCard title="Shared content" subtitle="Review the text, edit the transaction and save it locally">
      <div className="shared-content">
        <Share2 size={17} />
        <p>{shared.content}</p>
      </div>
      <TransactionForm
        presetType="expense"
        presetDate={todayISO()}
        presetDescription={shared.description}
        presetAmountText={shared.amountText}
        onCancel={() => navigate('/transactions')}
        onSaved={() => navigate('/transactions')}
      />
    </SectionCard>}
  </div>;
}
