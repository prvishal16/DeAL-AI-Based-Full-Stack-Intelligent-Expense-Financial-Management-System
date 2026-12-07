import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { FolderKanban, Pencil, PiggyBank, Plus, Target, Trash2, TrendingUp } from 'lucide-react';
import { db } from '../db/db';
import type { Project, ProjectKind, ProjectStatus } from '../types';
import { CURRENCIES, PROJECT_STATUSES } from '../lib/constants';
import { formatDate, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney, formatPercent, parseAmountToMinor, toBaseMinor } from '../lib/money';
import { projectStats } from '../lib/finance';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, Field, Modal, PageHeader, ProgressBar, SectionCard, StatCard } from '../components/ui';
const PROJECT_COLORS = ['#12594e', '#1971c2', '#e8590c', '#9c36b5', '#2f9e44', '#e03131', '#b7791f', '#0b7285'];
interface ProjectFormState {
  id?: string;
  name: string;
  description: string;
  kind: ProjectKind;
  targetText: string;
  currency: string;
  color: string;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
}
function emptyForm(): ProjectFormState {
  return {
    id: undefined,
    name: '',
    description: '',
    kind: 'project',
    targetText: '',
    currency: 'EUR',
    color: PROJECT_COLORS[0],
    status: 'active',
    startDate: todayISO(),
    endDate: ''
  };
}
function formFromProject(project: Project): ProjectFormState {
  return {
    id: project.id,
    name: project.name,
    description: project.description ?? '',
    kind: project.kind,
    targetText: (project.targetMinor / 100).toFixed(2).replace('.', ','),
    currency: project.currency,
    color: project.color,
    status: project.status,
    startDate: project.startDate ?? '',
    endDate: project.endDate ?? ''
  };
}
export default function Projects() {
  const {
    rateFor
  } = useSettings();
  const {
    notify
  } = useToast();
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const contributions = useLiveQuery(() => db.contributions.toArray(), []);
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('active');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ProjectFormState>(emptyForm());
  const [error, setError] = useState('');
  const statsFor = (project: Project) => {
    const rate = project.currency === 'EUR' ? 1 : rateFor(project.currency);
    const targetBase = rate > 0 ? toBaseMinor(project.targetMinor, project.currency, rate) : project.targetMinor;
    return projectStats(project, transactions ?? [], contributions ?? [], targetBase);
  };
  const filtered = useMemo(() => [...(projects ?? [])].filter(project => statusFilter === 'all' || project.status === statusFilter).sort((a, b) => {
    const statusOrder = {
      active: 0,
      completed: 1,
      archived: 2
    };
    return statusOrder[a.status] - statusOrder[b.status] || b.updatedAt.localeCompare(a.updatedAt);
  }), [projects, statusFilter]);
  const summary = useMemo(() => {
    let target = 0;
    let progress = 0;
    let spent = 0;
    for (const project of projects ?? []) {
      if (project.status !== 'active') continue;
      const stats = statsFor(project);
      target += stats.targetMinor;
      progress += stats.progressMinor;
      spent += stats.spentMinor;
    }
    return {
      target,
      progress,
      spent,
      active: (projects ?? []).filter(project => project.status === 'active').length
    };
  }, [projects, transactions, contributions, rateFor]);
  function openCreate() {
    setError('');
    setForm(emptyForm());
    setFormOpen(true);
  }
  function openEdit(project: Project) {
    setError('');
    setForm(formFromProject(project));
    setFormOpen(true);
  }
  async function saveProject() {
    const targetMinor = Math.abs(parseAmountToMinor(form.targetText) ?? 0);
    if (!form.name.trim()) {
      setError("Enter a name.");
      return;
    }
    if (targetMinor <= 0) {
      setError("Enter a goal greater than 0.");
      return;
    }
    if (form.startDate && form.endDate && form.startDate > form.endDate) {
      setError("The end date must be after the start date.");
      return;
    }
    const existing = form.id ? projects?.find(project => project.id === form.id) : undefined;
    const timestamp = nowTimestamp();
    const project: Project = {
      id: form.id ?? uid(),
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      kind: form.kind,
      targetMinor,
      currency: form.currency,
      color: form.color,
      status: form.status,
      startDate: form.startDate || undefined,
      endDate: form.endDate || undefined,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    await db.projects.put(project);
    setFormOpen(false);
    notify(form.id ? "Project updated." : "Project created.", 'success');
  }
  async function deleteProject(project: Project) {
    if (!window.confirm(`Project “${project.name}” and all contributions? Linked transactions will be kept.`)) return;
    await db.transaction('rw', db.projects, db.contributions, db.transactions, db.trash, async () => {
      const linked = await db.transactions.where('projectId').equals(project.id).toArray();
      const entries = await db.contributions.where('projectId').equals(project.id).toArray();
      await moveToTrash('project', project.id, project.name, { project, contributions: entries, transactionIds: linked.map(transaction => transaction.id) });
      for (const transaction of linked) {
        await db.transactions.update(transaction.id, {
          projectId: undefined
        });
      }
      await db.contributions.bulkDelete(entries.map(entry => entry.id));
      await db.projects.delete(project.id);
    });
    await recordAudit('trash', project.id, 'delete', `Project moved to trash: ${project.name}`);
    notify("Project moved to trash.", 'success');
  }
  if (!projects || !transactions || !contributions) {
    return <div className="page-loading"><div className="skeleton skeleton-hero" /><div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div></div>;
  }
  return <div className="page">
      <PageHeader title="Projects & savings goals" subtitle="Holidays, purchases or reserves: assign expenses and contributions to a goal." actions={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> New project</button>} />
      

      <div className="kpi-grid">
        <StatCard label="Active projects" value={String(summary.active)} icon={<FolderKanban size={19} />} detail="in progress" />
        <StatCard label="Total goal" value={formatMoney(summary.target)} icon={<Target size={19} />} detail="across all active projects" />
        <StatCard label="Progress" value={formatMoney(summary.progress)} icon={<TrendingUp size={19} />} tone="positive" detail={summary.target > 0 ? formatPercent(summary.progress / summary.target * 100, 0) : "No goal"} />
        <StatCard label="Spent" value={formatMoney(summary.spent)} icon={<PiggyBank size={19} />} detail="project-related expenses" />
      </div>

      <div className="segmented project-filter" role="group" aria-label="Filter project status">
        <button type="button" className={statusFilter === 'all' ? 'active' : ''} onClick={() => setStatusFilter('all')}>All</button>
        {PROJECT_STATUSES.map(status => <button key={status.value} type="button" className={statusFilter === status.value ? 'active' : ''} onClick={() => setStatusFilter(status.value)}>
            {status.label}
          </button>)}
      </div>

      {filtered.length === 0 ? <SectionCard>
          <EmptyState icon={<FolderKanban size={24} />} title={statusFilter === 'active' ? "No active projects" : "No projects found"} text="Create a savings goal or spending project — for example a holiday, kitchen or emergency fund." action={<button type="button" className="button button-primary" onClick={openCreate}><Plus size={16} /> Create project</button>} />
        
        </SectionCard> : <div className="project-grid">
          {filtered.map(project => {
        const stats = statsFor(project);
        const rate = project.currency === 'EUR' ? 1 : rateFor(project.currency);
        return <article className="project-card" key={project.id} style={{
          borderTopColor: project.color
        }}>
                <div className="project-card-head">
                  <div>
                    <Badge tone={project.kind === 'savings' ? 'success' : 'info'}>
                      {project.kind === 'savings' ? <PiggyBank size={12} /> : <FolderKanban size={12} />}
                      {project.kind === 'savings' ? "Savings goal" : "Project"}
                    </Badge>
                    <h2><Link to={`/projects/${project.id}`}>{project.name}</Link></h2>
                    {project.description ? <p>{project.description}</p> : null}
                  </div>
                  <Badge tone={project.status === 'active' ? 'accent' : project.status === 'completed' ? 'success' : 'neutral'}>
                    {PROJECT_STATUSES.find(status => status.value === project.status)?.label}
                  </Badge>
                </div>
                <div className="project-progress">
                  <div className="project-progress-head">
                    <strong>{formatPercent(stats.progressPercent, 0)}</strong>
                    <span>{formatMoney(stats.progressMinor)} of {formatMoney(stats.targetMinor)}</span>
                  </div>
                  <ProgressBar value={stats.progressPercent} tone={stats.progressPercent >= 100 ? 'success' : 'accent'} />
                </div>
                <div className="project-stats">
                  <div><span>{project.kind === 'savings' ? "Saved" : "Spent"}</span><strong>{formatMoney(stats.spentMinor)}</strong></div>
                  <div><span>Contributions</span><strong>{formatMoney(stats.contributedMinor)}</strong></div>
                  <div><span>Still needed</span><strong>{formatMoney(stats.needsMoreMinor)}</strong></div>
                </div>
                {project.currency !== 'EUR' ? <p className="field-hint">
                    Goal: {formatMoney(project.targetMinor, project.currency)}
                    {rate > 0 ? ` · approx. ${formatMoney(toBaseMinor(project.targetMinor, project.currency, rate))}` : " · Exchange rate missing"}
                  </p> : null}
                <div className="project-card-foot">
                  <span className="muted">
                    {stats.transactions.length} transaction(s)
                    {project.endDate ? ` · to ${formatDate(project.endDate)}` : ''}
                  </span>
                  <div className="row-actions">
                    <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${project.name}`} onClick={() => openEdit(project)}><Pencil size={15} /></button>
                    <button type="button" className="icon-button icon-button-small danger" aria-label={`${project.name} delete`} onClick={() => void deleteProject(project)}><Trash2 size={15} /></button>
                  </div>
                </div>
              </article>;
      })}
        </div>}

      <p className="page-note">
        Project progress is based on linked expenses for spending projects and recorded contributions for savings goals. Foreign goals are compared in euro using the saved exchange rate.
      </p>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={form.id ? "Edit project" : "New project"} size="md">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="project-name" required className="field-full">
            <input id="project-name" value={form.name} onChange={event => setForm({
            ...form,
            name: event.target.value
          })} placeholder="e.g. holiday in Portugal" />
          </Field>
          <Field label="Description" htmlFor="project-description" className="field-full">
            <textarea id="project-description" rows={2} value={form.description} onChange={event => setForm({
            ...form,
            description: event.target.value
          })} />
          </Field>
          <Field label="Type" htmlFor="project-kind">
            <select id="project-kind" value={form.kind} onChange={event => setForm({
            ...form,
            kind: event.target.value as ProjectKind
          })}>
              <option value="project">Spending project</option>
              <option value="savings">Savings goal</option>
            </select>
          </Field>
          <Field label="Status" htmlFor="project-status">
            <select id="project-status" value={form.status} onChange={event => setForm({
            ...form,
            status: event.target.value as ProjectStatus
          })}>
              {PROJECT_STATUSES.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
            </select>
          </Field>
          <Field label="Goal amount" htmlFor="project-target" required>
            <input id="project-target" inputMode="decimal" value={form.targetText} onChange={event => setForm({
            ...form,
            targetText: event.target.value
          })} placeholder="0,00" />
          </Field>
          <Field label="Currency" htmlFor="project-currency">
            <select id="project-currency" value={form.currency} onChange={event => setForm({
            ...form,
            currency: event.target.value
          })}>
              {CURRENCIES.map(currency => <option key={currency.code} value={currency.code}>{currency.code} – {currency.label}</option>)}
            </select>
          </Field>
          <Field label="Start date" htmlFor="project-start">
            <input id="project-start" type="date" value={form.startDate} onChange={event => setForm({
            ...form,
            startDate: event.target.value
          })} />
          </Field>
          <Field label="Target date (optional)" htmlFor="project-end">
            <input id="project-end" type="date" value={form.endDate} onChange={event => setForm({
            ...form,
            endDate: event.target.value
          })} />
          </Field>
          <Field label="Color" htmlFor="project-color" className="field-full">
            <div className="color-options" id="project-color">
              {PROJECT_COLORS.map(color => <button key={color} type="button" className={`color-swatch ${form.color === color ? 'selected' : ''}`} style={{
              background: color
            }} aria-label={`Color ${color}`} aria-pressed={form.color === color} onClick={() => setForm({
              ...form,
              color
            })} />)}
            </div>
          </Field>
          {error ? <p className="field-error field-full" role="alert">{error}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setFormOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveProject()}>Save</button>
        </div>
      </Modal>
    </div>;
}