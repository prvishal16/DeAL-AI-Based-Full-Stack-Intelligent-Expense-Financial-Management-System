import type { ISODate } from '../types';
import type { ParsedStatement, StatementRow } from './pdfStatement';
import { isLikelyTransfer } from './categorize';
import { germanToISO, isValidISODate } from './dates';
import { parseAmountDetailed, parseAmountToMinor } from './money';

export interface CsvStatementResult extends ParsedStatement {
  delimiter: string;
  headers: string[];
  ambiguousAmountCount: number;
}

function emptyResult(
  warning: string,
  delimiter: string,
  headers: string[] = [],
): CsvStatementResult {
  return {
    rows: [],
    debitTotalMinor: 0,
    creditTotalMinor: 0,
    netMinor: 0,
    warnings: [warning],
    delimiter,
    headers,
    usedBalanceInference: false,
    ambiguousAmountCount: 0,
  };
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 12).join('\n');
  const candidates = [';', '\t', ',', '|'];
  let best = ';';
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = sample.split(candidate).length - 1;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (char === '\n') {
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

function normalizeHeader(value: string): string {
  return value
    .toLocaleLowerCase('en')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const DATE_HEADERS = /^(datum|buchungstag|buchungsdatum|valuta|wertstellung|date|booking date)$/;
const AMOUNT_HEADERS = /^(betrag|betrag eur|umsatz|umsatz eur|amount|amount eur|wert)$/;
const DEBIT_HEADERS = /^(soll|debit|ausgang|ausgaben)$/;
const CREDIT_HEADERS = /^(haben|credit|eingang|einnahmen)$/;
const BALANCE_HEADERS = /^(kontostand|saldo|balance|kontostand eur|saldo eur)$/;
const DESCRIPTION_HEADERS = /(verwendungszweck|beschreibung|buchungstext|auftraggeber|empfanger|empfaenger|name|description|memo|text|zweck)/;
const CURRENCY_HEADERS = /^(wahrung|waehrung|currency)$/;

function parseDateCell(
  value: string,
  fallbackYear: number,
  dateFormat: 'auto' | 'dmy' | 'mdy' | 'ymd' = 'auto',
): ISODate | null {
  const trimmed = value.trim();
  if (dateFormat === 'ymd' && isValidISODate(trimmed.slice(0, 10))) return trimmed.slice(0, 10);
  if (dateFormat === 'dmy') {
    const german = germanToISO(trimmed, fallbackYear);
    if (german) return german;
  }
  if (dateFormat === 'mdy') {
    const match = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
    if (match) {
      const year = match[3].length === 2 ? fallbackYear - Math.floor(fallbackYear / 100) * 100 + 2000 : Number(match[3]);
      const iso = `${year}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
      if (isValidISODate(iso)) return iso;
    }
  }
  if (isValidISODate(trimmed.slice(0, 10))) return trimmed.slice(0, 10);
  const german = germanToISO(trimmed, fallbackYear);
  if (german) return german;
  const compact = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const iso = `${compact[1]}-${compact[2]}-${compact[3]}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

function amountFromCell(
  value: string,
  amountFormat: 'auto' | 'decimal' | 'grouping' = 'auto',
): { amountMinor?: number; negative: boolean; ambiguous: boolean } {
  if (!value.trim()) return { negative: false, ambiguous: false };
  const negative = /-\s*$/.test(value.trim()) || /^\s*-/.test(value);
  const detailed = parseAmountDetailed(value);
  const ambiguous = Boolean(detailed?.ambiguous);
  const parsed = amountFormat === 'decimal' || amountFormat === 'grouping'
    ? parseAmountToMinor(value, amountFormat)
    : parseAmountToMinor(value);
  return { amountMinor: parsed === null ? undefined : Math.abs(parsed), negative, ambiguous };
}

export function parseCsvStatement(
  text: string,
  options: {
    fallbackYear?: number;
    amountFormat?: 'auto' | 'decimal' | 'grouping';
    dateFormat?: 'auto' | 'dmy' | 'mdy' | 'ymd';
  } = {},
): CsvStatementResult {
  const fallbackYear = options.fallbackYear ?? new Date().getFullYear();
  const amountFormat = options.amountFormat ?? 'auto';
  const dateFormat = options.dateFormat ?? 'auto';
  let ambiguousAmountCount = 0;
  const warnings: string[] = [];
  const cleanText = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(cleanText);
  const table = parseDelimited(cleanText, delimiter);
  if (table.length === 0) {
    return emptyResult('The CSV file is empty.', delimiter);
  }
  let headerIndex = table.findIndex((row) => {
    const normalized = row.map(normalizeHeader);
    return normalized.some((value) => DATE_HEADERS.test(value)) && normalized.some((value) => AMOUNT_HEADERS.test(value) || DEBIT_HEADERS.test(value) || CREDIT_HEADERS.test(value));
  });
  if (headerIndex < 0) {
    headerIndex = table.findIndex((row) => {
      const normalized = row.map(normalizeHeader);
      return normalized.some((value) => DATE_HEADERS.test(value));
    });
  }
  if (headerIndex < 0) {
    return emptyResult(
      'No header row with a date and amount was found. Export the statement as a CSV file with a header row.',
      delimiter,
    );
  }
  const headers = table[headerIndex];
  const normalizedHeaders = headers.map(normalizeHeader);
  const findIndex = (pattern: RegExp) => normalizedHeaders.findIndex((value) => pattern.test(value));
  const dateIndex = findIndex(DATE_HEADERS);
  const amountIndex = findIndex(AMOUNT_HEADERS);
  const debitIndex = findIndex(DEBIT_HEADERS);
  const creditIndex = findIndex(CREDIT_HEADERS);
  const balanceIndex = findIndex(BALANCE_HEADERS);
  const currencyIndex = findIndex(CURRENCY_HEADERS);
  const descriptionIndexes = normalizedHeaders
    .map((value, index) => (DESCRIPTION_HEADERS.test(value) ? index : -1))
    .filter((index) => index >= 0)
    .sort((a, b) => (a === findIndex(/verwendungszweck|description|memo|text/) ? -1 : b === findIndex(/verwendungszweck|description|memo|text/) ? 1 : a - b));
  if (dateIndex < 0) {
    return emptyResult('The "Date" column is missing.', delimiter, headers);
  }
  if (amountIndex < 0 && debitIndex < 0 && creditIndex < 0) {
    return emptyResult('The "Amount" column (or debit/credit columns) is missing.', delimiter, headers);
  }

  const rows: StatementRow[] = [];
  const rawBalances: { rowIndex: number; balanceMinor: number; direction: 'debit' | 'credit' }[] = [];
  for (let index = headerIndex + 1; index < table.length; index += 1) {
    const cells = table[index];
    if (cells.every((cell) => !cell)) continue;
    const date = parseDateCell(cells[dateIndex] ?? '', fallbackYear, dateFormat);
    if (!date) continue;
    let amountMinor: number | undefined;
    let direction: 'debit' | 'credit' = 'debit';
    if (debitIndex >= 0 || creditIndex >= 0) {
      const debit = debitIndex >= 0 ? amountFromCell(cells[debitIndex] ?? '', amountFormat) : { negative: false, ambiguous: false };
      const credit = creditIndex >= 0 ? amountFromCell(cells[creditIndex] ?? '', amountFormat) : { negative: false, ambiguous: false };
      if (debit.amountMinor !== undefined && debit.amountMinor > 0) {
        amountMinor = debit.amountMinor;
        direction = 'debit';
        if (debit.ambiguous) ambiguousAmountCount += 1;
      } else if (credit.amountMinor !== undefined && credit.amountMinor > 0) {
        amountMinor = credit.amountMinor;
        direction = 'credit';
        if (credit.ambiguous) ambiguousAmountCount += 1;
      }
    } else {
      const parsed = amountFromCell(cells[amountIndex] ?? '', amountFormat);
      amountMinor = parsed.amountMinor;
      direction = parsed.negative ? 'debit' : 'credit';
      if (parsed.ambiguous) ambiguousAmountCount += 1;
    }
    if (!amountMinor || amountMinor === 0) continue;
    const currency = currencyIndex >= 0 ? (cells[currencyIndex] ?? '').toUpperCase() : '';
    if (currency && currency !== 'EUR' && currency !== 'EURO') {
      warnings.push(`Row ${index + 1}: ${currency} is not converted automatically and will be imported as EUR.`);
    }
    const descriptionParts = descriptionIndexes
      .map((descriptionIndex) => cells[descriptionIndex] ?? '')
      .filter((value, partIndex, list) => value && list.indexOf(value) === partIndex);
    const description = (descriptionParts.join(' · ') || cells.filter((_cell, cellIndex) => cellIndex !== dateIndex && cellIndex !== amountIndex && cellIndex !== balanceIndex).join(' ')).trim();
    const balance = balanceIndex >= 0 ? amountFromCell(cells[balanceIndex] ?? '', amountFormat).amountMinor : undefined;
    if (balance !== undefined) rawBalances.push({ rowIndex: rows.length, balanceMinor: balance, direction });
    rows.push({
      date,
      description,
      amountMinor,
      direction,
      balanceMinor: balance,
      transferLikely: isLikelyTransfer(description),
      raw: cells.join(delimiter),
    });
  }

  if (rows.length === 0) warnings.push('No transactions were detected.');
  let opening: number | undefined;
  let closing: number | undefined;
  if (rawBalances.length > 0) {
    const first = rawBalances[0];
    const firstRow = rows[first.rowIndex];
    if (firstRow) {
      opening = first.direction === 'credit'
        ? first.balanceMinor - firstRow.amountMinor
        : first.balanceMinor + firstRow.amountMinor;
    }
    closing = rawBalances[rawBalances.length - 1]?.balanceMinor;
  }
  const debitTotalMinor = rows.filter((row) => row.direction === 'debit').reduce((sum, row) => sum + row.amountMinor, 0);
  const creditTotalMinor = rows.filter((row) => row.direction === 'credit').reduce((sum, row) => sum + row.amountMinor, 0);
  if (ambiguousAmountCount > 0 && amountFormat === 'auto') {
    warnings.unshift(`${ambiguousAmountCount} amount(s) such as "1.234" can be read as decimals or thousands. Choose the statement number format before importing.`);
  }
  const dates = rows.map((row) => row.date).sort();
  return {
    rows,
    openingBalanceMinor: opening,
    closingBalanceMinor: closing,
    debitTotalMinor,
    creditTotalMinor,
    netMinor: creditTotalMinor - debitTotalMinor,
    fromDate: dates[0],
    toDate: dates[dates.length - 1],
    warnings,
    usedBalanceInference: false,
    delimiter,
    headers,
    ambiguousAmountCount,
  };
}
