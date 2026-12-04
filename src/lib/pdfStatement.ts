import type { ISODate } from '../types';
import { isLikelyIncome, isLikelyTransfer, normalizeText } from './categorize';
import { isValidISODate } from './dates';
import { parseAmountToMinor } from './money';

export interface StatementRow {
  date: ISODate;
  description: string;
  amountMinor: number;
  direction: 'debit' | 'credit';
  balanceMinor?: number;
  transferLikely: boolean;
  raw: string;
}

export interface ParsedStatement {
  rows: StatementRow[];
  openingBalanceMinor?: number;
  closingBalanceMinor?: number;
  debitTotalMinor: number;
  creditTotalMinor: number;
  netMinor: number;
  iban?: string;
  fromDate?: ISODate;
  toDate?: ISODate;
  warnings: string[];
  usedBalanceInference: boolean;
}

interface RawRow {
  date: ISODate;
  description: string;
  amountMinor: number;
  signHint: 'debit' | 'credit' | 'none';
  balanceMinor?: number;
  raw: string;
}

const AMOUNT_RE = /(?<![\d,.])([+-]?)\s?((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})(-?)(?![\d,.])/g;
const SUMMARY_RE = /\b(anfangssaldo|anfangskontostand|anfanglicher\s+kontostand|anfänglicher\s+kontostand|alter\s+kontostand|kontostand\s+(?:am|per)|endsaldo|schlusssaldo|neuer\s+kontostand|endkontostand|saldo\s+nach\s+buchungen|kontostand)\b/i;
const DATE_AT_START_RE = /^\s*(\d{1,2})\.(\d{1,2})\.((?:\d{2,4}))?\s*(?:\.\s*)?/;

function cleanLine(line: string): string {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/[|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAmountMatch(sign: string, number: string, trailingMinus: string): { amountMinor: number; signHint: 'debit' | 'credit' | 'none' } {
  const parsed = parseAmountToMinor(number);
  if (parsed === null) return { amountMinor: 0, signHint: 'none' };
  const amount = Math.abs(parsed);
  const hint = sign.trim() === '-' || trailingMinus === '-' ? 'debit' : sign.trim() === '+' ? 'credit' : 'none';
  return { amountMinor: amount, signHint: hint };
}

function amountsIn(line: string): { amountMinor: number; signHint: 'debit' | 'credit' | 'none' }[] {
  const results: { amountMinor: number; signHint: 'debit' | 'credit' | 'none' }[] = [];
  AMOUNT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AMOUNT_RE.exec(line)) !== null) {
    const parsed = parseAmountMatch(match[1] ?? '', match[2] ?? '', match[3] ?? '');
    if (parsed.amountMinor > 0) results.push(parsed);
  }
  return results;
}

function firstAndLastAmounts(line: string): (number | undefined)[] {
  const matches = amountsIn(line);
  return matches.map((match) => match.amountMinor);
}

function parseStatementDate(line: string, fallbackYear: number): { date: ISODate; rest: string } | null {
  let working = line;
  let firstDate: ISODate | null = null;
  for (let guard = 0; guard < 3; guard += 1) {
    const match = working.match(DATE_AT_START_RE);
    if (!match) break;
    const day = Number(match[1]);
    const month = Number(match[2]);
    let year = match[3] ? Number(match[3]) : fallbackYear;
    if (year < 100) year += 2000;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!isValidISODate(iso)) return null;
    if (!firstDate) firstDate = iso;
    working = working.slice(match[0].length).trim();
    if (match[0].length <= 2) break;
  }
  if (!firstDate) return null;
  return { date: firstDate, rest: working };
}

function stripAmounts(text: string): string {
  AMOUNT_RE.lastIndex = 0;
  return text.replace(AMOUNT_RE, ' ').replace(/\s+/g, ' ').trim();
}

