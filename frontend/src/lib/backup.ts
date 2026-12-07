import type {
  Account,
  AppSettings,
  AuditEntry,
  Budget,
  Category,
  ExchangeRate,
  ExchangeRateHistory,
  HouseholdMember,
  HouseholdSettlement,
  ImportProfile,
  Loan,
  MerchantRule,
  PlanningScenario,
  Project,
  ProjectContribution,
  RecurringItem,
  Remittance,
  SavedView,
  SharedExpense,
  StoredDocument,
  Transaction,
  TrashRecord,
} from '../types';
import { todayISO } from './dates';
import { db as defaultDb, type KassenklarDB } from '../db/db';
import { DEFAULT_SETTINGS } from '../db/seed';
import { backupFileName } from './brand';

export const BACKUP_FORMAT = 'kassenklar-backup';
export const ENCRYPTED_FORMAT = 'kassenklar-encrypted';
export const BACKUP_VERSION = 2;
export const LEGACY_BACKUP_VERSION = 1;

interface BackupDocument extends Omit<StoredDocument, 'blob'> {
  blobBase64: string;
  blobMime: string;
}

export interface BackupData {
  settings: AppSettings | null;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  projects: Project[];
  contributions: ProjectContribution[];
  recurring: RecurringItem[];
  loans: Loan[];
  documents: BackupDocument[];
  merchantRules: MerchantRule[];
  rates: ExchangeRate[];
  rateHistory: ExchangeRateHistory[];
  members?: HouseholdMember[];
  sharedExpenses?: SharedExpense[];
  settlements?: HouseholdSettlement[];
  remittances?: Remittance[];
  importProfiles?: ImportProfile[];
  scenarios?: PlanningScenario[];
  trash?: TrashRecord[];
  audit?: AuditEntry[];
  savedViews?: SavedView[];
}

export interface BackupPayload {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion: string;
  data: BackupData;
}

interface EncryptedEnvelope {
  format: typeof ENCRYPTED_FORMAT;
  version: number;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 32_768;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return arrayBufferToBase64(await blob.arrayBuffer());
}

async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackup(payload: BackupPayload, password: string): Promise<EncryptedEnvelope> {
  if (password.length < 6) throw new Error('The password must be at least 6 characters long.');
  const iterations = 150_000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt as Uint8Array<ArrayBuffer>, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return {
    format: ENCRYPTED_FORMAT,
    version: BACKUP_VERSION,
    algorithm: 'AES-GCM',
    kdf: 'PBKDF2',
    iterations,
    salt: arrayBufferToBase64(salt.buffer),
    iv: arrayBufferToBase64(iv.buffer),
    ciphertext: arrayBufferToBase64(ciphertext),
  };
}

export async function decryptBackup(envelope: EncryptedEnvelope, password: string): Promise<BackupPayload> {
  try {
    const salt = new Uint8Array(base64ToArrayBuffer(envelope.salt));
    const iv = new Uint8Array(base64ToArrayBuffer(envelope.iv));
    const key = await deriveKey(password, salt as Uint8Array<ArrayBuffer>, envelope.iterations);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      base64ToArrayBuffer(envelope.ciphertext),
    );
    return validatePayload(JSON.parse(new TextDecoder().decode(decrypted)));
  } catch {
    throw new Error('The backup could not be decrypted. The password is wrong or the file is damaged.');
  }
}

export async function collectBackupData(database: KassenklarDB = defaultDb): Promise<BackupData> {
  const [settings, accounts, categories, transactions, budgets, projects, contributions, recurring, loans, documents, merchantRules, rates, rateHistory, members, sharedExpenses, settlements, remittances, importProfiles, scenarios, trash, audit, savedViews] =
    await Promise.all([
      database.settings.get('app'),
      database.accounts.toArray(),
      database.categories.toArray(),
      database.transactions.toArray(),
      database.budgets.toArray(),
      database.projects.toArray(),
      database.contributions.toArray(),
      database.recurring.toArray(),
      database.loans.toArray(),
      database.documents.toArray(),
      database.merchantRules.toArray(),
      database.rates.toArray(),
      database.rateHistory.toArray(),
      database.members.toArray(),
      database.sharedExpenses.toArray(),
      database.settlements.toArray(),
      database.remittances.toArray(),
      database.importProfiles.toArray(),
      database.scenarios.toArray(),
      database.trash.toArray(),
      database.audit.toArray(),
      database.savedViews.toArray(),
    ]);
  return {
    settings: settings ?? null,
    accounts,
    categories,
    transactions,
    budgets,
    projects,
    contributions,
    recurring,
    loans,
    documents: await Promise.all(
      documents.map(async (document) => {
        const { blob, ...rest } = document;
        return {
          ...rest,
          blobMime: blob.type || document.mime,
          blobBase64: await blobToBase64(blob),
        };
      }),
    ),
    merchantRules,
    rates,
    rateHistory,
    members,
    sharedExpenses,
    settlements,
    remittances,
    importProfiles,
    scenarios,
    trash,
    audit,
    savedViews,
  };
}

