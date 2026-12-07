import type { ISODate } from '../types';
import type { ParsedStatement, StatementRow } from './pdfStatement';
import { isLikelyTransfer } from './categorize';
import { isValidISODate } from './dates';
import { parseAmountToMinor } from './money';

function compactDate(value: string, fallbackYear: number): ISODate | null {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 8) {
    const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    return isValidISODate(iso) ? iso : null;
  }
  if (digits.length === 6) {
    const iso = `${fallbackYear - Math.floor(fallbackYear / 100) * 100 < 70 ? 2000 : 1900}${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;
    return isValidISODate(iso) ? iso : null;
  }
  if (digits.length === 4) {
    const iso = `${fallbackYear}-${digits.slice(0, 2)}-${digits.slice(2, 4)}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

function mtAmount(value: string): number {
  return Math.abs(parseAmountToMinor(value, 'grouping') ?? parseAmountToMinor(value) ?? 0);
}

function simpleResult(rows: StatementRow[], warnings: string[], opening?: number, closing?: number): ParsedStatement {
  const debitTotalMinor = rows.filter((row) => row.direction === 'debit').reduce((sum, row) => sum + row.amountMinor, 0);
  const creditTotalMinor = rows.filter((row) => row.direction === 'credit').reduce((sum, row) => sum + row.amountMinor, 0);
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
  };
}

export function parseMt940(text: string, fallbackYear: number): ParsedStatement {
  const warnings: string[] = [];
  const rows: StatementRow[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let iban: string | undefined;
  let opening: number | undefined;
  let closing: number | undefined;
  let current: { date: ISODate; amountMinor: number; direction: 'debit' | 'credit'; raw: string; description: string[]; reference?: string } | null = null;

  const commit = () => {
    if (!current) return;
    const description = current.description.join(' ').replace(/\s+/g, ' ').trim() || current.reference || 'Bank transaction';
    rows.push({
      date: current.date,
      description,
      amountMinor: current.amountMinor,
      direction: current.direction,
      transferLikely: isLikelyTransfer(description),
      raw: current.raw,
    });
    current = null;
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    if (line.startsWith(':61:')) {
      commit();
      const match = line.slice(4).match(/^(\d{6})(\d{4})?([CD])(?:[A-Z])?(\d+(?:,\d{0,2})?)/);
      if (!match) {
        warnings.push('An MT940 transaction line could not be read.');
        continue;
      }
      const date = compactDate(match[1], fallbackYear);
      if (!date) continue;
      current = {
        date,
        amountMinor: mtAmount(match[4]),
        direction: match[3] === 'C' ? 'credit' : 'debit',
        raw: line,
        description: [],
        reference: match[2] ? `Value date ${match[2]}` : undefined,
      };
      continue;
    }
    if (line.startsWith(':86:')) {
      if (current) current.description.push(line.slice(4));
      continue;
    }
    if (line.startsWith(':25:')) {
      iban = line.slice(4).replace(/[^A-Z0-9]/gi, '') || undefined;
      continue;
    }
    if (line.startsWith(':60F:')) {
      const match = line.slice(5).match(/^([CD])(\d{6})([A-Z]{3})?([\d.,-]+)$/);
      const value = match ? parseAmountToMinor(match[4], 'grouping') : null;
      if (match && value !== null) opening = match[1] === 'D' ? -value : value;
      continue;
    }
    if (line.startsWith(':62F:')) {
      const match = line.slice(5).match(/^([CD])(\d{6})([A-Z]{3})?([\d.,-]+)$/);
      const value = match ? parseAmountToMinor(match[4], 'grouping') : null;
      if (match && value !== null) closing = match[1] === 'D' ? -value : value;
      continue;
    }
    if (line.startsWith(':') && current) commit();
    if (current && !line.startsWith(':')) current.description.push(line.trim());
  }
  commit();
  if (rows.length === 0) warnings.push('No transactions were detected in the MT940 file.');
  return { ...simpleResult(rows, warnings, opening, closing), iban };
}

function firstText(root: Element | Document, names: string[]): string | undefined {
  for (const name of names) {
    const elements = root.getElementsByTagNameNS('*', name);
    if (elements.length > 0 && elements[0].textContent?.trim()) return elements[0].textContent.trim();
  }
  return undefined;
}

function parseIsoDate(value: string | undefined, fallbackYear: number): ISODate | null {
  if (!value) return null;
  const iso = value.slice(0, 10);
  if (isValidISODate(iso)) return iso;
  return compactDate(value, fallbackYear);
}

export function parseCamt(text: string, fallbackYear: number): ParsedStatement {
  const warnings: string[] = [];
  const parser = new DOMParser();
  const xml = parser.parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) {
    throw new Error('The CAMT file is not valid XML.');
  }
  const entries = Array.from(xml.getElementsByTagNameNS('*', 'Ntry'));
  const rows: StatementRow[] = [];
  for (const entry of entries) {
    const amountText = firstText(entry, ['Amt']);
    const indicator = firstText(entry, ['CdtDbtInd', 'CdtDbtInd']);
    const dateText = firstText(entry, ['BookgDt', 'ValDt']);
    const date = parseIsoDate(dateText, fallbackYear);
    const amount = amountText ? parseAmountToMinor(amountText) : null;
    if (!date || amount === null || amount === 0) continue;
    const description = firstText(entry, ['Ustrd', 'AddtlNtryInf', 'AddtlTxInf', 'NtryAddtlInf'])
      ?? firstText(entry, ['Nm', 'Ref'])
      ?? 'Bank transaction';
    rows.push({
      date,
      description,
      amountMinor: Math.abs(amount),
      direction: indicator === 'CRDT' || indicator === 'CREDIT' ? 'credit' : 'debit',
      transferLikely: isLikelyTransfer(description),
      raw: entry.textContent?.replace(/\s+/g, ' ').trim() ?? description,
    });
  }
  const balances = Array.from(xml.getElementsByTagNameNS('*', 'Bal'));
  let opening: number | undefined;
  let closing: number | undefined;
  for (const balance of balances) {
    const type = firstText(balance, ['Cd', 'Prtry']) ?? '';
    const amountText = firstText(balance, ['Amt']);
    const indicator = firstText(balance, ['CdtDbtInd']);
    const value = amountText ? parseAmountToMinor(amountText) : null;
    if (value === null) continue;
    if (/^(OPBD|PRCD|ITBD)$/i.test(type)) opening = indicator === 'DBIT' ? -value : value;
    if (/^(CLBD|CLAV)$/i.test(type)) closing = indicator === 'DBIT' ? -value : value;
  }
  if (rows.length === 0) warnings.push('No transactions were detected in the CAMT file.');
  return simpleResult(rows, warnings, opening, closing);
}

export function parseBankStatement(text: string, fileName: string, fallbackYear: number): ParsedStatement {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mt940') || lower.endsWith('.sta') || text.trimStart().startsWith(':20:')) {
    return parseMt940(text, fallbackYear);
  }
  return parseCamt(text, fallbackYear);
}
