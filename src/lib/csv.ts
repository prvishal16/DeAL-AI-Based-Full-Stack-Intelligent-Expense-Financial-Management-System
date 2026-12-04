import type { Account, Category, Project, Transaction } from '../types';
import { formatDate } from './dates';
import { formatNumber } from './money';

const TYPE_LABELS: Record<Transaction['type'], string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  refund: 'Refund',
};

const SOURCE_LABELS: Record<Transaction['source'], string> = {
  manual: 'Manual',
  receipt: 'Receipt scan',
  import: 'Account import',
  recurring: 'Recurring',
  loan: 'Loan installment',
};

function cell(value: string | number | undefined | null): string {
  const text = value === undefined || value === null ? '' : String(value);
  if (/[";\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function transactionsToCsv(
  transactions: Transaction[],
  categories: Category[],
  accounts: Account[],
  projects: Project[],
): string {
  const categoryMap = new Map(categories.map((category) => [category.id, category.name]));
  const accountMap = new Map(accounts.map((account) => [account.id, account.name]));
  const projectMap = new Map(projects.map((project) => [project.id, project.name]));
  const headers = [
    'Date',
    'Time',
    'Type',
    'Description',
    'Merchant',
    'Category',
    'Account',
    'Destination account',
    'Project',
    'Amount',
    'Currency',
    'Rate (1 EUR =)',
    'Amount in EUR',
    'Payment method',
    'Notes',
    'Tags',
    'Receipt ID',
    'Excluded from reports',
    'Source',
  ];
  const rows = transactions.map((transaction) => [
    formatDate(transaction.date),
    transaction.time ?? '',
    TYPE_LABELS[transaction.type],
    transaction.description,
    transaction.merchant ?? '',
    transaction.categoryId ? categoryMap.get(transaction.categoryId) ?? '' : '',
    accountMap.get(transaction.accountId) ?? '',
    transaction.toAccountId ? accountMap.get(transaction.toAccountId) ?? '' : '',
    transaction.projectId ? projectMap.get(transaction.projectId) ?? '' : '',
    formatNumber(transaction.amountMinor),
    transaction.currency,
    transaction.currency === 'EUR' ? '1' : formatNumber(Math.round(transaction.exchangeRate * 100)),
    formatNumber(transaction.baseAmountMinor),
    transaction.paymentMethod ?? '',
    transaction.notes ?? '',
    transaction.tags.join(', '),
    transaction.documentId ?? '',
    transaction.excludedFromReports ? 'Yes' : 'No',
    SOURCE_LABELS[transaction.source],
  ]);
  return `\uFEFF${[headers, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}
