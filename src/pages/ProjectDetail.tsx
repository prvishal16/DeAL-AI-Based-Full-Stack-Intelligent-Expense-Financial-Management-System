import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CalendarDays, CheckCircle2, CircleDollarSign, FolderKanban, Pencil, PiggyBank, Plus, Target, Trash2, TrendingUp, Wallet } from 'lucide-react';
import { db } from '../db/db';
import type { Project, ProjectContribution } from '../types';
import { CURRENCIES, PROJECT_STATUSES } from '../lib/constants';
import { currentMonth, diffDays, formatDate, formatDateLong, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney, formatPercent, parseAmountToMinor, toBaseMinor } from '../lib/money';
import { projectStats } from '../lib/finance';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, ProgressBar, SectionCard, StatCard } from '../components/ui';
export default function ProjectDetail() {
  const {
    id
  } = useParams<{
    id: string;
  }>();
  const navigate = useNavigate();
  const {
    rateFor
  } = useSettings();
  const {
    notify
  } = useToast();
  const project = useLiveQuery(async () => (id ? (await db.projects.get(id)) ?? null : null), [id]);
  const transactions = useLiveQuery(async () => (id ? db.transactions.where('projectId').equals(id).toArray() : []), [id]);
  const contributions = useLiveQuery(async () => (id ? db.contributions.where('projectId').equals(id).toArray() : []), [id]);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const [editOpen, setEditOpen] = useState(false);
  const [contributionOpen, setContributionOpen] = useState(false);
  const [editForm, setEditForm] = useState<{
    name: string;
    targetText: string;
    endDate: string;
    description: string;
    status: Project['status'];
  }>({
    name: '',
    targetText: '',
    endDate: '',
    description: '',
    status: 'active'
  });
  const [contributionForm, setContributionForm] = useState({
    amountText: '',
    date: todayISO(),
    currency: 'EUR',
    rateText: '',
    note: ''
  });
  const [error, setError] = useState('');
  const [contributionError, setContributionError] = useState('');
  const stats = useMemo(() => {
    if (!project || !transactions || !contributions) return null;
    const rate = project.currency === 'EUR' ? 1 : rateFor(project.currency);
    const targetBase = rate > 0 ? toBaseMinor(project.targetMinor, project.currency, rate) : project.targetMinor;
    return projectStats(project, transactions, contributions, targetBase);
  }, [project, transactions, contributions, rateFor]);
  const categoryBreakdown = useMemo(() => {
    if (!stats || !categories) return [];
    return stats.categoryBreakdown.map(entry => ({
      ...entry,
      category: categories.find(category => category.id === entry.categoryId)
    })).filter(entry => entry.amountMinor > 0);
  }, [stats, categories]);
  const sortedContributions = useMemo(() => [...(contributions ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [contributions]);
  if (project === undefined) {
    return <div className="page">
        <PageHeader title="Project" subtitle="Loading…" />
        <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>
      </div>;
  }
  if (project === null) {
    return <div className="page">
        <PageHeader title="Project not found" subtitle="This project may have been deleted or the link is incomplete." />
        <SectionCard>
          <EmptyState
            icon={<FolderKanban size={22} />}
            title="Project not found"
            text="Open the project list to choose an existing project."
            action={<Link to="/projects" className="button button-primary">All projects</Link>}
          />
        </SectionCard>
      </div>;
  }
  if (!stats || !transactions || !contributions) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton" /></div>;
  }
  const rate = project.currency === 'EUR' ? 1 : rateFor(project.currency);
  const daysLeft = project.endDate ? diffDays(project.endDate, todayISO()) : null;
  const progressTone = stats.progressPercent >= 100 || project.status !== 'active' ? 'success' : daysLeft !== null && daysLeft < 0 ? 'warning' : 'accent';
  function openEdit() {
    if (!project) return;
    setError('');
    setEditForm({
      name: project.name,
      targetText: (project.targetMinor / 100).toFixed(2).replace('.', ','),
      endDate: project.endDate ?? '',
      description: project.description ?? '',
      status: project.status
    });
    setEditOpen(true);
  }
  async function saveEdit() {
    if (!project) return;
    const targetMinor = Math.abs(parseAmountToMinor(editForm.targetText) ?? 0);
    if (!editForm.name.trim()) return setError("Enter a name.");
    if (targetMinor <= 0) return setError("Enter a goal greater than 0.");
    await db.projects.update(project.id, {
      name: editForm.name.trim(),
      targetMinor,
      description: editForm.description.trim() || undefined,
      endDate: editForm.endDate || undefined,
      status: editForm.status,
      updatedAt: nowTimestamp()
    });
    setEditOpen(false);
    notify("Project updated.", 'success');
  }
  async function changeStatus(status: Project['status']) {
    if (!project) return;
    await db.projects.update(project.id, {
      status,
      updatedAt: nowTimestamp()
    });
    notify(`Status changed to “${PROJECT_STATUSES.find(entry => entry.value === status)?.label}”.`);
  }
  function openContribution() {
    setContributionError('');
    setContributionForm({
      amountText: '',
      date: todayISO(),
      currency: project?.currency ?? 'EUR',
      rateText: project && project.currency !== 'EUR' && rateFor(project.currency) > 0 ? String(rateFor(project.currency)) : '',
      note: ''
    });
    setContributionOpen(true);
  }
  async function saveContribution() {
    if (!project) return;
    const amountMinor = Math.abs(parseAmountToMinor(contributionForm.amountText) ?? 0);
    if (amountMinor <= 0) {
      setContributionError("Enter an amount greater than 0.");
      return;
    }
    const exchangeRate = contributionForm.currency === 'EUR' ? 1 : Number(contributionForm.rateText.replace(',', '.'));
    if (contributionForm.currency !== 'EUR' && !(exchangeRate > 0)) {
      setContributionError("Enter a valid exchange rate.");
      return;
    }
    const contribution: ProjectContribution = {
      id: uid(),
      projectId: project.id,
      date: contributionForm.date,
      amountMinor,
      currency: contributionForm.currency,
      exchangeRate,
      baseAmountMinor: toBaseMinor(amountMinor, contributionForm.currency, exchangeRate),
      note: contributionForm.note.trim() || undefined,
      createdAt: nowTimestamp()
    };
    await db.transaction('rw', db.contributions, db.projects, async () => {
      await db.contributions.put(contribution);
      await db.projects.update(project.id, {
        updatedAt: nowTimestamp()
      });
    });
    setContributionOpen(false);
    notify("Contribution saved.", 'success');
  }
  async function deleteContribution(entry: ProjectContribution) {
    if (!window.confirm(`Delete contribution of ${formatMoney(entry.amountMinor, entry.currency)}? It can be restored from Trash.`)) return;
    await moveToTrash('contribution', entry.id, `${formatMoney(entry.amountMinor, entry.currency)} contribution`, entry);
    await db.contributions.delete(entry.id);
    await recordAudit('trash', entry.id, 'delete', 'Project contribution moved to trash');
    notify("Contribution moved to trash.", 'success');
  }
  async function deleteProject() {
    if (!project) return;
    if (!window.confirm(`Delete project “${project.name}” and all contributions? Linked transactions will be kept.`)) return;
    await db.transaction('rw', db.projects, db.contributions, db.transactions, db.trash, async () => {
      const linked = await db.transactions.where('projectId').equals(project.id).toArray();
      const entries = await db.contributions.where('projectId').equals(project.id).toArray();
      await moveToTrash('project', project.id, project.name, { project, contributions: entries, transactionIds: linked.map(transaction => transaction.id) });
      for (const transaction of linked) {
        await db.transactions.update(transaction.id, {
          projectId: undefined
        });
      }
      await db.contributions.where('projectId').equals(project.id).delete();
      await db.projects.delete(project.id);
    });
    await recordAudit('trash', project.id, 'delete', `Project moved to trash: ${project.name}`);
    notify('Project moved to trash.', 'success');
    navigate('/projects');
  }
  return <div className="page project-detail">
      <div className="detail-back">
        <Link to="/projects" className="text-button"><ArrowLeft size={15} /> All projects</Link>
      </div>
      <PageHeader title={project.name} subtitle={project.description || (project.kind === 'savings' ? "Savings goal" : "Spending project")} actions={<>
            <button type="button" className="button button-secondary" onClick={openEdit}><Pencil size={16} /> Edit</button>
            <button type="button" className="button button-danger" onClick={() => void deleteProject()}><Trash2 size={16} /> Delete</button>
          </>} />
      

      <div className="detail-meta">
        <Badge tone={project.kind === 'savings' ? 'success' : 'info'}>
          {project.kind === 'savings' ? <PiggyBank size={12} /> : <FolderKanban size={12} />}
          {project.kind === 'savings' ? "Savings goal" : "Spending project"}
        </Badge>
        <Badge tone={project.status === 'active' ? 'accent' : project.status === 'completed' ? 'success' : 'neutral'}>
          {PROJECT_STATUSES.find(status => status.value === project.status)?.label}
        </Badge>
        {project.startDate ? <span><CalendarDays size={14} /> Started {formatDate(project.startDate)}</span> : null}
        {project.endDate ? <span><CalendarDays size={14} /> Target {formatDate(project.endDate)}{daysLeft !== null ? ` (${daysLeft >= 0 ? `${daysLeft} days left` : `${Math.abs(daysLeft)} days overdue`})` : ''}</span> : null}
        {project.currency !== 'EUR' ? <Badge tone="warning">{project.currency} target</Badge> : null}
      </div>

      <div className="kpi-grid">
        <StatCard label="Goal" value={formatMoney(stats.targetMinor)} icon={<Target size={19} />} detail={project.currency !== 'EUR' ? `Original ${formatMoney(project.targetMinor, project.currency)}` : "in euro"} />
        <StatCard label={project.kind === 'savings' ? "Saved" : "Spent"} value={formatMoney(project.kind === 'savings' ? stats.contributedMinor : stats.spentMinor)} icon={<Wallet size={19} />} tone="positive" detail={`${formatPercent(stats.progressPercent, 0)} of the goal`} />
        <StatCard label="Still needed" value={formatMoney(stats.needsMoreMinor)} icon={<CircleDollarSign size={19} />} detail={stats.progressPercent >= 100 ? "Goal reached" : "to goal"} />
        <StatCard label={project.kind === 'savings' ? "Project expenses" : "Contributions"} value={formatMoney(project.kind === 'savings' ? stats.spentMinor : stats.contributedMinor)} icon={<TrendingUp size={19} />} detail={project.kind === 'savings' ? "also linked" : "manually recorded"} />
      </div>

      {project.status === 'completed' || stats.progressPercent >= 100 ? <div className="alert alert-success" role="status">
          <CheckCircle2 size={18} />
          <span>{stats.progressPercent >= 100 ? "The goal is reached." : "This project is completed."} You can archive it or keep assigning transactions.</span>
        </div> : null}

      <div className="project-detail-grid">
        <SectionCard title="Progress" subtitle={project.kind === 'savings' ? "Based on: recorded contributions" : "Based on: linked expenses"}>
          <div className="project-hero-progress">
            <div className="project-hero-number">{formatPercent(stats.progressPercent, 0)}</div>
            <ProgressBar value={stats.progressPercent} tone={progressTone} />
            <div className="project-hero-values">
              <span>{formatMoney(stats.progressMinor)} saved</span>
              <span>{formatMoney(stats.remainingMinor)} remaining</span>
            </div>
          </div>
          <div className="project-status-actions">
            <span>Status:</span>
            {PROJECT_STATUSES.map(status => <button key={status.value} type="button" className={`button button-small ${project.status === status.value ? 'button-primary' : 'button-secondary'}`} onClick={() => void changeStatus(status.value)}>
              
                {status.label}
              </button>)}
          </div>
          {project.kind === 'project' ? <div className="project-actions-row">
              <Link to="/transactions" className="button button-secondary"><Plus size={16} /> Link expense</Link>
              <p className="field-hint">Select this project while adding an expense.</p>
            </div> : <button type="button" className="button button-primary" onClick={openContribution}><Plus size={16} /> Add contribution</button>}
        </SectionCard>

        <SectionCard title="Categories" subtitle="Project expense breakdown">
          {categoryBreakdown.length === 0 ? <EmptyState icon={<Target size={22} />} title="No expenses yet" text="Link transactions to this project to see the breakdown." /> : <div className="simple-bars">
              {categoryBreakdown.map(entry => <div className="simple-bar-row" key={entry.categoryId ?? 'none'}>
                  <div className="simple-bar-head">
                    <span>{entry.category?.name ?? "Uncategorized"}</span>
                    <strong>{formatMoney(entry.amountMinor)}</strong>
                  </div>
                  <div className="simple-bar-track">
                    <span style={{
                width: `${Math.max(2, entry.amountMinor / Math.max(1, categoryBreakdown[0].amountMinor) * 100)}%`,
                background: entry.category?.color ?? 'var(--muted)'
              }} />
                  </div>
                </div>)}
            </div>}
          {project.currency !== 'EUR' ? <p className="field-hint">
              {rate > 0 ? `Conversion at 1 € = ${rate} ${project.currency}.` : `No exchange rate is available for ${project.currency}; the goal is compared unchanged in euro.`}
            </p> : null}
        </SectionCard>
      </div>

      {project.kind === 'savings' ? <SectionCard title="Contributions" subtitle={`${sortedContributions.length} contribution(s) · ${formatMoney(stats.contributedMinor)}`} action={<button type="button" className="button button-secondary button-small" onClick={openContribution}><Plus size={15} /> Contribution</button>}>
        
          {sortedContributions.length === 0 ? <EmptyState icon={<PiggyBank size={22} />} title="No contributions yet" text="Add regular or one-off contributions to this goal." action={<button type="button" className="button button-primary button-small" onClick={openContribution}>Add first contribution</button>} /> : <div className="contribution-list">
              {sortedContributions.map(entry => <div className="contribution-row" key={entry.id}>
                  <div>
                    <strong>{formatMoney(entry.amountMinor, entry.currency)}</strong>
                    <small>{formatDateLong(entry.date)} · {entry.note || "Contribution"}</small>
                  </div>
                  {entry.currency !== 'EUR' ? <span className="muted">≈ {formatMoney(entry.baseAmountMinor)}</span> : null}
                  <button type="button" className="icon-button icon-button-small danger" aria-label="Delete contribution" onClick={() => void deleteContribution(entry)}>
                    <Trash2 size={14} />
                  </button>
                </div>)}
            </div>}
          <p className="field-hint">Contributions are goal markers and do not change account balances. Use a transfer for real money movement.</p>
        </SectionCard> : null}

      <SectionCard title="Linked transactions" subtitle={`${stats.transactions.length} transaction(s)`}>
        {stats.transactions.length === 0 ? <EmptyState icon={<FolderKanban size={22} />} title="No linked transactions" text="Select the project while adding an expense." action={<Link to="/transactions" className="button button-primary button-small">Go to transactions</Link>} /> : <div className="table-scroll" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr><th>Date</th><th>Transaction</th><th>Category</th><th className="align-right">Amount</th></tr>
              </thead>
              <tbody>
                {stats.transactions.map(transaction => <tr key={transaction.id}>
                    <td data-label="Date">{formatDate(transaction.date)}</td>
                    <td data-label="Transaction"><strong>{transaction.description}</strong>{transaction.merchant ? <small className="table-sub">{transaction.merchant}</small> : null}</td>
                    <td data-label="Category">{categories?.find(category => category.id === transaction.categoryId)?.name ?? '—'}</td>
                    <td data-label="Amount" className="align-right">
                      <span className={`amount ${transaction.type === 'refund' ? 'positive' : ''}`}>
                        {transaction.type === 'refund' ? '+' : '−'}{formatMoney(transaction.amountMinor, transaction.currency)}
                      </span>
                    </td>
                  </tr>)}
              </tbody>
            </table>
          </div>}
      </SectionCard>

      <p className="page-note">Created on {formatDate(project.createdAt.slice(0, 10))} · last updated {formatDate(project.updatedAt.slice(0, 10))}. Current month: {currentMonth()}.</p>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit project" size="md">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="detail-name" required className="field-full">
            <input id="detail-name" value={editForm.name} onChange={event => setEditForm({
            ...editForm,
            name: event.target.value
          })} />
          </Field>
          <Field label="Description" htmlFor="detail-description" className="field-full">
            <textarea id="detail-description" rows={2} value={editForm.description} onChange={event => setEditForm({
            ...editForm,
            description: event.target.value
          })} />
          </Field>
          <Field label={`Goal amount (${project.currency})`} htmlFor="detail-target" required>
            <input id="detail-target" inputMode="decimal" value={editForm.targetText} onChange={event => setEditForm({
            ...editForm,
            targetText: event.target.value
          })} />
          </Field>
          <Field label="Target date" htmlFor="detail-end">
            <input id="detail-end" type="date" value={editForm.endDate} onChange={event => setEditForm({
            ...editForm,
            endDate: event.target.value
          })} />
          </Field>
          <Field label="Status" htmlFor="detail-status" className="field-full">
            <select id="detail-status" value={editForm.status} onChange={event => setEditForm({
            ...editForm,
            status: event.target.value as Project['status']
          })}>
              {PROJECT_STATUSES.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
            </select>
          </Field>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setEditOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveEdit()}>Save</button>
        </div>
      </Modal>

      <Modal open={contributionOpen} onClose={() => setContributionOpen(false)} title="Add contribution" size="sm">
        <div className="form-grid">
          <Field label="Amount" htmlFor="contribution-amount" required>
            <input id="contribution-amount" inputMode="decimal" value={contributionForm.amountText} onChange={event => setContributionForm({
            ...contributionForm,
            amountText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Date" htmlFor="contribution-date" required>
            <input id="contribution-date" type="date" value={contributionForm.date} onChange={event => setContributionForm({
            ...contributionForm,
            date: event.target.value
          })} />
          </Field>
          <Field label="Currency" htmlFor="contribution-currency">
            <select id="contribution-currency" value={contributionForm.currency} onChange={event => {
            const currency = event.target.value;
            const nextRate = rateFor(currency);
            setContributionForm({
              ...contributionForm,
              currency,
              rateText: currency === 'EUR' ? '' : nextRate > 0 ? String(nextRate) : ''
            });
          }}>
              
              {CURRENCIES.map(currency => <option key={currency.code} value={currency.code}>{currency.code}</option>)}
            </select>
          </Field>
          {contributionForm.currency !== 'EUR' ? <Field label={`Rate (1 EUR = ${contributionForm.currency})`} htmlFor="contribution-rate">
              <input id="contribution-rate" inputMode="decimal" value={contributionForm.rateText} onChange={event => setContributionForm({
            ...contributionForm,
            rateText: event.target.value
          })} />
            </Field> : null}
          <Field label="Note" htmlFor="contribution-note">
            <input id="contribution-note" value={contributionForm.note} onChange={event => setContributionForm({
            ...contributionForm,
            note: event.target.value
          })} placeholder="e.g. monthly payment" />
          </Field>
          {contributionError ? <p className="field-error" role="alert">{contributionError}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setContributionOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveContribution()}>Save</button>
        </div>
      </Modal>
    </div>;
}