import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { History, RotateCcw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { db } from '../db/db';
import type { AuditAction, AuditEntry, TrashEntity, TrashRecord } from '../types';
import { formatDateTime } from '../lib/dates';
import { useSettings } from '../hooks/useSettings';
import { purgeTrash, restoreTrash } from '../lib/actions';
import { Badge, EmptyState, PageHeader, SectionCard, StatCard } from '../components/ui';

const ENTITY_LABELS: Record<TrashEntity, string> = {
  transaction: 'Transaction',
  category: 'Category',
  budget: 'Budget',
  project: 'Project',
  contribution: 'Contribution',
  recurring: 'Recurring item',
  loan: 'Loan',
  document: 'Document',
  merchantRule: 'Merchant rule',
  remittance: 'Remittance',
  sharedExpense: 'Shared expense',
  scenario: 'Scenario',
};

const ACTION_TONES: Record<AuditAction, 'success' | 'info' | 'warning' | 'danger'> = {
  create: 'success',
  update: 'info',
  delete: 'danger',
  restore: 'warning',
};

export default function Activity() {
  const { settings } = useSettings();
  const [tab, setTab] = useState<'history' | 'trash'>('history');
  const [query, setQuery] = useState('');
  const [action, setAction] = useState<'all' | AuditAction>('all');
  const audit = useLiveQuery(() => db.audit.orderBy('createdAt').reverse().limit(500).toArray(), []);
  const trash = useLiveQuery(() => db.trash.orderBy('deletedAt').reverse().toArray(), []);
  const filteredAudit = useMemo(() => (audit ?? []).filter(entry => {
    if (action !== 'all' && entry.action !== action) return false;
    return entry.summary.toLowerCase().includes(query.trim().toLowerCase());
  }), [audit, action, query]);
  const filteredTrash = useMemo(() => (trash ?? []).filter(record => {
    const haystack = `${record.label} ${record.entity}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [trash, query]);
  const oldest = (trash ?? []).reduce<TrashRecord | null>((current, record) => !current || record.deletedAt < current.deletedAt ? record : current, null);
  const oldestDays = oldest ? Math.floor((Date.now() - new Date(oldest.deletedAt).getTime()) / 86_400_000) : 0;

  async function restore(record: TrashRecord) {
    const restored = await restoreTrash(record.id);
    if (!restored) window.alert('This item could not be restored. The original record may already exist.');
  }

  async function purge(record: TrashRecord) {
    if (!window.confirm(`Permanently delete "${record.label}"? This cannot be undone.`)) return;
    await purgeTrash([record.id]);
  }

  async function emptyTrash() {
    if (!window.confirm(`Permanently delete all ${filteredTrash.length} trashed item(s)? This cannot be undone.`)) return;
    await purgeTrash(filteredTrash.map(record => record.id));
  }

  return <div className="page">
    <PageHeader title="Activity & trash" subtitle="Review changes and restore recently deleted records before automatic cleanup." />

    <div className="stat-grid three">
      <StatCard label="Activity entries" value={(audit ?? []).length} icon={<History size={19} />} detail="Most recent 500 changes" />
      <StatCard label="Items in trash" value={(trash ?? []).length} icon={<Trash2 size={19} />} detail={`Restorable for ${settings.trashRetentionDays} days`} />
      <StatCard label="Oldest trash item" value={oldest ? `${oldestDays} days` : '–'} icon={<ShieldCheck size={19} />} detail={oldest ? `${ENTITY_LABELS[oldest.entity]} · ${oldest.label}` : 'Trash is empty'} />
    </div>

    <div className="tabs" role="tablist" aria-label="Activity views">
      <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => { setTab('history'); setQuery(''); }}>History</button>
      <button type="button" role="tab" aria-selected={tab === 'trash'} className={tab === 'trash' ? 'active' : ''} onClick={() => { setTab('trash'); setQuery(''); }}>Trash {(trash ?? []).length > 0 ? <span className="tab-count">{trash?.length}</span> : null}</button>
    </div>

    {tab === 'history' ? <SectionCard title="Recent activity" subtitle="Local audit trail for transactions, settings and restored records" action={<div className="toolbar compact">
      <label className="search-field"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search changes" aria-label="Search activity" /></label>
      <label className="field-inline"><span>Action</span><select value={action} onChange={event => setAction(event.target.value as typeof action)}><option value="all">All</option><option value="create">Created</option><option value="update">Updated</option><option value="delete">Deleted</option><option value="restore">Restored</option></select></label>
    </div>}>
      {filteredAudit.length > 0 ? <div className="activity-list">{filteredAudit.map((entry: AuditEntry) => <div className="activity-row" key={entry.id}>
        <span className={`activity-dot action-${entry.action}`} aria-hidden="true" />
        <div className="activity-copy"><strong>{entry.summary}</strong><small>{formatDateTime(entry.createdAt)} · {entry.entity}</small></div>
        <Badge tone={ACTION_TONES[entry.action]}>{entry.action}</Badge>
      </div>)}</div> : <EmptyState icon={<History size={22} />} title={query || action !== 'all' ? 'No matching activity' : 'No activity yet'} text={query || action !== 'all' ? 'Try a different search or action filter.' : 'Creating or editing records will populate this local history.'} />}
    </SectionCard> : <SectionCard title="Trash" subtitle={`Deleted records are kept for ${settings.trashRetentionDays} days, then removed automatically`} action={(trash ?? []).length > 0 ? <button type="button" className="button button-danger button-small" onClick={emptyTrash}>Empty filtered trash</button> : undefined}>
      {filteredTrash.length > 0 ? <>
        <div className="toolbar compact trash-toolbar"><label className="search-field"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search deleted records" aria-label="Search trash" /></label></div>
        <div className="trash-grid">{filteredTrash.map(record => {
          const daysOld = Math.floor((Date.now() - new Date(record.deletedAt).getTime()) / 86_400_000);
          const daysLeft = Math.max(0, settings.trashRetentionDays - daysOld);
          return <article className="trash-card" key={record.id}>
            <div className="trash-card-head"><Badge tone="neutral">{ENTITY_LABELS[record.entity]}</Badge><small>{daysLeft} day(s) left</small></div>
            <strong>{record.label}</strong>
            <p>Deleted {formatDateTime(record.deletedAt)}</p>
            <div className="inline-actions">
              <button type="button" className="button button-secondary button-small" onClick={() => restore(record)}><RotateCcw size={14} /> Restore</button>
              <button type="button" className="button button-ghost button-small" onClick={() => purge(record)}><Trash2 size={14} /> Delete forever</button>
            </div>
          </article>;
        })}</div>
      </> : <EmptyState icon={<ShieldCheck size={22} />} title={query ? 'No matching trash items' : 'Trash is empty'} text={query ? 'Try a different search term.' : 'Deleted transactions, categories, budgets and other records appear here before cleanup.'} />}
    </SectionCard>}
  </div>;
}
