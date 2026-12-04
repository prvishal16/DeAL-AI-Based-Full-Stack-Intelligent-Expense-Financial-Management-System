import { nowTimestamp } from '../lib/dates';
import { DEFAULT_BACKUP_REMINDER_DAYS, SEED_ACCOUNTS, SEED_CATEGORIES } from '../lib/constants';
import type { AppSettings } from '../types';
import { db } from './db';

const LEGACY_CATEGORY_NAMES: Record<string, string> = {
  'cat-food': 'Lebensmittel',
  'cat-rent': 'Miete',
  'cat-energy': 'Strom & Gas',
  'cat-internet': 'Internet & Telefon',
  'cat-transport': 'Transport',
  'cat-health': 'Gesundheit',
  'cat-leisure': 'Freizeit',
  'cat-restaurant': 'Restaurant & Café',
  'cat-clothing': 'Kleidung',
  'cat-household': 'Haushalt & Drogerie',
  'cat-insurance': 'Versicherungen',
  'cat-education': 'Bildung',
  'cat-travel': 'Reisen',
  'cat-subscriptions': 'Abonnements',
  'cat-gifts': 'Geschenke',
  'cat-fees': 'Gebühren & Finanzen',
  'cat-other': 'Sonstiges',
  'cat-salary': 'Gehalt',
  'cat-benefits': 'Erstattungen',
  'cat-other-income': 'Sonstige Einnahmen',
};

const LEGACY_ACCOUNT_NAMES: Record<string, string> = {
  'acc-giro': 'Girokonto',
  'acc-cash': 'Bargeld',
};

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'app',
  baseCurrency: 'EUR',
  secondaryCurrency: 'INR',
  extraCurrencies: ['USD', 'INR', 'GBP'],
  theme: 'system',
  tickerDirection: 'ltr',
  currencyFormat: 'locale',
  ocrLanguages: ['deu', 'eng'],
  autoDetectDocumentLanguage: true,
  dateFormat: 'dmy',
  weekStartsOn: 'monday',
  timeZone: 'Europe/Berlin',
  customPaymentMethods: [],
  hiddenPaymentMethods: [],
  trashRetentionDays: 30,
  backupReminderDays: DEFAULT_BACKUP_REMINDER_DAYS,
  onboarded: false,
  autoPostRecurring: false,
  updatedAt: nowTimestamp(),
};

export async function ensureSeedData(): Promise<void> {
  await db.transaction('rw', [db.settings, db.categories, db.accounts, db.transactions], async () => {
    let settings = await db.settings.get('app');
    if (!settings) {
      settings = { ...DEFAULT_SETTINGS, updatedAt: nowTimestamp() };
      await db.settings.put(settings);
    }

    const categoryCount = await db.categories.count();
    if (categoryCount === 0) {
      await db.categories.bulkPut(
        SEED_CATEGORIES.map((category) => ({ ...category, archived: false, isSeed: true })),
      );
    } else {
      const seeded = await db.categories.filter((category) => category.isSeed).toArray();
      for (const category of seeded) {
        const translated = SEED_CATEGORIES.find((entry) => entry.id === category.id);
        if (!translated) continue;
        const untouched = category.name === LEGACY_CATEGORY_NAMES[category.id] || category.name === translated.name;
        if (!untouched) continue;
        await db.categories.put({
          ...category,
          name: translated.name,
          group: translated.group,
          keywords: Array.from(new Set([...category.keywords, ...translated.keywords])),
        });
      }
    }

    const accountCount = await db.accounts.count();
    if (accountCount === 0) {
      await db.accounts.bulkPut(
        SEED_ACCOUNTS.map((account) => ({
          ...account,
          openingBalanceMinor: 0,
          archived: false,
          createdAt: nowTimestamp(),
        })),
      );
    } else {
      for (const seedAccount of SEED_ACCOUNTS) {
        const account = await db.accounts.get(seedAccount.id);
        if (account && account.name === LEGACY_ACCOUNT_NAMES[seedAccount.id]) {
          await db.accounts.put({ ...account, name: seedAccount.name });
        }
      }
    }
  });
}
