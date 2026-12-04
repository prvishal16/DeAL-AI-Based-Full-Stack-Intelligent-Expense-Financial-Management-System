import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calculator, Copy, Landmark, Pencil, Plus, Sparkles, Trash2, TrendingUp } from 'lucide-react';
import { db } from '../db/db';
import type { PlanningScenario, ScenarioItem, ScenarioItemKind } from '../types';
import { addMonthsToKey, currentMonth, monthLabel } from '../lib/dates';
import { formatMoney, minorToInput, parseAmountToMinor } from '../lib/money';
import { monthSummary, netWorth } from '../lib/finance';
import { useSettings } from '../hooks/useSettings';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { NetWorthChart } from '../components/charts';
import { Badge, EmptyState, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';

const ITEM_LABELS: Record<ScenarioItemKind, string> = { income: 'Extra income', expense: 'Extra expense', saving: 'Saving goal' };

interface ItemForm extends Omit<ScenarioItem, 'amountMinor'> {
  amount: string;
}

interface ScenarioForm {
  name: string;
  starting: string;
  income: string;
  expense: string;
  annualReturn: string;
  inflation: string;
  months: string;
  items: ItemForm[];
}

interface ProjectionPoint {
  month: number;
  label: string;
  netMinor: number;
  savedMinor: number;
  incomeMinor: number;
  expenseMinor: number;
}

function projectScenario(scenario: PlanningScenario): ProjectionPoint[] {
  const monthlyReturn = Math.pow(1 + scenario.annualReturnPct / 100, 1 / 12) - 1;
  let balance = scenario.startingNetWorthMinor;
  let saved = 0;
  const points: ProjectionPoint[] = [];
  for (let month = 1; month <= scenario.months; month += 1) {
    const inflationFactor = Math.pow(1 + scenario.inflationPct / 100, month / 12);
    let income = scenario.monthlyIncomeMinor * inflationFactor;
    let expense = scenario.monthlyExpenseMinor * inflationFactor;
    for (const item of scenario.items) {
      if (month < item.startMonth || month > item.endMonth) continue;
      if (item.kind === 'income') income += item.amountMinor;
      else if (item.kind === 'expense') expense += item.amountMinor;
      else saved += item.amountMinor;
    }
    balance = balance * (1 + monthlyReturn) + income - expense;
    points.push({
      month,
      label: addMonthsToKey(currentMonth(), month),
      netMinor: Math.round(balance),
      savedMinor: saved,
      incomeMinor: Math.round(income),
      expenseMinor: Math.round(expense),
    });
  }
  return points;
}

export default function Planning() {
  const { settings } = useSettings();
  const scenarios = useLiveQuery(
    async () => (await db.scenarios.toArray()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [],
  );
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const loans = useLiveQuery(() => db.loans.toArray(), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ScenarioForm>({ name: '', starting: '0', income: '0', expense: '0', annualReturn: '5', inflation: '2', months: '24', items: [] });
  const [error, setError] = useState('');

  const worth = useMemo(() => netWorth(accounts ?? [], transactions ?? [], loans ?? []), [accounts, transactions, loans]);
  const baseline = useMemo(() => {
    const keys = [-1, -2, -3].map(offset => addMonthsToKey(currentMonth(), offset));
    let income = 0;
    let expense = 0;
    for (const key of keys) {
      const summary = monthSummary(transactions ?? [], key, categories ?? []);
      income += summary.incomeMinor;
      expense += summary.netSpendMinor;
    }
    return { income: Math.round(income / 3), expense: Math.round(expense / 3) };
  }, [transactions, categories]);
  const selected = (scenarios ?? []).find(scenario => scenario.id === selectedId) ?? scenarios?.[0];
  const projection = useMemo(() => selected ? projectScenario(selected) : [], [selected]);
  const final = projection[projection.length - 1];
  const displayPoints = projection.map(point => ({ month: point.label, assetsMinor: point.netMinor, liabilitiesMinor: 0, netMinor: point.netMinor }));
  const totalGrowth = final && selected ? final.netMinor - selected.startingNetWorthMinor : 0;
  const averageMonthly = projection.length > 0 ? Math.round((projection.reduce((sum, point) => sum + point.incomeMinor - point.expenseMinor, 0)) / projection.length) : 0;

  function defaultForm() {
    return {
      name: '',
      starting: minorToInput(worth.netMinor),
      income: minorToInput(baseline.income),
      expense: minorToInput(baseline.expense),
      annualReturn: '5',
      inflation: '2',
      months: '24',
      items: [],
    };
  }

  function startCreate() {
    setEditingId(null);
    setForm(defaultForm());
    setError('');
    setOpen(true);
  }

  function startEdit(scenario: PlanningScenario) {
    setEditingId(scenario.id);
    setForm({
      name: scenario.name,
      starting: minorToInput(scenario.startingNetWorthMinor),
      income: minorToInput(scenario.monthlyIncomeMinor),
      expense: minorToInput(scenario.monthlyExpenseMinor),
      annualReturn: String(scenario.annualReturnPct),
      inflation: String(scenario.inflationPct),
      months: String(scenario.months),
      items: scenario.items.map(item => ({ ...item, amount: minorToInput(item.amountMinor) })),
    });
    setError('');
    setOpen(true);
  }

  function addItem() {
    const months = Number(form.months) || 24;
    setForm(current => ({ ...current, items: [...current.items, { id: uid(), label: '', kind: 'expense', amount: '', startMonth: 1, endMonth: months }] }));
  }

  function updateItem(id: string, patch: Partial<ItemForm>) {
    setForm(current => ({ ...current, items: current.items.map(item => item.id === id ? { ...item, ...patch } : item) }));
  }

  function removeItem(id: string) {
    setForm(current => ({ ...current, items: current.items.filter(item => item.id !== id) }));
  }

  async function save() {
    const startingNetWorthMinor = parseAmountToMinor(form.starting);
    const monthlyIncomeMinor = parseAmountToMinor(form.income);
    const monthlyExpenseMinor = parseAmountToMinor(form.expense);
    const annualReturnPct = Number(form.annualReturn.replace(',', '.'));
    const inflationPct = Number(form.inflation.replace(',', '.'));
    const months = Math.round(Number(form.months));
    if (!form.name.trim()) return setError('Give this scenario a name.');
    if (startingNetWorthMinor === null || monthlyIncomeMinor === null || monthlyExpenseMinor === null) return setError('Enter valid starting net worth, income and expense values.');
    if (!Number.isFinite(annualReturnPct) || !Number.isFinite(inflationPct)) return setError('Enter valid return and inflation rates.');
    if (!Number.isFinite(months) || months < 1 || months > 120) return setError('Choose a horizon between 1 and 120 months.');
    if (form.items.some(item => !item.label.trim())) return setError('Every scenario item needs a label.');
    const items: ScenarioItem[] = form.items.map(item => ({
      id: item.id,
      label: item.label.trim(),
      kind: item.kind,
      amountMinor: parseAmountToMinor(item.amount) ?? 0,
      startMonth: Math.max(1, Math.min(months, Math.round(Number(item.startMonth) || 1))),
      endMonth: Math.max(1, Math.min(months, Math.round(Number(item.endMonth) || months))),
    })).filter(item => item.amountMinor > 0);
    const now = new Date().toISOString();
    if (editingId) {
      await db.scenarios.update(editingId, {
        name: form.name.trim(),
        startingNetWorthMinor,
        monthlyIncomeMinor,
        monthlyExpenseMinor,
        annualReturnPct,
        inflationPct,
        months,
        items,
        updatedAt: now,
      });
      await recordAudit('trash', editingId, 'update', `Scenario updated: ${form.name.trim()}`);
      setSelectedId(editingId);
    } else {
      const scenario: PlanningScenario = {
        id: uid(),
        name: form.name.trim(),
        startingNetWorthMinor,
        monthlyIncomeMinor,
        monthlyExpenseMinor,
        annualReturnPct,
        inflationPct,
        months,
        items,
        createdAt: now,
        updatedAt: now,
      };
      await db.scenarios.add(scenario);
      await recordAudit('trash', scenario.id, 'create', `Scenario created: ${scenario.name}`);
      setSelectedId(scenario.id);
    }
    setOpen(false);
  }

  async function remove(scenario: PlanningScenario) {
    if (!window.confirm(`Delete scenario "${scenario.name}"? It can be restored from Trash.`)) return;
    await moveToTrash('scenario', scenario.id, scenario.name, scenario);
    await db.scenarios.delete(scenario.id);
    await recordAudit('trash', scenario.id, 'delete', `Scenario moved to trash: ${scenario.name}`);
    if (selectedId === scenario.id) setSelectedId(null);
  }

  async function duplicate(scenario: PlanningScenario) {
    const now = new Date().toISOString();
    const copy: PlanningScenario = {
      ...scenario,
      id: uid(),
      name: `${scenario.name} copy`,
      items: scenario.items.map(item => ({ ...item, id: uid() })),
      createdAt: now,
      updatedAt: now,
    };
    await db.scenarios.add(copy);
    setSelectedId(copy.id);
  }

  return <div className="page">
    <PageHeader
      title="Planning"
      subtitle="Explore long-term scenarios with inflation, returns, one-off events and savings goals."
      actions={<button type="button" className="button button-primary" onClick={startCreate}><Plus size={16} /> New scenario</button>}
    />

    {(scenarios ?? []).length === 0 ? <SectionCard>
      <EmptyState icon={<Sparkles size={24} />} title="Plan beyond this month" text="Create a scenario from your current net worth and recent averages, then test changes such as a raise, a move or a large purchase." action={<button type="button" className="button button-primary" onClick={startCreate}><Plus size={16} /> Create first scenario</button>} />
    </SectionCard> : <>
      <div className="planning-tabs" role="tablist" aria-label="Scenarios">
        {(scenarios ?? []).map(scenario => <button key={scenario.id} type="button" role="tab" aria-selected={selected?.id === scenario.id} className={selected?.id === scenario.id ? 'active' : ''} onClick={() => setSelectedId(scenario.id)}>{scenario.name}</button>)}
      </div>

      {selected && final ? <>
        <div className="stat-grid four">
          <StatCard label={`Net worth in ${selected.months} months`} value={formatMoney(final.netMinor, settings.baseCurrency)} tone={final.netMinor >= selected.startingNetWorthMinor ? 'positive' : 'negative'} icon={<TrendingUp size={19} />} detail={`${totalGrowth >= 0 ? '+' : ''}${formatMoney(totalGrowth, settings.baseCurrency)} change`} />
          <StatCard label="Average monthly surplus" value={formatMoney(averageMonthly, settings.baseCurrency)} icon={<Calculator size={19} />} detail="Income minus expenses over the horizon" />
          <StatCard label="Savings goals by then" value={formatMoney(final.savedMinor, settings.baseCurrency)} icon={<Landmark size={19} />} detail="Tracked separately from net worth" />
          <StatCard label="Return assumption" value={`${selected.annualReturnPct}%`} detail={`${selected.inflationPct}% inflation`} />
        </div>

        <SectionCard title="Projected net worth" subtitle={`${selected.name} · starting at ${formatMoney(selected.startingNetWorthMinor, settings.baseCurrency)}`} action={<div className="inline-actions">
          <button type="button" className="button button-secondary button-small" onClick={() => startEdit(selected)}><Pencil size={14} /> Edit</button>
          <button type="button" className="button button-secondary button-small" onClick={() => duplicate(selected)}><Copy size={14} /> Duplicate</button>
          <button type="button" className="button button-danger button-small" onClick={() => remove(selected)}><Trash2 size={14} /> Delete</button>
        </div>}>
          <NetWorthChart data={displayPoints.filter((_, index) => displayPoints.length <= 24 || index % Math.ceil(displayPoints.length / 24) === 0 || index === displayPoints.length - 1)} />
          <div className="chart-legend"><span><i className="legend-dot income" /> Scenario net worth</span><span>Compounded monthly at {selected.annualReturnPct}% per year</span></div>
        </SectionCard>

        <div className="reports-grid">
          <SectionCard title="Assumptions" subtitle="Baseline and scenario changes">
            <div className="metric-list">
              <div><span>Starting net worth</span><strong>{formatMoney(selected.startingNetWorthMinor, settings.baseCurrency)}</strong></div>
              <div><span>Monthly income</span><strong className="text-positive">{formatMoney(selected.monthlyIncomeMinor, settings.baseCurrency)}</strong></div>
              <div><span>Monthly expenses</span><strong className="text-negative">{formatMoney(selected.monthlyExpenseMinor, settings.baseCurrency)}</strong></div>
              <div><span>Inflation on baseline</span><strong>{selected.inflationPct}% / year</strong></div>
              <div><span>Horizon</span><strong>{selected.months} months</strong></div>
            </div>
          </SectionCard>
          <SectionCard title="Scenario items" subtitle="Temporary income, expenses and savings goals">
            {selected.items.length > 0 ? <div className="stack-list">{selected.items.map(item => <div className="stack-row" key={item.id}>
              <Badge tone={item.kind === 'income' ? 'success' : item.kind === 'saving' ? 'accent' : 'warning'}>{ITEM_LABELS[item.kind]}</Badge>
              <div><strong>{item.label}</strong><small>Months {item.startMonth}–{item.endMonth}</small></div>
              <span>{formatMoney(item.amountMinor, settings.baseCurrency)} / month</span>
            </div>)}</div> : <p className="inline-empty">No one-off changes. Edit this scenario to add a raise, a new cost or a savings goal.</p>}
          </SectionCard>
        </div>

        <SectionCard title="Scenario comparison" subtitle="Final projected net worth for each saved plan">
          <div className="table-scroll" tabIndex={0}><table className="data-table">
            <caption className="sr-only">Scenario comparison</caption>
            <thead><tr><th>Scenario</th><th className="align-right">Horizon</th><th className="align-right">Monthly surplus</th><th className="align-right">Final net worth</th><th className="align-right">Growth</th></tr></thead>
            <tbody>{(scenarios ?? []).map(scenario => {
              const points = projectScenario(scenario);
              const last = points[points.length - 1];
              const surplus = points.length > 0 ? Math.round(points.reduce((sum, point) => sum + point.incomeMinor - point.expenseMinor, 0) / points.length) : 0;
              return <tr key={scenario.id} className={scenario.id === selected.id ? 'row-selected' : ''}>
                <td data-label="Scenario"><button type="button" className="link-button" onClick={() => setSelectedId(scenario.id)}>{scenario.name}</button></td>
                <td data-label="Horizon" className="align-right">{scenario.months} months</td>
                <td data-label="Monthly surplus" className={`align-right ${surplus >= 0 ? 'text-positive' : 'text-negative'}`}>{formatMoney(surplus, settings.baseCurrency)}</td>
                <td data-label="Final net worth" className="align-right"><strong>{last ? formatMoney(last.netMinor, settings.baseCurrency) : '–'}</strong></td>
                <td data-label="Growth" className={`align-right ${last && last.netMinor >= scenario.startingNetWorthMinor ? 'text-positive' : 'text-negative'}`}>{last ? `${last.netMinor >= scenario.startingNetWorthMinor ? '+' : ''}${formatMoney(last.netMinor - scenario.startingNetWorthMinor, settings.baseCurrency)}` : '–'}</td>
              </tr>;
            })}</tbody>
          </table></div>
        </SectionCard>

        <SectionCard title="Yearly milestones" subtitle="Selected scenario, sampled across the horizon">
          <div className="table-scroll" tabIndex={0}><table className="data-table">
            <caption className="sr-only">Projection milestones</caption>
            <thead><tr><th>Month</th><th className="align-right">Income</th><th className="align-right">Expenses</th><th className="align-right">Saved to goals</th><th className="align-right">Projected net worth</th></tr></thead>
            <tbody>{projection.filter((_, index) => index === projection.length - 1 || (index + 1) % 12 === 0).map(point => <tr key={point.month}>
              <td data-label="Month"><strong>{monthLabel(point.label)}</strong><small>Month {point.month}</small></td>
              <td data-label="Income" className="align-right text-positive">{formatMoney(point.incomeMinor, settings.baseCurrency)}</td>
              <td data-label="Expenses" className="align-right">{formatMoney(point.expenseMinor, settings.baseCurrency)}</td>
              <td data-label="Saved to goals" className="align-right">{formatMoney(point.savedMinor, settings.baseCurrency)}</td>
              <td data-label="Projected net worth" className="align-right"><strong>{formatMoney(point.netMinor, settings.baseCurrency)}</strong></td>
            </tr>)}</tbody>
          </table></div>
        </SectionCard>
      </> : null}
    </>}

    <Modal open={open} onClose={() => setOpen(false)} title={editingId ? 'Edit scenario' : 'New scenario'} size="xl" footer={<><button type="button" className="button button-secondary" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={save}>{editingId ? 'Save changes' : 'Create scenario'}</button></>}>
      {error ? <div className="alert alert-danger" role="alert">{error}</div> : null}
      <div className="form-grid three">
        <label className="field"><span>Scenario name</span><input value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder="e.g. Move to a new city" autoFocus /></label>
        <label className="field"><span>Starting net worth ({settings.baseCurrency})</span><input inputMode="decimal" value={form.starting} onChange={event => setForm(current => ({ ...current, starting: event.target.value }))} /></label>
        <label className="field"><span>Horizon (months)</span><input type="number" min={1} max={120} value={form.months} onChange={event => setForm(current => ({ ...current, months: event.target.value }))} /></label>
      </div>
      <div className="inline-baseline"><button type="button" className="button button-ghost button-small" onClick={() => setForm(current => ({ ...current, starting: minorToInput(worth.netMinor), income: minorToInput(baseline.income), expense: minorToInput(baseline.expense) }))}><Sparkles size={14} /> Use my current net worth and 3-month averages</button></div>
      <div className="form-grid four">
        <label className="field"><span>Monthly income</span><input inputMode="decimal" value={form.income} onChange={event => setForm(current => ({ ...current, income: event.target.value }))} /></label>
        <label className="field"><span>Monthly expenses</span><input inputMode="decimal" value={form.expense} onChange={event => setForm(current => ({ ...current, expense: event.target.value }))} /></label>
        <label className="field"><span>Annual return %</span><input inputMode="decimal" value={form.annualReturn} onChange={event => setForm(current => ({ ...current, annualReturn: event.target.value }))} /></label>
        <label className="field"><span>Inflation %</span><input inputMode="decimal" value={form.inflation} onChange={event => setForm(current => ({ ...current, inflation: event.target.value }))} /></label>
      </div>
      <div className="section-heading-row"><div><h3>Scenario items</h3><p>Optional changes for a limited number of months. Savings goals are tracked separately.</p></div><button type="button" className="button button-secondary button-small" onClick={addItem}><Plus size={14} /> Add item</button></div>
      {form.items.length > 0 ? <div className="stack-list scenario-item-editor">{form.items.map(item => <div className="scenario-item-row" key={item.id}>
        <label className="field"><span>Label</span><input value={item.label} onChange={event => updateItem(item.id, { label: event.target.value })} placeholder="e.g. Higher rent" /></label>
        <label className="field"><span>Type</span><select value={item.kind} onChange={event => updateItem(item.id, { kind: event.target.value as ScenarioItemKind })}>{Object.entries(ITEM_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field"><span>Amount / month</span><input inputMode="decimal" value={item.amount} onChange={event => updateItem(item.id, { amount: event.target.value })} /></label>
        <label className="field"><span>From month</span><input type="number" min={1} max={Number(form.months) || 120} value={item.startMonth} onChange={event => updateItem(item.id, { startMonth: Number(event.target.value) })} /></label>
        <label className="field"><span>To month</span><input type="number" min={1} max={Number(form.months) || 120} value={item.endMonth} onChange={event => updateItem(item.id, { endMonth: Number(event.target.value) })} /></label>
        <button type="button" className="icon-button danger" aria-label={`Remove ${item.label || 'scenario item'}`} onClick={() => removeItem(item.id)}><Trash2 size={15} /></button>
      </div>)}</div> : <p className="inline-empty">No adjustments yet. The baseline income, expenses, return and inflation still produce a projection.</p>}
    </Modal>
  </div>;
}