function summaryBalances(lines: string[]): { opening?: number; closing?: number } {
  let opening: number | undefined;
  let closing: number | undefined;
  const generic: number[] = [];
  for (const line of lines) {
    if (!SUMMARY_RE.test(line)) continue;
    const amounts = firstAndLastAmounts(line);
    if (amounts.length === 0) continue;
    const value = amounts[amounts.length - 1] ?? 0;
    const explicitOpening = /\b(anfangssaldo|anfangskontostand|anfänglicher|anfanglicher|alter\s+kontostand)\b/i.test(line);
    const explicitClosing = /\b(endsaldo|schlusssaldo|neuer\s+kontostand|endkontostand|saldo\s+nach\s+buchungen)\b/i.test(line);
    if (explicitOpening && opening === undefined) opening = value;
    else if (explicitClosing) closing = value;
    else if (/\bkontostand\b/i.test(line)) generic.push(value);
  }
  if (opening === undefined && generic.length > 0) opening = generic[0];
  if (closing === undefined && generic.length > 1) closing = generic[generic.length - 1];
  if (closing === undefined && generic.length === 1) closing = generic[0];
  return { opening, closing };
}

function isSummaryOnlyLine(line: string): boolean {
  if (!SUMMARY_RE.test(line)) return false;
  if (/\b(überweisung|ueberweisung|kartenzahlung|lastschrift|gutschrift|zahlung|rechnung|miete|gehalt|umbuchung|ubertrag|übertrag)\b/i.test(line)) {
    return false;
  }
  return true;
}

function extractIban(text: string): string | undefined {
  const match = text.replace(/\s+/g, ' ').match(/\b(DE\d{2}(?:\s?\d{4}){4}\s?\d{2})\b/);
  return match ? match[1].replace(/\s/g, '') : undefined;
}

function initialDirection(row: RawRow): 'debit' | 'credit' {
  if (row.signHint !== 'none') return row.signHint;
  if (isLikelyIncome(row.description)) return 'credit';
  return 'debit';
}

function finalizeDirections(rows: RawRow[], opening?: number): { rows: StatementRow[]; usedBalanceInference: boolean; opening?: number; closing?: number } {
  let usedBalanceInference = false;
  let openingBalance = opening;
  let running: number | undefined = openingBalance;

  if (rows.length > 0 && rows[0].balanceMinor !== undefined) {
    const firstDirection = initialDirection(rows[0]);
    if (running === undefined) {
      openingBalance = firstDirection === 'credit'
        ? rows[0].balanceMinor - rows[0].amountMinor
        : rows[0].balanceMinor + rows[0].amountMinor;
      running = openingBalance;
    }
  }

  const result: StatementRow[] = [];
  for (const row of rows) {
    let direction = initialDirection(row);
    if (row.balanceMinor !== undefined) {
      if (running !== undefined) {
        const delta = row.balanceMinor - running;
        const tolerance = Math.max(2, Math.round(row.amountMinor * 0.015));
        if (Math.abs(Math.abs(delta) - row.amountMinor) <= tolerance && delta !== 0) {
          direction = delta > 0 ? 'credit' : 'debit';
          usedBalanceInference = true;
        }
      }
      running = row.balanceMinor;
    } else if (running !== undefined) {
      running += direction === 'credit' ? row.amountMinor : -row.amountMinor;
    }
    result.push({
      date: row.date,
      description: row.description,
      amountMinor: row.amountMinor,
      direction,
      balanceMinor: row.balanceMinor,
      transferLikely: isLikelyTransfer(`${row.description} ${row.raw}`),
      raw: row.raw,
    });
  }
  const closing = result.length > 0 && result[result.length - 1].balanceMinor !== undefined
    ? result[result.length - 1].balanceMinor
    : running;
  return { rows: result, usedBalanceInference, opening: openingBalance, closing };
}