export async function createBackupPayload(database: KassenklarDB = defaultDb): Promise<BackupPayload> {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: '1.0.0',
    data: await collectBackupData(database),
  };
}

export async function createBackupBlob(
  database: KassenklarDB = defaultDb,
  password?: string,
): Promise<{ blob: Blob; filename: string }> {
  const payload = await createBackupPayload(database);
  const today = todayISO();
  if (password) {
    const encrypted = await encryptBackup(payload, password);
    return {
      blob: new Blob([JSON.stringify(encrypted)], { type: 'application/json' }),
      filename: backupFileName(today, true),
    };
  }
  return {
    blob: new Blob([JSON.stringify(payload)], { type: 'application/json' }),
    filename: backupFileName(today),
  };
}

export function validatePayload(raw: unknown): BackupPayload {
  if (!raw || typeof raw !== 'object') throw new Error('The backup file is empty or invalid.');
  const payload = raw as Partial<BackupPayload>;
  if (payload.format !== BACKUP_FORMAT) throw new Error('Unknown backup format.');
  if (payload.version !== LEGACY_BACKUP_VERSION && payload.version !== BACKUP_VERSION) {
    throw new Error(`Unsupported backup version (${String(payload.version)}).`);
  }
  if (!payload.data || typeof payload.data !== 'object') throw new Error('Backup data is missing.');
  const data = payload.data as Partial<BackupData>;
  const required = ['accounts', 'categories', 'transactions', 'budgets', 'projects', 'contributions', 'recurring', 'loans', 'documents', 'merchantRules', 'rates', 'rateHistory'] as const;
  const optional = ['members', 'sharedExpenses', 'settlements', 'remittances', 'importProfiles', 'scenarios', 'trash', 'audit', 'savedViews'] as const;
  for (const key of required) {
    if (!Array.isArray(data[key])) throw new Error(`Backup section "${key}" is invalid.`);
  }
  for (const key of optional) {
    if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error(`Backup section "${key}" is invalid.`);
  }
  return payload as BackupPayload;
}

export async function parseBackupFile(file: File, password?: string): Promise<BackupPayload> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('The file is not a valid JSON backup.');
  }
  const envelope = parsed as Partial<EncryptedEnvelope>;
  if (envelope.format === ENCRYPTED_FORMAT) {
    if (!password) throw new Error('This backup is encrypted. Enter the password.');
    return decryptBackup(parsed as EncryptedEnvelope, password);
  }
  return validatePayload(parsed);
}

export type RestoreMode = 'replace' | 'merge';

