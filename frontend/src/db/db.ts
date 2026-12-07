import Dexie, { type Table } from 'dexie';
import type {
  Account,
  AppSettings,
  Budget,
  AuditEntry,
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
  ErrorLogEntry,
  SyncQueueRecord,
} from '../types';

export class KassenklarDB extends Dexie {
  accounts!: Table<Account, string>;
  categories!: Table<Category, string>;
  transactions!: Table<Transaction, string>;
  budgets!: Table<Budget, string>;
  projects!: Table<Project, string>;
  contributions!: Table<ProjectContribution, string>;
  recurring!: Table<RecurringItem, string>;
  loans!: Table<Loan, string>;
  documents!: Table<StoredDocument, string>;
  merchantRules!: Table<MerchantRule, string>;
  rates!: Table<ExchangeRate, string>;
  rateHistory!: Table<ExchangeRateHistory, string>;
  settings!: Table<AppSettings, string>;
  members!: Table<HouseholdMember, string>;
  sharedExpenses!: Table<SharedExpense, string>;
  settlements!: Table<HouseholdSettlement, string>;
  remittances!: Table<Remittance, string>;
  importProfiles!: Table<ImportProfile, string>;
  scenarios!: Table<PlanningScenario, string>;
  trash!: Table<TrashRecord, string>;
  audit!: Table<AuditEntry, string>;
  savedViews!: Table<SavedView, string>;
  errorLog!: Table<ErrorLogEntry, number>;
  syncQueue!: Table<SyncQueueRecord, string>;