export function parseStatementText(
  text: string,
  options: { fallbackYear?: number } = {},
): ParsedStatement {
  const fallbackYear = options.fallbackYear ?? new Date().getFullYear();
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const warnings: string[] = [];
  const balances = summaryBalances(lines);
  const rawRows: RawRow[] = [];

  let pending: { date: ISODate; parts: string[]; raw: string } | null = null;

  for (const line of lines) {
    if (isSummaryOnlyLine(line)) {
      pending = null;
      continue;
    }
    const dated = parseStatementDate(line, fallbackYear);
    if (dated) {
      const amounts = firstAndLastAmounts(dated.rest);
      if (amounts.length === 0) {
        pending = { date: dated.date, parts: [stripAmounts(dated.rest)], raw: line };
        continue;
      }
      const description = stripAmounts(dated.rest)
        .replace(/^(soll|haben)\b/i, '')
        .trim();
      const amountValues = amountsIn(dated.rest);
      const amount = amountValues[0];
      const balanceMinor = amounts.length >= 2 ? amounts[amounts.length - 1] : undefined;
      if (description.length >= 1) {
        rawRows.push({
          date: dated.date,
          description,
          amountMinor: amount.amountMinor,
          signHint: amount.signHint,
          balanceMinor,
          raw: line,
        });
      }
      pending = null;
      continue;
    }
    if (amountsIn(line).length > 0) {
      if (pending) {
        const amountValues = amountsIn(line);
        const amount = amountValues[0];
        const description = [pending.parts.join(' '), stripAmounts(line)]
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (description.length >= 1) {
          rawRows.push({
            date: pending.date,
            description,
            amountMinor: amount.amountMinor,
            signHint: amount.signHint,
            balanceMinor: finalBalanceOf(line),
            raw: `${pending.raw} ${line}`,
          });
        }
        pending = null;
      }
      continue;
    }
    if (pending) {
      if (line.length < 120) {
        pending.parts.push(line);
        pending.raw += ` ${line}`;
      } else {
        pending = null;
      }
    }
  }

  const directions = finalizeDirections(rawRows, balances.opening);
  const rows = directions.rows;
  if (rows.length === 0) warnings.push('No transactions were detected. Is this a text-based PDF rather than a scan?');
  if (balances.opening === undefined) warnings.push('Opening balance not found. Enter it manually to reconcile the statement.');
  if (balances.closing === undefined) warnings.push('Closing balance not found. Enter it manually to reconcile the statement.');
  if (directions.usedBalanceInference) warnings.push('Debit/credit direction was inferred from running balances. Please spot-check the imported rows.');
  const missingBalance = rows.some((row) => row.balanceMinor === undefined);
  if (missingBalance) warnings.push('Some rows do not include a running balance; direction was inferred from signs and keywords.');

  const debitTotalMinor = rows.filter((row) => row.direction === 'debit').reduce((sum, row) => sum + row.amountMinor, 0);
  const creditTotalMinor = rows.filter((row) => row.direction === 'credit').reduce((sum, row) => sum + row.amountMinor, 0);
  const dates = rows.map((row) => row.date).sort();

  return {
    rows,
    openingBalanceMinor: directions.opening ?? balances.opening,
    closingBalanceMinor: balances.closing ?? directions.closing,
    debitTotalMinor,
    creditTotalMinor,
    netMinor: creditTotalMinor - debitTotalMinor,
    iban: extractIban(text),
    fromDate: dates[0],
    toDate: dates[dates.length - 1],
    warnings,
    usedBalanceInference: directions.usedBalanceInference,
  };
}

function finalBalanceOf(line: string): number | undefined {
  const amounts = firstAndLastAmounts(line);
  return amounts.length >= 2 ? amounts[amounts.length - 1] : undefined;
}

export function reconciliationDifference(
  openingMinor: number | undefined,
  closingMinor: number | undefined,
  rows: StatementRow[],
): number | null {
  if (openingMinor === undefined || closingMinor === undefined) return null;
  const credits = rows.filter((row) => row.direction === 'credit').reduce((sum, row) => sum + row.amountMinor, 0);
  const debits = rows.filter((row) => row.direction === 'debit').reduce((sum, row) => sum + row.amountMinor, 0);
  const expected = openingMinor + credits - debits;
  return closingMinor - expected;
}

export function guessStatementYear(text: string, fallback = new Date().getFullYear()): number {
  const yearMatch = text.match(/\b(20\d{2})\b/);
  return yearMatch ? Number(yearMatch[1]) : fallback;
}

export function statementSearchText(statement: ParsedStatement): string {
  return normalizeText(
    [statement.iban ?? '', ...statement.rows.map((row) => row.description), ...statement.warnings].join(' '),
  );
}
