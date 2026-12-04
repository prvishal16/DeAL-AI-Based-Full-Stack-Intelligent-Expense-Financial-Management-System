import type { ParsedReceipt } from './receiptParser';

export interface ReceiptCheck {
  id: 'total' | 'items' | 'vat_rows' | 'vat_items' | 'vat_total';
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReceiptValidation {
  ok: boolean;
  checks: ReceiptCheck[];
  itemSumMinor: number;
  differenceMinor: number;
}

function cents(value: number): string {
  return (value / 100).toFixed(2);
}

export function validateReceipt(receipt: ParsedReceipt): ReceiptValidation {
  const checks: ReceiptCheck[] = [];
  const itemSumMinor = receipt.items.reduce((sum, item) => sum + item.amountMinor, 0);
  const differenceMinor = receipt.totalMinor === undefined ? 0 : itemSumMinor - receipt.totalMinor;
  const tolerance = receipt.totalMinor === undefined ? 0 : Math.max(2, Math.round(Math.abs(receipt.totalMinor) * 0.01));

  checks.push({
    id: 'total',
    label: 'Receipt total',
    ok: receipt.totalMinor !== undefined,
    detail: receipt.totalMinor === undefined ? 'No final total was found.' : `Total ${cents(receipt.totalMinor)}.`,
  });

  checks.push({
    id: 'items',
    label: 'Items add up',
    ok: receipt.totalMinor === undefined ? receipt.items.length > 0 : Math.abs(differenceMinor) <= tolerance,
    detail: receipt.totalMinor === undefined
      ? `${receipt.items.length} items found.`
      : Math.abs(differenceMinor) <= tolerance
        ? `Items and total both equal ${cents(receipt.totalMinor)}.`
        : `Items are ${cents(Math.abs(differenceMinor))} ${differenceMinor > 0 ? 'higher' : 'lower'} than the total.`,
  });

  const rowFailures = receipt.vatBreakdown.filter((row) => Math.abs(row.netMinor + row.taxMinor - row.grossMinor) > 1);
  checks.push({
    id: 'vat_rows',
    label: 'VAT rows add up',
    ok: receipt.vatBreakdown.length > 0 && rowFailures.length === 0,
    detail: receipt.vatBreakdown.length === 0
      ? 'No VAT table was found.'
      : rowFailures.length === 0
        ? `${receipt.vatBreakdown.length} VAT rows balance.`
        : `${rowFailures.map((row) => row.code).join(', ')} do not balance.`,
  });

  const itemChecks: string[] = [];
  for (const row of receipt.vatBreakdown) {
    const gross = receipt.items
      .filter((item) => (item.taxClass ?? item.vatCode)?.toUpperCase() === row.code)
      .reduce((sum, item) => sum + Math.abs(item.amountMinor), 0);
    if (gross > 0 && Math.abs(gross - row.grossMinor) > 2) {
      itemChecks.push(`${row.code}: items ${cents(gross)} vs VAT table ${cents(row.grossMinor)}`);
    }
  }
  checks.push({
    id: 'vat_items',
    label: 'Items match VAT groups',
    ok: receipt.vatBreakdown.length === 0 || itemChecks.length === 0,
    detail: itemChecks.length === 0 ? 'Item tax groups match the receipt.' : itemChecks.join('; '),
  });

  const vatTotal = receipt.vatBreakdown.reduce((sum, row) => sum + row.taxMinor, 0);
  const reportedVat = receipt.vatAmountMinor;
  checks.push({
    id: 'vat_total',
    label: 'VAT total',
    ok: reportedVat === undefined || receipt.vatBreakdown.length === 0 || Math.abs(vatTotal - reportedVat) <= 1,
    detail: reportedVat === undefined
      ? 'No VAT amount was found.'
      : `VAT ${cents(reportedVat)} across ${receipt.vatBreakdown.length || 1} group${receipt.vatBreakdown.length === 1 ? '' : 's'}.`,
  });

  return {
    ok: checks.every((check) => check.ok),
    checks,
    itemSumMinor,
    differenceMinor,
  };
}
