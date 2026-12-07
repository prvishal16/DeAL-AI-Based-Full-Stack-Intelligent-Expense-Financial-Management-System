export const APP_NAME = 'DeAl';
export const APP_TAGLINE = 'Your money, made simple';
export const APP_DESCRIPTION =
  'Private, local-first money tracking for expenses, receipts, budgets, loans and reports. Your data stays on your device.';
export const APP_MARK = 'De';

export function backupFileName(date: string, encrypted = false): string {
  return `deal-backup-${date}${encrypted ? '-encrypted' : ''}.json`;
}
