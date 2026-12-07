import { db } from '../db/db';
import type {
  AuditAction,
  AuditEntry,
  ID,
  ISODate,
  Loan,
  Project,
  ProjectContribution,
  RecurringItem,
  StoredDocument,
  Transaction,
  TransactionSource,
  TransactionType,
  TrashEntity,
  TrashRecord,
} from '../types';
import { normalizeMerchant } from './categorize';
import { currentTime, nowTimestamp, todayISO } from './dates';
import { buildImportHash } from './duplicates';
import { frequencyStep, loanSchedule } from './finance';
import { toBaseMinor } from './money';

export interface TransactionDraft {
  id?: ID;
  type: TransactionType;
  date: ISODate;
  time?: string;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  accountId: ID;
  toAccountId?: ID;
  categoryId?: ID;
  projectId?: ID;
  merchant?: string;
  merchantRaw?: string;
  payer?: string;
  description: string;
  originalDateText?: string;
  documentLanguage?: string;
  notes?: string;
  tags?: string[];
  paymentMethod?: string;
  vatRate?: number;
  vatAmountMinor?: number;
  splits?: Transaction['splits'];
  items?: Transaction['items'];
  documentId?: ID;
  refundOfId?: ID;
  excludedFromReports?: boolean;
  cleared?: boolean;
  source?: TransactionSource;
  recurringId?: ID;
  loanId?: ID;
  installmentNumber?: number;
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildTransaction(draft: TransactionDraft, existing?: Transaction): Transaction {
  const now = nowTimestamp();
  const rate = draft.currency === 'EUR' ? 1 : draft.exchangeRate;
  const baseAmountMinor = toBaseMinor(draft.amountMinor, draft.currency, rate);
  const transaction: Transaction = {
    id: existing?.id ?? draft.id ?? uid(),
    type: draft.type,
    date: draft.date,
    time: draft.time ?? existing?.time ?? currentTime(),
    month: draft.date.slice(0, 7),
    amountMinor: Math.abs(draft.amountMinor),
    currency: draft.currency,
    exchangeRate: rate,
    baseAmountMinor,
    accountId: draft.accountId,
    toAccountId: draft.type === 'transfer' ? draft.toAccountId : undefined,
    categoryId: draft.type === 'transfer' ? undefined : draft.categoryId,
    projectId: draft.type === 'transfer' ? undefined : draft.projectId,
    merchant: draft.merchant?.trim() || undefined,
    merchantRaw: draft.merchantRaw?.trim() || undefined,
    payer: draft.type === 'income' ? draft.payer?.trim() || draft.merchant?.trim() || undefined : undefined,
    description: draft.description.trim(),
    originalDateText: draft.originalDateText,
    documentLanguage: draft.documentLanguage,
    notes: draft.notes?.trim() || undefined,
    tags: draft.tags ?? [],
    paymentMethod: draft.paymentMethod,
    vatRate: draft.vatRate,
    vatAmountMinor: draft.vatAmountMinor,
    splits: draft.type === 'expense' ? draft.splits : undefined,
    items: draft.items,
    documentId: draft.documentId,
    refundOfId: draft.type === 'refund' ? draft.refundOfId : undefined,
    excludedFromReports: Boolean(draft.excludedFromReports),
    cleared: draft.cleared ?? existing?.cleared ?? false,
    source: draft.source ?? existing?.source ?? 'manual',
    recurringId: draft.recurringId,
    loanId: draft.loanId,
    installmentNumber: draft.installmentNumber,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  transaction.importHash = buildImportHash({
    date: transaction.date,
    amountMinor: transaction.baseAmountMinor,
    description: transaction.description,
    merchant: transaction.merchant,
    type: transaction.type,
    accountId: transaction.accountId,
  });
  return transaction;
}

export function validateTransactionDraft(draft: TransactionDraft): string | null {
  if (!draft.description?.trim()) return 'Enter a description.';
  if (!(draft.amountMinor > 0)) return 'The amount must be greater than 0.';
  if (!draft.date) return 'Choose a date.';
  if (!draft.accountId) return 'Choose an account.';
  if (draft.type === 'transfer') {
    if (!draft.toAccountId) return 'Choose a destination account.';
    if (draft.toAccountId === draft.accountId) return 'Source and destination accounts must be different.';
  }
  if (draft.currency !== 'EUR' && !(draft.exchangeRate > 0)) {
    return 'Enter a valid exchange rate.';
  }
  if (draft.type === 'expense' && draft.splits && draft.splits.length > 0) {
    const sum = draft.splits.reduce((total, split) => total + split.amountMinor, 0);
    if (Math.abs(sum - draft.amountMinor) > 1) {
      return 'Split amounts must add up to the total.';
    }
    if (draft.splits.some((split) => !split.categoryId)) return 'Every split amount needs a category.';
  }
  return null;
}

async function rememberMerchantRule(transaction: Transaction): Promise<void> {
  if (!transaction.merchant || !transaction.categoryId) return;
  if (transaction.type !== 'expense') return;
  const normalizedName = normalizeMerchant(transaction.merchant);
  if (normalizedName.length < 3) return;
  const existing = await db.merchantRules.where('normalizedName').equals(normalizedName).first();
  await db.merchantRules.put({
    id: existing?.id ?? uid(),
    name: transaction.merchant.trim(),
    normalizedName,
    categoryId: transaction.categoryId,
    lastUsedAt: nowTimestamp(),
  });
}

export async function recordAudit(
  entity: AuditEntry['entity'],
  entityId: ID,
  action: AuditAction,
  summary: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await db.audit.add({
    id: uid(),
    entity,
    entityId,
    action,
    summary,
    before,
    after,
    createdAt: nowTimestamp(),
  });
}

export async function moveToTrash(
  entity: TrashEntity,
  entityId: ID,
  label: string,
  payload: unknown,
): Promise<TrashRecord> {
  const record: TrashRecord = {
    id: uid(),
    entity,
    entityId,
    label,
    payload,
    deletedAt: nowTimestamp(),
  };
  await db.trash.put(record);
  return record;
}

const TRASH_TABLES = {
  transaction: 'transactions',
  category: 'categories',
  budget: 'budgets',
  project: 'projects',
  contribution: 'contributions',
  recurring: 'recurring',
  loan: 'loans',
  document: 'documents',
  merchantRule: 'merchantRules',
  remittance: 'remittances',
  sharedExpense: 'sharedExpenses',
  scenario: 'scenarios',
} as const;

export async function restoreTrash(id: ID): Promise<TrashRecord | null> {
  const record = await db.trash.get(id);
  if (!record) return null;
  if (record.entity === 'transaction') {
    const payload = record.payload as {
      transaction: Transaction;
      documentId?: ID;
      refundIds?: ID[];
      loanInstallment?: { loanId: ID; number: number };
    };
    const table = TRASH_TABLES[record.entity];
    await db.table(table).put(payload.transaction);
    if (payload.documentId) {
      const document = await db.documents.get(payload.documentId);
      if (document && !document.transactionId) {
        await db.documents.update(document.id, { transactionId: payload.transaction.id });
      }
    }
    for (const refundId of payload.refundIds ?? []) {
      const refund = await db.transactions.get(refundId);
      if (refund && !refund.refundOfId) {
        await db.transactions.update(refund.id, { refundOfId: payload.transaction.id });
      }
    }
    if (payload.loanInstallment) {
      const loan = await db.loans.get(payload.loanInstallment.loanId);
      if (loan && !(loan.paidInstallments ?? []).includes(payload.loanInstallment.number)) {
        await db.loans.update(loan.id, {
          paidInstallments: [...(loan.paidInstallments ?? []), payload.loanInstallment.number].sort((a, b) => a - b),
        });
      }
    }
  } else if (record.entity === 'document') {
    const payload = record.payload as { document?: StoredDocument; transactionIds?: ID[] };
    const document = payload.document ?? record.payload as StoredDocument;
    await db.documents.put(document);
    for (const transactionId of payload.transactionIds ?? []) {
      const transaction = await db.transactions.get(transactionId);
      if (transaction && !transaction.documentId) await db.transactions.update(transaction.id, { documentId: document.id });
    }
  } else if (record.entity === 'loan') {
    const payload = record.payload as { loan?: Loan; transactionIds?: ID[] };
    const loan = payload.loan ?? record.payload as Loan;
    await db.loans.put(loan);
    for (const transactionId of payload.transactionIds ?? []) {
      const transaction = await db.transactions.get(transactionId);
      if (transaction && !transaction.loanId) await db.transactions.update(transaction.id, { loanId: loan.id });
    }
  } else if (record.entity === 'project') {
    const payload = record.payload as { project?: Project; contributions?: ProjectContribution[]; transactionIds?: ID[] };
    const project = payload.project ?? record.payload as Project;
    await db.projects.put(project);
    if (payload.contributions?.length) await db.contributions.bulkPut(payload.contributions);
    for (const transactionId of payload.transactionIds ?? []) {
      const transaction = await db.transactions.get(transactionId);
      if (transaction && !transaction.projectId) await db.transactions.update(transaction.id, { projectId: project.id });
    }
  } else {
    const payload = record.payload as { id?: ID };
    await db.table(TRASH_TABLES[record.entity]).put(payload);
  }
  await db.trash.delete(record.id);
  await recordAudit(record.entity === 'transaction' ? 'transaction' : 'trash', record.entityId, 'restore', `${record.entity} restored: ${record.label}`);
  return record;
}

export async function purgeTrash(ids?: ID[]): Promise<number> {
  if (ids && ids.length > 0) {
    await db.trash.bulkDelete(ids);
    return ids.length;
  }
  const count = await db.trash.count();
  await db.trash.clear();
  return count;
}

export async function purgeExpiredTrash(retentionDays: number): Promise<number> {
  const cutoff = Date.now() - Math.max(1, retentionDays) * 86_400_000;
  const expired = await db.trash.filter((record) => new Date(record.deletedAt).getTime() < cutoff).toArray();
  if (expired.length > 0) await db.trash.bulkDelete(expired.map((record) => record.id));
  return expired.length;
}

export async function saveTransaction(draft: TransactionDraft, existingId?: ID): Promise<Transaction> {
  const validation = validateTransactionDraft(draft);
  if (validation) throw new Error(validation);
  const existing = existingId ? await db.transactions.get(existingId) : undefined;
  const transaction = buildTransaction(draft, existing);
  await db.transactions.put(transaction);
  await rememberMerchantRule(transaction);
  await recordAudit(
    'transaction',
    transaction.id,
    existing ? 'update' : 'create',
    `${existing ? 'Updated' : 'Added'} ${transaction.description} (${transaction.currency} ${(transaction.amountMinor / 100).toFixed(2)})`,
    existing,
    transaction,
  );
  return transaction;
}

export async function duplicateTransaction(id: ID): Promise<Transaction | null> {
  const source = await db.transactions.get(id);
  if (!source) return null;
  const now = nowTimestamp();
  const copy: Transaction = {
    ...source,
    id: uid(),
    date: todayISO(),
    time: currentTime(),
    month: todayISO().slice(0, 7),
    createdAt: now,
    updatedAt: now,
    source: 'manual',
    recurringId: undefined,
    loanId: undefined,
    installmentNumber: undefined,
    documentId: undefined,
  };
  await db.transactions.add(copy);
  await recordAudit('transaction', copy.id, 'create', `Duplicated ${copy.description}`);
  return copy;
}

export async function deleteTransactionCascade(id: ID): Promise<void> {
  const transaction = await db.transactions.get(id);
  if (!transaction) return;
  const linkedRefunds = await db.transactions.where('refundOfId').equals(id).toArray();
  const loanInstallment = transaction.loanId && transaction.installmentNumber
    ? { loanId: transaction.loanId, number: transaction.installmentNumber }
    : undefined;
  await db.transaction('rw', [db.transactions, db.documents, db.loans, db.trash, db.audit], async () => {
    if (transaction.documentId) {
      const document = await db.documents.get(transaction.documentId);
      if (document && document.transactionId === id) {
        await db.documents.update(document.id, { transactionId: undefined });
      }
    }
    for (const refund of linkedRefunds) {
      await db.transactions.update(refund.id, { refundOfId: undefined });
    }
    if (transaction.loanId && transaction.installmentNumber) {
      const loan = await db.loans.get(transaction.loanId);
      if (loan) {
        await db.loans.update(loan.id, {
          paidInstallments: (loan.paidInstallments ?? []).filter((number) => number !== transaction.installmentNumber),
        });
      }
    }
    await db.transactions.delete(id);
    await moveToTrash('transaction', id, transaction.description || 'Transaction', {
      transaction,
      documentId: transaction.documentId,
      refundIds: linkedRefunds.map((refund) => refund.id),
      loanInstallment,
    });
    await recordAudit('transaction', id, 'delete', `Moved to trash: ${transaction.description}`);
  });
}

export async function recordRecurringPayment(
  item: RecurringItem,
  options: { date?: ISODate; amountMinor?: number } = {},
): Promise<Transaction> {
  const paymentDate = options.date ?? todayISO();
  const amount = options.amountMinor ?? item.amountMinor;
  let rate = item.exchangeRate;
  if (item.currency !== 'EUR') {
    const storedRate = await db.rates.get(item.currency);
    if (storedRate?.rate) rate = storedRate.rate;
  }
  const transaction = buildTransaction({
    type: item.kind === 'income' ? 'income' : 'expense',
    date: paymentDate,
    amountMinor: amount,
    currency: item.currency,
    exchangeRate: rate,
    accountId: item.accountId,
    categoryId: item.categoryId,
    merchant: item.merchant || item.name,
    description: item.name,
    notes: `Recurring payment — scheduled for ${item.nextDueDate}`,
    paymentMethod: item.paymentMethod,
    source: 'recurring',
    recurringId: item.id,
  });
  await db.transaction('rw', [db.transactions, db.recurring, db.audit], async () => {
    await db.transactions.put(transaction);
    await db.recurring.update(item.id, {
      nextDueDate: frequencyStep(item.nextDueDate, item.frequency, item.interval),
      lastPaidDate: paymentDate,
      lastTransactionId: transaction.id,
      updatedAt: nowTimestamp(),
    });
    await recordAudit('transaction', transaction.id, 'create', `Posted recurring payment: ${item.name}`);
  });
  return transaction;
}

export async function skipRecurringOccurrence(item: RecurringItem): Promise<void> {
  const skipped = item.nextDueDate;
  await db.recurring.update(item.id, {
    nextDueDate: frequencyStep(item.nextDueDate, item.frequency, item.interval),
    skippedDates: [...(item.skippedDates ?? []), skipped].slice(-24),
    updatedAt: nowTimestamp(),
  });
}

export async function snoozeRecurring(item: RecurringItem, until: ISODate): Promise<void> {
  await db.recurring.update(item.id, {
    snoozedUntil: until,
    updatedAt: nowTimestamp(),
  });
}

export async function recordLoanPayment(
  loan: Loan,
  installmentNumber: number,
  date: ISODate = todayISO(),
): Promise<Transaction> {
  const currentLoan = (await db.loans.get(loan.id)) ?? loan;
  const schedule = loanSchedule(currentLoan);
  const entry = schedule.find((item) => item.number === installmentNumber);
  if (!entry) throw new Error('This installment is not part of the amortization schedule.');
  const alreadyPaid = (currentLoan.paidInstallments ?? []).includes(installmentNumber);
  if (alreadyPaid) throw new Error('This installment is already marked as paid.');
  const transaction = buildTransaction({
    type: 'expense',
    date,
    amountMinor: entry.paymentMinor,
    currency: 'EUR',
    exchangeRate: 1,
    accountId: currentLoan.accountId,
    categoryId: currentLoan.categoryId,
    merchant: currentLoan.lender || currentLoan.name,
    description: `${currentLoan.name} — installment ${entry.number}/${currentLoan.termMonths}`,
    notes: `Interest ${(entry.interestMinor / 100).toFixed(2)} €, principal ${(entry.principalMinor / 100).toFixed(2)} €`,
    source: 'loan',
    loanId: currentLoan.id,
    installmentNumber,
  });
  await db.transaction('rw', [db.transactions, db.loans, db.audit], async () => {
    await db.transactions.put(transaction);
    await db.loans.update(currentLoan.id, {
      paidInstallments: [...(currentLoan.paidInstallments ?? []), installmentNumber].sort((a, b) => a - b),
      updatedAt: nowTimestamp(),
    });
    await recordAudit('transaction', transaction.id, 'create', `Posted ${currentLoan.name} installment ${installmentNumber}`);
  });
  return transaction;
}

export async function autoPostDueRecurring(): Promise<number> {
  const settings = await db.settings.get('app');
  if (!settings?.autoPostRecurring) return 0;
  const today = todayISO();
  const items = await db.recurring.filter((item) => item.active && item.autoPost).toArray();
  let posted = 0;
  for (const item of items) {
    let guard = 0;
    while (item.nextDueDate <= today && guard < 3 && (!item.endDate || item.nextDueDate <= item.endDate)) {
      const current = await db.recurring.get(item.id);
      if (!current || !current.active || current.nextDueDate > today) break;
      await recordRecurringPayment(current, { date: current.nextDueDate });
      posted += 1;
      guard += 1;
    }
  }
  return posted;
}

export async function saveDocument(document: Omit<StoredDocument, 'id' | 'createdAt'> & { id?: string }): Promise<StoredDocument> {
  const record: StoredDocument = {
    ...document,
    id: document.id ?? uid(),
    createdAt: nowTimestamp(),
  };
  await db.documents.put(record);
  return record;
}

export async function deleteDocument(id: ID): Promise<void> {
  await db.transaction('rw', [db.documents, db.transactions, db.trash], async () => {
    const document = await db.documents.get(id);
    if (!document) return;
    const transactions = await db.transactions.where('documentId').equals(id).toArray();
    await moveToTrash('document', id, document.name, { document, transactionIds: transactions.map((transaction) => transaction.id) });
    for (const transaction of transactions) {
      await db.transactions.update(transaction.id, { documentId: undefined });
    }
    await db.documents.delete(id);
  });
  await recordAudit('trash', id, 'delete', 'Document moved to trash');
}

export async function saveSettingsPatch(patch: Partial<Omit<import('../types').AppSettings, 'id'>>): Promise<void> {
  const current = await db.settings.get('app');
  if (!current) return;
  await db.settings.put({ ...current, ...patch, updatedAt: nowTimestamp() });
}
