import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRightLeft, HandCoins, Plus, Receipt, Users, Wallet } from 'lucide-react';
import { db } from '../db/db';
import type { HouseholdMember, ISODate, SharedExpense, SharedExpenseShare } from '../types';
import { formatDate, todayISO } from '../lib/dates';
import { formatMoney, minorToInput, parseAmountToMinor } from '../lib/money';
import { useSettings } from '../hooks/useSettings';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { EmptyState, Modal, PageHeader, SectionCard, StatCard } from '../components/ui';

const MEMBER_COLORS = ['#2f6f5e', '#b65f3c', '#5d6d9a', '#a6772f', '#7f5f8f', '#4e7a8a'];

interface MemberBalance {
  member: HouseholdMember;
  paidMinor: number;
  shareMinor: number;
  settlementsMinor: number;
  netMinor: number;
}

function splitEqually(totalMinor: number, count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(totalMinor / count);
  const remainder = totalMinor - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

export default function Household() {
  const { settings } = useSettings();
  const members = useLiveQuery(() => db.members.filter(member => member.active).toArray(), []);
  const allMembers = useLiveQuery(() => db.members.toArray(), []);
  const expenses = useLiveQuery(() => db.sharedExpenses.orderBy('date').reverse().toArray(), []);
  const settlements = useLiveQuery(() => db.settlements.orderBy('date').reverse().toArray(), []);
  const categoryRows = useLiveQuery(() => db.categories.toArray(), []);
  const [memberOpen, setMemberOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberColor, setMemberColor] = useState(MEMBER_COLORS[0]);
  const [date, setDate] = useState<ISODate>(todayISO());
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [splitMode, setSplitMode] = useState<'equal' | 'custom'>('equal');
  const [customShares, setCustomShares] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [settleFrom, setSettleFrom] = useState('');
  const [settleTo, setSettleTo] = useState('');
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState<ISODate>(todayISO());
  const [settleNotes, setSettleNotes] = useState('');

  const memberMap = useMemo(() => new Map((allMembers ?? []).map(member => [member.id, member])), [allMembers]);
  const activeMemberMap = useMemo(() => new Map((members ?? []).map(member => [member.id, member])), [members]);
  const balances = useMemo<MemberBalance[]>(() => {
    const map = new Map<string, MemberBalance>();
    for (const member of members ?? []) map.set(member.id, { member, paidMinor: 0, shareMinor: 0, settlementsMinor: 0, netMinor: 0 });
    for (const expense of expenses ?? []) {
      const payer = map.get(expense.paidByMemberId);
      if (payer) payer.paidMinor += expense.baseAmountMinor;
      for (const share of expense.shares) {
        const target = map.get(share.memberId);
        if (target) target.shareMinor += share.amountMinor;
      }
    }
    for (const settlement of settlements ?? []) {
      const from = map.get(settlement.fromMemberId);
      const to = map.get(settlement.toMemberId);
      if (from) from.settlementsMinor += settlement.baseAmountMinor;
      if (to) to.settlementsMinor -= settlement.baseAmountMinor;
    }
    const result = [...map.values()];
    for (const entry of result) entry.netMinor = entry.paidMinor - entry.shareMinor + entry.settlementsMinor;
    return result.sort((a, b) => b.netMinor - a.netMinor);
  }, [members, expenses, settlements]);
  const suggestions = useMemo(() => {
    const creditors = balances.filter(entry => entry.netMinor > 0).map(entry => ({ id: entry.member.id, name: entry.member.name, amount: entry.netMinor }));
    const debtors = balances.filter(entry => entry.netMinor < 0).map(entry => ({ id: entry.member.id, name: entry.member.name, amount: -entry.netMinor }));
    const result: { from: string; fromName: string; to: string; toName: string; amountMinor: number }[] = [];
    let debtorIndex = 0;
    let creditorIndex = 0;
    while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
      const amountMinor = Math.min(debtors[debtorIndex].amount, creditors[creditorIndex].amount);
      if (amountMinor > 0) result.push({ from: debtors[debtorIndex].id, fromName: debtors[debtorIndex].name, to: creditors[creditorIndex].id, toName: creditors[creditorIndex].name, amountMinor });
      debtors[debtorIndex].amount -= amountMinor;
      creditors[creditorIndex].amount -= amountMinor;
      if (debtors[debtorIndex].amount === 0) debtorIndex += 1;
      if (creditors[creditorIndex].amount === 0) creditorIndex += 1;
    }
    return result;
  }, [balances]);
  const month = todayISO().slice(0, 7);
  const monthExpenses = (expenses ?? []).filter(expense => expense.date.startsWith(month));
  const monthTotal = monthExpenses.reduce((sum, expense) => sum + expense.baseAmountMinor, 0);
  const openBalance = balances.reduce((sum, entry) => sum + Math.abs(entry.netMinor), 0) / 2;
  const recent = useMemo(() => [
    ...(expenses ?? []).map(expense => ({ type: 'expense' as const, date: expense.date, createdAt: expense.createdAt, id: expense.id, label: expense.description, amountMinor: expense.baseAmountMinor, detail: `${memberMap.get(expense.paidByMemberId)?.name ?? 'Unknown'} paid`, record: expense })),
    ...(settlements ?? []).map(settlement => ({ type: 'settlement' as const, date: settlement.date, createdAt: settlement.createdAt, id: settlement.id, label: 'Settlement', amountMinor: settlement.baseAmountMinor, detail: `${memberMap.get(settlement.fromMemberId)?.name ?? 'Unknown'} → ${memberMap.get(settlement.toMemberId)?.name ?? 'Unknown'}`, record: settlement })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 24), [expenses, settlements, memberMap]);

  function openExpense() {
    setDate(todayISO());
    setDescription('');
    setAmount('');
    setPaidBy(members?.[0]?.id ?? '');
    setParticipantIds((members ?? []).map(member => member.id));
    setCategoryId('');
    setSplitMode('equal');
    setCustomShares({});
    setFormError('');
    setExpenseOpen(true);
  }

  function openSettle(suggestion?: { from: string; to: string; amountMinor: number }) {
    setSettleFrom(suggestion?.from ?? balances.find(entry => entry.netMinor < 0)?.member.id ?? '');
    setSettleTo(suggestion?.to ?? balances.find(entry => entry.netMinor > 0)?.member.id ?? '');
    setSettleAmount(suggestion ? minorToInput(suggestion.amountMinor) : '');
    setSettleDate(todayISO());
    setSettleNotes('');
    setSettleOpen(true);
  }

  async function addMember() {
    const name = memberName.trim();
    if (!name) return;
    const member: HouseholdMember = { id: uid(), name, email: memberEmail.trim() || undefined, color: memberColor, active: true, createdAt: new Date().toISOString() };
    await db.members.add(member);
    setMemberName('');
    setMemberEmail('');
    setMemberOpen(false);
  }

  function toggleParticipant(id: string) {
    setParticipantIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }

  async function saveExpense() {
    const totalMinor = parseAmountToMinor(amount);
    if (!description.trim()) return setFormError('Add a description.');
    if (totalMinor === null || totalMinor <= 0) return setFormError('Enter a valid amount.');
    if (!paidBy) return setFormError('Choose who paid.');
    if (participantIds.length === 0) return setFormError('Choose at least one participant.');
    let shares: SharedExpenseShare[];
    if (splitMode === 'equal') {
      const amounts = splitEqually(totalMinor, participantIds.length);
      shares = participantIds.map((memberId, index) => ({ memberId, amountMinor: amounts[index] }));
    } else {
      shares = participantIds.map(memberId => ({ memberId, amountMinor: parseAmountToMinor(customShares[memberId] ?? '') ?? 0 }));
      const shareTotal = shares.reduce((sum, share) => sum + share.amountMinor, 0);
      if (shares.some(share => share.amountMinor < 0) || shareTotal !== totalMinor) return setFormError(`Custom shares must add up to ${formatMoney(totalMinor, settings.baseCurrency)}. They currently total ${formatMoney(shareTotal, settings.baseCurrency)}.`);
    }
    const now = new Date().toISOString();
    const expense: SharedExpense = {
      id: uid(),
      date,
      description: description.trim(),
      amountMinor: totalMinor,
      currency: settings.baseCurrency,
      exchangeRate: 1,
      baseAmountMinor: totalMinor,
      paidByMemberId: paidBy,
      participantIds,
      shares,
      categoryId: categoryId || undefined,
      createdAt: now,
      updatedAt: now,
    };
    await db.sharedExpenses.add(expense);
    await recordAudit('trash', expense.id, 'create', `Shared expense created: ${expense.description}`);
    setExpenseOpen(false);
  }

  async function saveSettlement() {
    const amountMinor = parseAmountToMinor(settleAmount);
    if (!settleFrom || !settleTo || settleFrom === settleTo) return;
    if (amountMinor === null || amountMinor <= 0) return;
    await db.settlements.add({
      id: uid(),
      date: settleDate,
      fromMemberId: settleFrom,
      toMemberId: settleTo,
      amountMinor,
      currency: settings.baseCurrency,
      exchangeRate: 1,
      baseAmountMinor: amountMinor,
      notes: settleNotes.trim() || undefined,
      createdAt: new Date().toISOString(),
    });
    await recordAudit('trash', `settlement-${Date.now()}`, 'create', `Household settlement recorded: ${memberMap.get(settleFrom)?.name ?? 'Member'} to ${memberMap.get(settleTo)?.name ?? 'Member'}`);
    setSettleOpen(false);
  }

  async function deleteExpense(expense: SharedExpense) {
    if (!window.confirm(`Delete shared expense "${expense.description}"? It will be restorable from Trash.`)) return;
    await moveToTrash('sharedExpense', expense.id, expense.description, expense);
    await db.sharedExpenses.delete(expense.id);
    await recordAudit('trash', expense.id, 'delete', `Shared expense moved to trash: ${expense.description}`);
  }

  async function deleteSettlement(id: string) {
    if (!window.confirm('Permanently delete this settlement record? Household balances will change.')) return;
    await db.settlements.delete(id);
    await recordAudit('trash', id, 'delete', 'Household settlement deleted');
  }

  async function toggleMember(member: HouseholdMember) {
    await db.members.update(member.id, { active: !member.active });
  }

  return <div className="page">
    <PageHeader
      title="Household"
      subtitle="Split shared costs fairly, track who paid, and settle up without changing your personal expense totals."
      actions={<div className="inline-actions">
        <button type="button" className="button button-secondary" onClick={() => setMemberOpen(true)}><Users size={16} /> Add member</button>
        <button type="button" className="button button-secondary" onClick={() => openSettle()}><ArrowRightLeft size={16} /> Settle up</button>
        <button type="button" className="button button-primary" onClick={openExpense} disabled={(members ?? []).length < 2}><Plus size={16} /> Shared expense</button>
      </div>}
    />

    <div className="stat-grid four">
      <StatCard label="Active members" value={(members ?? []).length} icon={<Users size={19} />} detail={`${(allMembers ?? []).length - (members ?? []).length} archived`} />
      <StatCard label="Shared this month" value={formatMoney(monthTotal, settings.baseCurrency)} icon={<Receipt size={19} />} detail={`${monthExpenses.length} shared expense(s)`} />
      <StatCard label="Open balance" value={formatMoney(openBalance, settings.baseCurrency)} icon={<Wallet size={19} />} detail={openBalance === 0 ? 'All settled up' : 'Combined amount owed'} />
      <StatCard label="Settlement suggestions" value={suggestions.length} icon={<HandCoins size={19} />} detail={suggestions.length === 0 ? 'No transfers needed' : 'Smallest set of transfers'} />
    </div>

    <div className="reports-grid household-top">
      <SectionCard title="Member balances" subtitle="Positive means they are owed; negative means they owe">
        {(members ?? []).length > 0 ? <div className="stack-list">
          {balances.map(entry => <div className="stack-row household-balance-row" key={entry.member.id}>
            <span className="member-avatar" style={{ background: entry.member.color }}>{entry.member.name.slice(0, 1).toUpperCase()}</span>
            <div><strong>{entry.member.name}</strong><small>Paid {formatMoney(entry.paidMinor, settings.baseCurrency)} · Share {formatMoney(entry.shareMinor, settings.baseCurrency)}</small></div>
            <strong className={entry.netMinor > 0 ? 'text-positive' : entry.netMinor < 0 ? 'text-negative' : 'muted'}>
              {entry.netMinor > 0 ? `Is owed ${formatMoney(entry.netMinor, settings.baseCurrency)}` : entry.netMinor < 0 ? `Owes ${formatMoney(-entry.netMinor, settings.baseCurrency)}` : 'Settled'}
            </strong>
            <button type="button" className="button button-ghost button-small" onClick={() => toggleMember(entry.member)}>Archive</button>
          </div>)}
        </div> : <EmptyState icon={<Users size={22} />} title="Add your household" text="Create at least two members to start splitting shared expenses." action={<button type="button" className="button button-primary" onClick={() => setMemberOpen(true)}><Plus size={16} /> Add member</button>} />}
      </SectionCard>

      <SectionCard title="Settle up" subtitle="Suggested transfers clear all balances with the fewest payments">
        {suggestions.length > 0 ? <div className="stack-list">{suggestions.map((suggestion, index) => <div className="stack-row" key={`${suggestion.from}-${suggestion.to}-${index}`}>
          <div><strong>{suggestion.fromName} → {suggestion.toName}</strong><small>Pays {suggestion.toName}</small></div>
          <strong>{formatMoney(suggestion.amountMinor, settings.baseCurrency)}</strong>
          <button type="button" className="button button-secondary button-small" onClick={() => openSettle(suggestion)}>Record</button>
        </div>)}</div> : <div className="household-settled"><HandCoins size={26} /><strong>Everything is settled</strong><p>New shared expenses will create suggestions here.</p></div>}
      </SectionCard>
    </div>

    <SectionCard title="Recent shared activity" subtitle="Shared expenses and settlements">
      {recent.length > 0 ? <div className="stack-list">
        {recent.map(entry => <div className="stack-row" key={`${entry.type}-${entry.id}`}>
          <span className={`activity-icon ${entry.type}`}>{entry.type === 'expense' ? <Receipt size={16} /> : <ArrowRightLeft size={16} />}</span>
          <div><strong>{entry.label}</strong><small>{formatDate(entry.date)} · {entry.detail}</small></div>
          <span>{formatMoney(entry.amountMinor, settings.baseCurrency)}</span>
          <button type="button" className="button button-ghost button-small" onClick={() => entry.type === 'expense' ? deleteExpense(entry.record as SharedExpense) : deleteSettlement(entry.id)}>Delete</button>
        </div>)}
      </div> : <EmptyState icon={<Receipt size={22} />} title="No shared expenses yet" text="Record a shared bill to start tracking balances." />}
    </SectionCard>

    <Modal open={memberOpen} onClose={() => setMemberOpen(false)} title="Add household member" footer={<><button type="button" className="button button-secondary" onClick={() => setMemberOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={addMember} disabled={!memberName.trim()}>Add member</button></>}>
      <label className="field"><span>Name</span><input value={memberName} onChange={event => setMemberName(event.target.value)} placeholder="e.g. Alex" autoFocus /></label>
      <label className="field"><span>Email (optional)</span><input type="email" value={memberEmail} onChange={event => setMemberEmail(event.target.value)} placeholder="alex@example.com" /></label>
      <fieldset className="field"><legend>Colour</legend><div className="color-options">{MEMBER_COLORS.map(color => <button key={color} type="button" className={`color-swatch ${memberColor === color ? 'selected' : ''}`} style={{ background: color }} aria-label={`Use colour ${color}`} aria-pressed={memberColor === color} onClick={() => setMemberColor(color)} />)}</div></fieldset>
    </Modal>

    <Modal open={expenseOpen} onClose={() => setExpenseOpen(false)} title="Shared expense" size="lg" footer={<><button type="button" className="button button-secondary" onClick={() => setExpenseOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={saveExpense}>Save shared expense</button></>}>
      {formError ? <div className="alert alert-danger" role="alert">{formError}</div> : null}
      <div className="form-grid two">
        <label className="field"><span>Date</span><input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label className="field"><span>Amount ({settings.baseCurrency})</span><input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="0,00" /></label>
      </div>
      <label className="field"><span>Description</span><input value={description} onChange={event => setDescription(event.target.value)} placeholder="e.g. Groceries, rent, dinner" /></label>
      <div className="form-grid two">
        <label className="field"><span>Paid by</span><select value={paidBy} onChange={event => setPaidBy(event.target.value)}><option value="">Choose member</option>{(members ?? []).map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
        <label className="field"><span>Category (optional)</span><select value={categoryId} onChange={event => setCategoryId(event.target.value)}><option value="">No category</option>{(categoryRows ?? []).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      </div>
      <fieldset className="field"><legend>Participants</legend><div className="checkbox-grid">{(members ?? []).map(member => <label className="checkbox-row" key={member.id}><input type="checkbox" checked={participantIds.includes(member.id)} onChange={() => toggleParticipant(member.id)} /><span>{member.name}</span></label>)}</div></fieldset>
      <fieldset className="field"><legend>Split</legend><div className="segmented">
        <button type="button" className={splitMode === 'equal' ? 'active' : ''} onClick={() => setSplitMode('equal')}>Equally</button>
        <button type="button" className={splitMode === 'custom' ? 'active' : ''} onClick={() => setSplitMode('custom')}>Custom amounts</button>
      </div></fieldset>
      {splitMode === 'custom' ? <div className="stack-list share-inputs">{participantIds.map(memberId => {
        const member = activeMemberMap.get(memberId);
        return <label className="field-inline" key={memberId}><span>{member?.name ?? 'Member'}</span><input inputMode="decimal" value={customShares[memberId] ?? ''} onChange={event => setCustomShares(current => ({ ...current, [memberId]: event.target.value }))} placeholder="0,00" /></label>;
      })}</div> : amount && participantIds.length > 0 && parseAmountToMinor(amount) ? <p className="field-hint">Each participant pays about {formatMoney(Math.round((parseAmountToMinor(amount) ?? 0) / participantIds.length), settings.baseCurrency)}.</p> : null}
      <p className="field-hint">Shared expenses are tracked separately and do not change personal transaction reports or budgets.</p>
    </Modal>

    <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title="Record settlement" footer={<><button type="button" className="button button-secondary" onClick={() => setSettleOpen(false)}>Cancel</button><button type="button" className="button button-primary" onClick={saveSettlement} disabled={!settleFrom || !settleTo || settleFrom === settleTo || !parseAmountToMinor(settleAmount)}>Save settlement</button></>}>
      <div className="form-grid two">
        <label className="field"><span>From</span><select value={settleFrom} onChange={event => setSettleFrom(event.target.value)}><option value="">Choose member</option>{(members ?? []).map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
        <label className="field"><span>To</span><select value={settleTo} onChange={event => setSettleTo(event.target.value)}><option value="">Choose member</option>{(members ?? []).map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
      </div>
      <div className="form-grid two">
        <label className="field"><span>Amount ({settings.baseCurrency})</span><input inputMode="decimal" value={settleAmount} onChange={event => setSettleAmount(event.target.value)} placeholder="0,00" /></label>
        <label className="field"><span>Date</span><input type="date" value={settleDate} onChange={event => setSettleDate(event.target.value)} /></label>
      </div>
      <label className="field"><span>Notes (optional)</span><input value={settleNotes} onChange={event => setSettleNotes(event.target.value)} placeholder="e.g. Bank transfer" /></label>
      <p className="field-hint">Settlements only update household balances and do not create income or expense transactions.</p>
    </Modal>
  </div>;
}