export async function restoreBackupData(
  payload: BackupPayload,
  mode: RestoreMode,
  database: KassenklarDB = defaultDb,
): Promise<void> {
  const data = payload.data;
  const members = data.members ?? [];
  const sharedExpenses = data.sharedExpenses ?? [];
  const settlements = data.settlements ?? [];
  const remittances = data.remittances ?? [];
  const importProfiles = data.importProfiles ?? [];
  const scenarios = data.scenarios ?? [];
  const trash = data.trash ?? [];
  const audit = data.audit ?? [];
  const savedViews = data.savedViews ?? [];
  const documents: StoredDocument[] = data.documents.map((document) => {
    const buffer = base64ToArrayBuffer(document.blobBase64);
    const { blobBase64: _blobBase64, blobMime, ...rest } = document; // eslint-disable-line @typescript-eslint/no-unused-vars
    return {
      ...rest,
      mime: blobMime || document.mime,
      blob: new Blob([buffer], { type: blobMime || document.mime }),
    };
  });
  const tables = [
    database.settings,
    database.accounts,
    database.categories,
    database.transactions,
    database.budgets,
    database.projects,
    database.contributions,
    database.recurring,
    database.loans,
    database.documents,
    database.merchantRules,
    database.rates,
    database.rateHistory,
    database.members,
    database.sharedExpenses,
    database.settlements,
    database.remittances,
    database.importProfiles,
    database.scenarios,
    database.trash,
    database.audit,
    database.savedViews,
  ];
  await database.transaction('rw', tables, async () => {
    if (mode === 'replace') {
      await Promise.all(tables.map((table) => table.clear()));
      await database.settings.put({ ...DEFAULT_SETTINGS, ...(data.settings ?? {}) });
      await database.accounts.bulkPut(data.accounts);
      await database.categories.bulkPut(data.categories);
      await database.transactions.bulkPut(
        data.transactions.map((transaction) => ({
          ...transaction,
          month: transaction.month ?? transaction.date.slice(0, 7),
          tags: transaction.tags ?? [],
          excludedFromReports: Boolean(transaction.excludedFromReports),
        })),
      );
      await database.budgets.bulkPut(data.budgets);
      await database.projects.bulkPut(data.projects);
      await database.contributions.bulkPut(data.contributions);
      await database.recurring.bulkPut(data.recurring);
      await database.loans.bulkPut(data.loans.map((loan) => ({ ...loan, paidInstallments: loan.paidInstallments ?? [] })));
      await database.documents.bulkPut(documents);
      await database.merchantRules.bulkPut(data.merchantRules);
      await database.rates.bulkPut(data.rates);
      await database.rateHistory.bulkPut(data.rateHistory);
      await database.members.bulkPut(members);
      await database.sharedExpenses.bulkPut(sharedExpenses);
      await database.settlements.bulkPut(settlements);
      await database.remittances.bulkPut(remittances);
      await database.importProfiles.bulkPut(importProfiles);
      await database.scenarios.bulkPut(scenarios);
      await database.trash.bulkPut(trash);
      await database.audit.bulkPut(audit);
      await database.savedViews.bulkPut(savedViews);
    } else {
      const mergeTable = async <T extends { id: string }>(
        table: { bulkGet: (ids: string[]) => Promise<(T | undefined)[]>; bulkPut: (items: T[]) => Promise<unknown> },
        items: T[],
      ) => {
        const ids = items.map((item) => item.id);
        const existing = await table.bulkGet(ids);
        const missing = items.filter((_item, index) => !existing[index]);
        if (missing.length > 0) await table.bulkPut(missing);
      };
      await mergeTable(database.accounts, data.accounts);
      await mergeTable(database.categories, data.categories);
      await mergeTable(
        database.transactions,
        data.transactions.map((transaction) => ({
          ...transaction,
          month: transaction.month ?? transaction.date.slice(0, 7),
          tags: transaction.tags ?? [],
        })),
      );
      await mergeTable(database.budgets, data.budgets);
      await mergeTable(database.projects, data.projects);
      await mergeTable(database.contributions, data.contributions);
      await mergeTable(database.recurring, data.recurring);
      await mergeTable(database.loans, data.loans);
      await mergeTable(database.documents, documents);
      await mergeTable(database.merchantRules, data.merchantRules);
      const ratesTable = database.rates as unknown as {
        bulkGet: (ids: string[]) => Promise<(ExchangeRate | undefined)[]>;
        bulkPut: (items: ExchangeRate[]) => Promise<unknown>;
      };
      const existingRates = await database.rates.bulkGet(data.rates.map((rate) => rate.currency));
      const missingRates = data.rates.filter((_rate, index) => !existingRates[index]);
      if (missingRates.length > 0) await ratesTable.bulkPut(missingRates);
      await mergeTable(database.rateHistory, data.rateHistory);
      await mergeTable(database.members, members);
      await mergeTable(database.sharedExpenses, sharedExpenses);
      await mergeTable(database.settlements, settlements);
      await mergeTable(database.remittances, remittances);
      await mergeTable(database.importProfiles, importProfiles);
      await mergeTable(database.scenarios, scenarios);
      await mergeTable(database.trash, trash);
      await mergeTable(database.audit, audit);
      await mergeTable(database.savedViews, savedViews);
      if (!(await database.settings.get('app'))) {
        await database.settings.put({ ...DEFAULT_SETTINGS, ...(data.settings ?? {}) });
      }
    }

    if ((await database.accounts.count()) === 0) {
      await database.accounts.bulkPut([
        { id: 'acc-giro', name: 'Checking account', type: 'bank', openingBalanceMinor: 0, color: '#12594e', archived: false, createdAt: new Date().toISOString() },
        { id: 'acc-cash', name: 'Cash', type: 'cash', openingBalanceMinor: 0, color: '#b7791f', archived: false, createdAt: new Date().toISOString() },
      ]);
    }
    if ((await database.settings.get('app')) === undefined) {
      await database.settings.put({ ...DEFAULT_SETTINGS });
    }
  });
  await database.transactions
    .toCollection()
    .modify((transaction) => {
      transaction.month = transaction.date.slice(0, 7);
      if (!transaction.createdAt) transaction.createdAt = new Date().toISOString();
      if (!transaction.updatedAt) transaction.updatedAt = transaction.createdAt;
      if (!Array.isArray(transaction.tags)) transaction.tags = [];
    });
}

export function backupReminderDue(settings: AppSettings | undefined, hasData: boolean): boolean {
  if (!hasData) return false;
  if (!settings?.lastBackupAt) return true;
  const last = new Date(settings.lastBackupAt).getTime();
  if (!Number.isFinite(last)) return true;
  const days = settings.backupReminderDays || 14;
  return Date.now() - last > days * 86_400_000;
}
