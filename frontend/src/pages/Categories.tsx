import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, ArrowRightLeft, Check, Pencil, Plus, Tags, Trash2 } from 'lucide-react';
import { db } from '../db/db';
import type { Category, CategoryType } from '../types';
import { CATEGORY_ICON_OPTIONS } from '../lib/constants';
import { formatMoney } from '../lib/money';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { useToast } from '../hooks/useToast';
import { DynamicIcon } from '../components/Icon';
import { Badge, EmptyState, Field, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';

interface CategoryForm {
  id?: string;
  name: string;
  type: CategoryType;
  group: string;
  icon: string;
  color: string;
  keywords: string;
}

const COLORS = ['#2f9e44', '#e8590c', '#f08c00', '#1c7ed6', '#0ca678', '#e03131', '#9c36b5', '#d6336c', '#7048e8', '#1098ad', '#495057', '#868e96'];

function emptyForm(type: CategoryType): CategoryForm {
  return {
    name: '',
    type,
    group: type === 'expense' ? 'Everyday' : 'Income',
    icon: type === 'expense' ? 'MoreHorizontal' : 'Wallet',
    color: type === 'expense' ? '#1971c2' : '#2b8a3e',
    keywords: '',
  };
}

function formFrom(category: Category): CategoryForm {
  return {
    id: category.id,
    name: category.name,
    type: category.type,
    group: category.group,
    icon: category.icon,
    color: category.color,
    keywords: category.keywords.join(', '),
  };
}

export default function Categories() {
  const { notify } = useToast();
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const [type, setType] = useState<CategoryType>('expense');
  const [showArchived, setShowArchived] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<CategoryForm>(emptyForm('expense'));
  const [mergeSource, setMergeSource] = useState<Category | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [error, setError] = useState('');

  const stats = useMemo(() => {
    const map = new Map<string, { count: number; amountMinor: number }>();
    for (const transaction of transactions ?? []) {
      if (transaction.type !== 'expense' && transaction.type !== 'refund') continue;
      if (!transaction.categoryId) continue;
      const current = map.get(transaction.categoryId) ?? { count: 0, amountMinor: 0 };
      current.count += 1;
      current.amountMinor += transaction.type === 'refund' ? -transaction.baseAmountMinor : transaction.baseAmountMinor;
      map.set(transaction.categoryId, current);
    }
    return map;
  }, [transactions]);

  const visible = useMemo(() => (categories ?? [])
    .filter(category => category.type === type && (showArchived || !category.archived))
    .sort((a, b) => a.group.localeCompare(b.group, 'en') || a.name.localeCompare(b.name, 'en')), [categories, type, showArchived]);
  const totalExpenses = useMemo(() => (transactions ?? [])
    .filter(transaction => transaction.type === 'expense')
    .reduce((sum, transaction) => sum + transaction.baseAmountMinor, 0), [transactions]);
  const activeCount = (categories ?? []).filter(category => !category.archived).length;
  const mergeCandidates = (categories ?? []).filter(category => category.id !== mergeSource?.id && !category.archived && category.type === mergeSource?.type);

  function openCreate() {
    setForm(emptyForm(type));
    setError('');
    setFormOpen(true);
  }

  function openEdit(category: Category) {
    setForm(formFrom(category));
    setError('');
    setFormOpen(true);
  }

  async function save() {
    if (!form.name.trim()) {
      setError('Enter a category name.');
      return;
    }
    const existing = form.id ? await db.categories.get(form.id) : undefined;
    const category: Category = {
      id: existing?.id ?? uid(),
      name: form.name.trim(),
      type: form.type,
      group: form.group.trim() || (form.type === 'expense' ? 'Everyday' : 'Income'),
      icon: form.icon,
      color: form.color,
      keywords: form.keywords.split(',').map(keyword => keyword.trim()).filter(Boolean),
      archived: existing?.archived ?? false,
      isSeed: existing?.isSeed ?? false,
    };
    await db.categories.put(category);
    notify(existing ? 'Category updated.' : 'Category created.', 'success');
    setFormOpen(false);
  }

  async function toggleArchive(category: Category) {
    await db.categories.update(category.id, { archived: !category.archived });
    notify(category.archived ? 'Category restored.' : 'Category archived.', 'success');
  }

  async function removeCategory(category: Category) {
    const used = stats.get(category.id)?.count ?? 0;
    if (used > 0) {
      setMergeSource(category);
      setMergeTargetId('');
      return;
    }
    await moveToTrash('category', category.id, category.name, category);
    await db.categories.delete(category.id);
    await recordAudit('trash', category.id, 'delete', `Category moved to trash: ${category.name}`);
    notify('Category moved to trash.', 'success');
  }

  async function merge() {
    if (!mergeSource || !mergeTargetId) return;
    const target = await db.categories.get(mergeTargetId);
    if (!target) return;
    await db.transaction('rw', [db.transactions, db.recurring, db.budgets, db.merchantRules, db.categories], async () => {
      await db.transactions.where('categoryId').equals(mergeSource.id).modify(transaction => {
        transaction.categoryId = target.id;
        if (transaction.splits) {
          transaction.splits = transaction.splits.map(split => split.categoryId === mergeSource.id ? { ...split, categoryId: target.id } : split);
        }
      });
      await db.transactions.toCollection().modify(transaction => {
        if (transaction.splits?.some(split => split.categoryId === mergeSource.id)) {
          transaction.splits = transaction.splits.map(split => split.categoryId === mergeSource.id ? { ...split, categoryId: target.id } : split);
        }
      });
      await db.recurring.where('categoryId').equals(mergeSource.id).modify({ categoryId: target.id });
      await db.budgets.where('categoryId').equals(mergeSource.id).modify({ categoryId: target.id });
      await db.merchantRules.where('categoryId').equals(mergeSource.id).modify({ categoryId: target.id });
      await db.categories.delete(mergeSource.id);
    });
    await moveToTrash('category', mergeSource.id, mergeSource.name, mergeSource);
    await recordAudit('trash', mergeSource.id, 'update', `Merged category ${mergeSource.name} into ${target.name}`);
    notify(`“${mergeSource.name}” merged into “${target.name}”.`, 'success');
    setMergeSource(null);
  }

  return <div className="page">
    <PageHeader
      title="Categories"
      subtitle="Organise spending and income groups, merge duplicates and keep suggestions accurate."
      actions={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> New category</button>}
    />

    <div className="stat-grid four">
      <StatCard label="Active categories" value={activeCount} icon={<Tags size={19} />} />
      <StatCard label="Expense categories" value={(categories ?? []).filter(category => category.type === 'expense' && !category.archived).length} />
      <StatCard label="Income categories" value={(categories ?? []).filter(category => category.type === 'income' && !category.archived).length} />
      <StatCard label="Lifetime expenses" value={formatMoney(totalExpenses)} tone="negative" />
    </div>

    <SectionCard className="category-admin-card" title="Category library" subtitle="Usage includes all recorded transactions." action={<div className="inline-actions">
      <div className="segmented-control" role="group" aria-label="Category type">
        <button type="button" className={type === 'expense' ? 'active' : ''} onClick={() => setType('expense')}>Expense</button>
        <button type="button" className={type === 'income' ? 'active' : ''} onClick={() => setType('income')}>Income</button>
      </div>
      <label className="checkbox-field"><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /><span>Show archived</span></label>
    </div>}>
      {visible.length === 0 ? <EmptyState icon={<Tags size={22} />} title="No categories here" text="Create a category to start grouping transactions." /> : (
        <div className="category-admin-grid">
          {visible.map(category => {
            const usage = stats.get(category.id) ?? { count: 0, amountMinor: 0 };
            return <article className={`category-admin-item ${category.archived ? 'is-archived' : ''}`} key={category.id}>
              <div className="category-admin-icon" style={{ background: category.color }}><DynamicIcon name={category.icon} size={18} /></div>
              <div className="category-admin-main">
                <div className="category-admin-title">
                  <strong>{category.name}</strong>
                  {category.isSeed ? <Badge tone="info">Default</Badge> : null}
                  {category.archived ? <Badge tone="warning">Archived</Badge> : null}
                </div>
                <small>{category.group} · {usage.count} transaction(s) · {formatMoney(usage.amountMinor)}</small>
                {category.keywords.length > 0 ? <div className="tag-row">{category.keywords.slice(0, 5).map(keyword => <span key={keyword} className="tag">{keyword}</span>)}{category.keywords.length > 5 ? <span className="tag">+{category.keywords.length - 5}</span> : null}</div> : null}
              </div>
              <div className="row-actions">
                <button type="button" className="icon-button" aria-label={`Edit ${category.name}`} onClick={() => openEdit(category)}><Pencil size={15} /></button>
                <button type="button" className="icon-button" aria-label={category.archived ? `Restore ${category.name}` : `Archive ${category.name}`} onClick={() => void toggleArchive(category)}>{category.archived ? <Check size={15} /> : <Archive size={15} />}</button>
                <button type="button" className="icon-button danger" aria-label={`Delete ${category.name}`} onClick={() => void removeCategory(category)}><Trash2 size={15} /></button>
              </div>
            </article>;
          })}
        </div>
      )}
    </SectionCard>

    <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? 'Edit category' : 'New category'} size="md" footer={<div className="form-actions">
      <button type="button" className="button button-secondary" onClick={() => setFormOpen(false)}>Cancel</button>
      <button type="button" className="button button-primary" onClick={() => void save()}><Check size={16} /> Save category</button>
    </div>}>
      <div className="form-grid form-grid-2">
        {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        <Field label="Name" htmlFor="category-name" required>
          <input id="category-name" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} autoFocus />
        </Field>
        <Field label="Type" htmlFor="category-type">
          <select id="category-type" value={form.type} onChange={event => setForm({ ...form, type: event.target.value as CategoryType })}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
        </Field>
        <Field label="Group" htmlFor="category-group" hint="Groups appear as section labels.">
          <input id="category-group" value={form.group} onChange={event => setForm({ ...form, group: event.target.value })} />
        </Field>
        <Field label="Icon" htmlFor="category-icon">
          <select id="category-icon" value={form.icon} onChange={event => setForm({ ...form, icon: event.target.value })}>
            {CATEGORY_ICON_OPTIONS.map(icon => <option key={icon} value={icon}>{icon}</option>)}
          </select>
        </Field>
        <Field label="Recognition keywords" htmlFor="category-keywords" className="field-full" hint="Comma-separated merchant or description words.">
          <input id="category-keywords" value={form.keywords} onChange={event => setForm({ ...form, keywords: event.target.value })} placeholder="REWE, EDEKA, groceries" />
        </Field>
        <div className="field field-full">
          <span className="field-label">Colour</span>
          <div className="color-picker">
            {COLORS.map(color => <button key={color} type="button" aria-label={`Use colour ${color}`} className={form.color === color ? 'active' : ''} style={{ background: color }} onClick={() => setForm({ ...form, color })} />)}
          </div>
        </div>
      </div>
    </Modal>

    <Modal open={Boolean(mergeSource)} onClose={() => setMergeSource(null)} title="Category is in use" size="sm" footer={<div className="form-actions">
      <button type="button" className="button button-secondary" onClick={() => setMergeSource(null)}>Cancel</button>
      <button type="button" className="button button-primary" disabled={!mergeTargetId} onClick={() => void merge()}><ArrowRightLeft size={16} /> Merge category</button>
    </div>}>
      <p className="modal-lead">“{mergeSource?.name}” is used by {stats.get(mergeSource?.id ?? '')?.count ?? 0} transaction(s). Choose a category to move everything into.</p>
      <Field label="Merge into" htmlFor="merge-target">
        <select id="merge-target" value={mergeTargetId} onChange={event => setMergeTargetId(event.target.value)}>
          <option value="">Choose a category</option>
          {mergeCandidates.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </Field>
      <p className="field-hint">Transactions, splits, budgets, recurring items and merchant rules are moved. This can only be undone by restoring the category.</p>
    </Modal>
  </div>;
}