  constructor(name = 'kassenklar') {
    // The default IndexedDB name is intentionally kept as "kassenklar". Renaming it
    // would orphan every existing local database; visible branding can change safely.
    // Signed-in people get an isolated database named "deal-user-<id>".
    super(name);
    this.version(1).stores({
      accounts: 'id, name, type, archived',
      categories: 'id, name, type, archived',
      transactions:
        'id, date, month, type, categoryId, accountId, toAccountId, projectId, merchant, documentId, refundOfId, importHash, createdAt',
      budgets: 'id, month, scope, categoryId, period',
      projects: 'id, status, kind, name',
      contributions: 'id, projectId, date',
      recurring: 'id, nextDueDate, active, kind, categoryId',
      loans: 'id, archived, name',
      documents: 'id, kind, createdAt, transactionId',
      merchantRules: 'id, normalizedName, categoryId',
      rates: 'currency',
      rateHistory: 'id, currency, date',
      settings: 'id',
    });
    this.version(2).stores({
      accounts: 'id, name, type, archived',
      categories: 'id, name, type, archived',
      transactions:
        'id, date, month, type, categoryId, accountId, toAccountId, projectId, merchant, documentId, refundOfId, importHash, createdAt, cleared',
      budgets: 'id, month, scope, categoryId, period',
      projects: 'id, status, kind, name',
      contributions: 'id, projectId, date',
      recurring: 'id, nextDueDate, active, kind, categoryId, snoozedUntil',
      loans: 'id, archived, name',
      documents: 'id, kind, createdAt, transactionId',
      merchantRules: 'id, normalizedName, categoryId',
      rates: 'currency',
      rateHistory: 'id, currency, date',
      settings: 'id',
      members: 'id, name, active',
      sharedExpenses: 'id, date, paidByMemberId, categoryId',
      settlements: 'id, date, fromMemberId, toMemberId',
      remittances: 'id, date, status, beneficiaryName',
      importProfiles: 'id, name, format',
      scenarios: 'id, name, createdAt',
      trash: 'id, entity, entityId, deletedAt',
      audit: 'id, entity, entityId, action, createdAt',
      savedViews: 'id, scope, name',
    });
    this.version(3).stores({
      accounts: 'id, name, type, archived',
      categories: 'id, name, type, archived',
      transactions:
        'id, date, month, type, categoryId, accountId, toAccountId, projectId, merchant, documentId, refundOfId, importHash, createdAt, cleared',
      budgets: 'id, month, scope, categoryId, period',
      projects: 'id, status, kind, name',
      contributions: 'id, projectId, date',
      recurring: 'id, nextDueDate, active, kind, categoryId, snoozedUntil',
      loans: 'id, archived, name',
      documents: 'id, kind, createdAt, transactionId',
      merchantRules: 'id, normalizedName, categoryId',
      rates: 'currency',
      rateHistory: 'id, currency, date',
      settings: 'id',
      members: 'id, name, active',
      sharedExpenses: 'id, date, paidByMemberId, categoryId',
      settlements: 'id, date, fromMemberId, toMemberId',
      remittances: 'id, date, status, beneficiaryName',
      importProfiles: 'id, name, format',
      scenarios: 'id, name, createdAt',
      trash: 'id, entity, entityId, deletedAt',
      audit: 'id, entity, entityId, action, createdAt',
      savedViews: 'id, scope, name',
      errorLog: '++id, createdAt',
    });
    this.version(4).stores({
      accounts: 'id, name, type, archived',
      categories: 'id, name, type, archived',
      transactions:
        'id, date, month, type, categoryId, accountId, toAccountId, projectId, merchant, documentId, refundOfId, importHash, createdAt, cleared',
      budgets: 'id, month, scope, categoryId, period',
      projects: 'id, status, kind, name',
      contributions: 'id, projectId, date',
      recurring: 'id, nextDueDate, active, kind, categoryId, snoozedUntil',
      loans: 'id, archived, name',
      documents: 'id, kind, createdAt, transactionId',
      merchantRules: 'id, normalizedName, categoryId',
      rates: 'currency',
      rateHistory: 'id, currency, date',
      settings: 'id',
      members: 'id, name, active',
      sharedExpenses: 'id, date, paidByMemberId, categoryId',
      settlements: 'id, date, fromMemberId, toMemberId',
      remittances: 'id, date, status, beneficiaryName',
      importProfiles: 'id, name, format',
      scenarios: 'id, name, createdAt',
      trash: 'id, entity, entityId, deletedAt',
      audit: 'id, entity, entityId, action, createdAt',
      savedViews: 'id, scope, name',
      errorLog: '++id, createdAt',
      syncQueue: 'key, entity, entityId, synced, timestamp',
    });
    this.on('blocked', () => announceDatabaseStatus('blocked'));
    this.on('versionchange', () => {
      this.close();
      announceDatabaseStatus('versionchange');
      try {
        if (sessionStorage.getItem('kk-db-versionchange-reload') !== '1') {
          sessionStorage.setItem('kk-db-versionchange-reload', '1');
          window.location.reload();
        }
      } catch {
        // The notice shown in the app is enough when storage is blocked.
      }
    });
  }
}

export function announceDatabaseStatus(type: 'blocked' | 'versionchange' | 'failed', detail = ''): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('deal-db-status', { detail: { type, detail } }));
}

export const GUEST_DB_NAME = 'kassenklar';
export function userDbName(userId: string): string {
  return `deal-user-${userId}`;
}

let activeDatabase: KassenklarDB | null = null;
let activeDatabaseName = GUEST_DB_NAME;

export function setActiveDatabase(name = GUEST_DB_NAME): KassenklarDB {
  if (activeDatabase && activeDatabaseName === name) return activeDatabase;
  activeDatabase?.close();
  activeDatabaseName = name;
  activeDatabase = new KassenklarDB(name);
  return activeDatabase;
}

export function getActiveDatabase(): KassenklarDB {
  if (!activeDatabase) activeDatabase = new KassenklarDB(activeDatabaseName);
  return activeDatabase;
}

export function activeDatabaseNameValue(): string {
  return activeDatabaseName;
}

export const db: KassenklarDB = new Proxy({} as KassenklarDB, {
  get(_target, property) {
    const instance = getActiveDatabase() as unknown as Record<string | symbol, unknown>;
    const value = instance[property];
    return typeof value === 'function' ? value.bind(instance) : value;
  },
  set(_target, property, value) {
    const instance = getActiveDatabase() as unknown as Record<string | symbol, unknown>;
    instance[property] = value;
    return true;
  },
  has(_target, property) {
    return property in (getActiveDatabase() as unknown as object);
  },
});
