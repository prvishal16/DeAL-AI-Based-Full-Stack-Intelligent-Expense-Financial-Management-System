import type { ISODate, Transaction, TransactionType } from '../types';
import { normalizeText } from './categorize';
import { diffDays } from './dates';

export interface DuplicateCandidate {
  date: ISODate;
  amountMinor: number;
  description: string;
  merchant?: string;
  type: TransactionType;
  accountId?: string;
  importHash?: string;
}

export interface DuplicateMatch {
  transaction: Transaction;
  level: 'exact' | 'likely' | 'possible';
  reason: string;
}

const STOPWORDS = new Set([
  'und', 'der', 'die', 'das', 'von', 'bei', 'mit', 'fur', 'fuer', 'the', 'and', 'payment', 'zahlung',
  'kartenzahlung', 'lastschrift', 'uberweisung', 'ueberweisung', 'gutschrift', 'pos', 'visa', 'mastercard',
]);

export function hashString(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function reportType(transaction: Pick<Transaction, 'type'>): TransactionType {
  if (transaction.type === 'refund') return 'income';
  return transaction.type;
}

export function buildImportHash(candidate: DuplicateCandidate): string {
  const normalized = normalizeText(`${candidate.merchant ?? ''} ${candidate.description}`)
    .split(' ')
    .filter((token) => token.length > 2 && !STOPWORDS.has(token))
    .sort()
    .join(' ');
  return hashString(
    [
      reportType(candidate),
      candidate.date,
      Math.abs(candidate.amountMinor),
      (candidate.accountId ?? '').trim(),
      normalized,
    ].join('|'),
  );
}

export function similarity(a: string, b: string): number {
  const tokensA = normalizeText(a).split(' ').filter((token) => token.length > 2 && !STOPWORDS.has(token));
  const tokensB = normalizeText(b).split(' ').filter((token) => token.length > 2 && !STOPWORDS.has(token));
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let shared = 0;
  for (const token of setA) {
    if ([...setB].some((other) => other === token || other.includes(token) || token.includes(other))) {
      shared += 1;
    }
  }
  if (shared === 0) {
    const normalizedA = tokensA.join(' ');
    const normalizedB = tokensB.join(' ');
    if (normalizedA.includes(normalizedB) || normalizedB.includes(normalizedA)) return 0.8;
    return 0;
  }
  return shared / Math.max(setA.size, setB.size);
}

function textOf(transaction: Transaction | DuplicateCandidate): string {
  return `${transaction.merchant ?? ''} ${transaction.description}`;
}

export function findDuplicate(
  candidate: DuplicateCandidate,
  existing: Transaction[],
  options: { dateToleranceDays?: number; amountToleranceMinor?: number; includeExcluded?: boolean } = {},
): DuplicateMatch | null {
  const dateTolerance = options.dateToleranceDays ?? 3;
  const amountTolerance = options.amountToleranceMinor ?? 1;
  const expectedType = reportType(candidate);
  const expectedHash = candidate.importHash ?? buildImportHash(candidate);
  let best: DuplicateMatch | null = null;
  for (const transaction of existing) {
    if (!options.includeExcluded && transaction.excludedFromReports) continue;
    if (reportType(transaction) !== expectedType) continue;
    if (candidate.accountId && transaction.accountId !== candidate.accountId) continue;
    const amountDifference = Math.abs(transaction.baseAmountMinor - candidate.amountMinor);
    if (amountDifference > Math.max(amountTolerance, candidate.amountMinor * 0.02)) continue;
    const dayDifference = Math.abs(diffDays(transaction.date, candidate.date));
    if (dayDifference > dateTolerance) continue;
    const textSimilarity = similarity(textOf(candidate), textOf(transaction));
    const hashMatch =
      transaction.importHash === expectedHash ||
      (transaction.date === candidate.date &&
        Math.abs(transaction.baseAmountMinor - candidate.amountMinor) <= amountTolerance &&
        normalizeText(transaction.description) === normalizeText(candidate.description));
    let level: DuplicateMatch['level'] | null = null;
    let reason = '';
    if (hashMatch || (dayDifference === 0 && amountDifference === 0 && textSimilarity >= 0.7)) {
      level = 'exact';
      reason = 'Same amount, same date and same merchant';
    } else if (amountDifference === 0 && dayDifference <= 1 && textSimilarity >= 0.3) {
      level = 'likely';
      reason = 'Amount and date match almost exactly';
    } else if (amountDifference === 0 && textSimilarity >= 0.3) {
      level = 'likely';
      reason = `Same amount, date differs by ${dayDifference} day(s)`;
    } else if (textSimilarity >= 0.4 && dayDifference <= 1) {
      level = 'possible';
      reason = 'Similar merchant, date differs slightly';
    }
    if (!level) continue;
    if (
      !best ||
      (level === 'exact' && best.level !== 'exact') ||
      (level === best.level && dayDifference < Math.abs(diffDays(best.transaction.date, candidate.date)))
    ) {
      best = { transaction, level, reason };
    }
  }
  return best;
}

export interface ImportRowLike {
  date: ISODate;
  amountMinor: number;
  description: string;
  merchant?: string;
  direction: 'debit' | 'credit';
  accountId: string;
}

export function findDuplicatesForImport(
  rows: ImportRowLike[],
  existing: Transaction[],
): (DuplicateMatch | null)[] {
  return rows.map((row) =>
    findDuplicate(
      {
        date: row.date,
        amountMinor: row.amountMinor,
        description: row.description,
        merchant: row.merchant,
        type: row.direction === 'debit' ? 'expense' : 'income',
        accountId: row.accountId,
      },
      existing,
      { dateToleranceDays: 3, amountToleranceMinor: 1 },
    ),
  );
}

export function receiptDuplicate(
  amountMinor: number,
  date: ISODate,
  merchant: string,
  existing: Transaction[],
): DuplicateMatch | null {
  return findDuplicate(
    {
      date,
      amountMinor,
      description: merchant,
      merchant,
      type: 'expense',
    },
    existing,
    { dateToleranceDays: 2, amountToleranceMinor: 2 },
  );
}
