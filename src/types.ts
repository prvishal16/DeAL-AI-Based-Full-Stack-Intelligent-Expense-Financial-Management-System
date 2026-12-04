export type ID = string;
export type ISODate = string;
export type MonthKey = string;

export type TransactionType = 'expense' | 'income' | 'transfer' | 'refund';
export type TransactionSource = 'manual' | 'receipt' | 'import' | 'recurring' | 'loan';
export type AccountType = 'bank' | 'cash' | 'savings' | 'credit' | 'investment' | 'other';
export type CategoryType = 'expense' | 'income';
export type ThemeMode = 'system' | 'light' | 'dark';
export type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type RecurringKind = 'rent' | 'bill' | 'subscription' | 'income' | 'other';
export type ProjectKind = 'project' | 'savings';
export type ProjectStatus = 'active' | 'completed' | 'archived';
export type DocumentKind = 'receipt' | 'invoice' | 'contract' | 'other';
export type DateFormat = 'locale' | 'dmy' | 'mdy' | 'iso';
export type WeekStart = 'monday' | 'sunday';
export type ImportFormat = 'csv' | 'pdf' | 'mt940' | 'camt';
export type RemittanceStatus = 'planned' | 'sent' | 'delivered' | 'failed';
export type RemittanceMethod = 'bank' | 'cash' | 'digital' | 'other';
export type ScenarioItemKind = 'income' | 'expense' | 'saving';

export interface Account {
  id: ID;
  name: string;
  type: AccountType;
  openingBalanceMinor: number;
  color: string;
  archived: boolean;
  notes?: string;
  createdAt: string;
}

export interface Category {
  id: ID;
  name: string;
  type: CategoryType;
  group: string;
  icon: string;
  color: string;
  keywords: string[];
  archived: boolean;
  isSeed: boolean;
}

export interface Split {
  id: ID;
  categoryId: string;
  amountMinor: number;
  note?: string;
}

export type ReceiptItemKind = 'product' | 'discount' | 'deposit' | 'fee';

export interface ReceiptItem {
  id: ID;
  description: string;
  originalDescription?: string;
  quantity?: number;
  unitPriceMinor?: number;
  amountMinor: number;
  vatRate?: number;
  vatCode?: string;
  taxClass?: string;
  categoryId?: string;
  confidence?: number;
  kind?: ReceiptItemKind;
  originalText?: string;
  sortOrder?: number;
}

export interface Transaction {
  id: ID;
  type: TransactionType;
  date: ISODate;
  time?: string;
  month: MonthKey;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  accountId: ID;
  toAccountId?: ID;
  categoryId?: string;
  projectId?: ID;
  merchant?: string;
  merchantRaw?: string;
  description: string;
  originalDateText?: string;
  documentLanguage?: string;
  notes?: string;
  tags: string[];
  paymentMethod?: string;
  vatRate?: number;
  vatAmountMinor?: number;
  splits?: Split[];
  items?: ReceiptItem[];
  documentId?: ID;
  refundOfId?: ID;
  recurringId?: ID;
  loanId?: ID;
  installmentNumber?: number;
  excludedFromReports: boolean;
  cleared?: boolean;
  source: TransactionSource;
  payer?: string;
  importHash?: string;
  createdAt: string;
  updatedAt: string;
  syncedToCloud?: boolean;
  cloudId?: string;
  deletedAt?: string;
}

export interface Budget {
  id: ID;
  name: string;
  scope: 'overall' | 'category';
  categoryId?: ID;
  amountMinor: number;
  period: 'month' | 'range';
  month?: MonthKey;
  startDate?: ISODate;
  endDate?: ISODate;
  rollover: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: ID;
  name: string;
  description?: string;
  kind: ProjectKind;
  targetMinor: number;
  currency: string;
  color: string;
  status: ProjectStatus;
  startDate?: ISODate;
  endDate?: ISODate;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectContribution {
  id: ID;
  projectId: ID;
  date: ISODate;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  note?: string;
  createdAt: string;
}

export interface RecurringItem {
  id: ID;
  name: string;
  kind: RecurringKind;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  categoryId: ID;
  accountId: ID;
  paymentMethod?: string;
  frequency: Frequency;
  interval: number;
  nextDueDate: ISODate;
  startDate: ISODate;
  endDate?: ISODate;
  active: boolean;
  autoPost: boolean;
  merchant?: string;
  notes?: string;
  lastPaidDate?: ISODate;
  lastTransactionId?: ID;
  snoozedUntil?: ISODate;
  skippedDates?: ISODate[];
  createdAt: string;
  updatedAt: string;
}

export interface Loan {
  id: ID;
  name: string;
  lender?: string;
  principalMinor: number;
  annualRate: number;
  termMonths: number;
  startDate: ISODate;
  monthlyPaymentMinor?: number;
  accountId: ID;
  categoryId: ID;
  paidInstallments: number[];
  includeInNetWorth: boolean;
  archived: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDocument {
  id: ID;
  name: string;
  mime: string;
  size: number;
  kind: DocumentKind;
  blob: Blob;
  ocrText?: string;
  language?: string;
  ocrLanguage?: string;
  ocrConfidence?: number;
  merchantOriginal?: string;
  merchantNormalized?: string;
  notes?: string;
  tags: string[];
  transactionId?: ID;
  createdAt: string;
}

export interface MerchantRule {
  id: ID;
  name: string;
  normalizedName: string;
  categoryId: ID;
  lastUsedAt: string;
}

export interface ExchangeRate {
  currency: string;
  rate: number;
  updatedAt: string;
  source: 'manual' | 'api';
}

export interface ExchangeRateHistory {
  id: ID;
  currency: string;
  rate: number;
  date: ISODate;
  source: 'manual' | 'api';
  createdAt: string;
}

export interface AppSettings {
  id: 'app';
  baseCurrency: 'EUR';
  secondaryCurrency: string;
  extraCurrencies: string[];
  theme: ThemeMode;
  tickerDirection: 'ltr' | 'rtl' | 'off';
  currencyFormat: 'locale' | 'international';
  ocrLanguages: string[];
  autoDetectDocumentLanguage: boolean;
  dateFormat: DateFormat;
  weekStartsOn: WeekStart;
  timeZone: string;
  customPaymentMethods: string[];
  hiddenPaymentMethods: string[];
  trashRetentionDays: number;
  pinHash?: string;
  pinSalt?: string;
  lastBackupAt?: string;
  backupReminderDays: number;
  onboarded: boolean;
  displayName?: string;
  autoPostRecurring: boolean;
  defaultAccountId?: ID;
  updatedAt: string;
}

export interface CsvRow {
  [key: string]: string;
}

export interface Period {
  start: ISODate;
  end: ISODate;
}

export interface HouseholdMember {
  id: ID;
  name: string;
  email?: string;
  color: string;
  active: boolean;
  createdAt: string;
}

export interface SharedExpenseShare {
  memberId: ID;
  amountMinor: number;
}

export interface SharedExpense {
  id: ID;
  date: ISODate;
  description: string;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  paidByMemberId: ID;
  participantIds: ID[];
  shares: SharedExpenseShare[];
  categoryId?: ID;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HouseholdSettlement {
  id: ID;
  date: ISODate;
  fromMemberId: ID;
  toMemberId: ID;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  notes?: string;
  createdAt: string;
}

export interface Remittance {
  id: ID;
  date: ISODate;
  amountMinor: number;
  currency: string;
  exchangeRate: number;
  baseAmountMinor: number;
  feeMinor: number;
  beneficiaryName: string;
  beneficiaryCountry: string;
  method: RemittanceMethod;
  status: RemittanceStatus;
  reference?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ImportProfile {
  id: ID;
  name: string;
  format: ImportFormat;
  delimiter: ',' | ';' | '\t' | 'auto';
  dateFormat: 'auto' | 'dmy' | 'mdy' | 'ymd';
  amountFormat: 'auto' | 'decimal' | 'grouping';
  accountId?: ID;
  fallbackYear: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioItem {
  id: ID;
  label: string;
  kind: ScenarioItemKind;
  amountMinor: number;
  startMonth: number;
  endMonth: number;
}

export interface PlanningScenario {
  id: ID;
  name: string;
  startingNetWorthMinor: number;
  monthlyIncomeMinor: number;
  monthlyExpenseMinor: number;
  annualReturnPct: number;
  inflationPct: number;
  months: number;
  items: ScenarioItem[];
  createdAt: string;
  updatedAt: string;
}

export type TrashEntity =
  | 'transaction'
  | 'category'
  | 'budget'
  | 'project'
  | 'contribution'
  | 'recurring'
  | 'loan'
  | 'document'
  | 'merchantRule'
  | 'remittance'
  | 'sharedExpense'
  | 'scenario';

export interface TrashRecord {
  id: ID;
  entity: TrashEntity;
  entityId: ID;
  label: string;
  payload: unknown;
  deletedAt: string;
}

export type AuditAction = 'create' | 'update' | 'delete' | 'restore';

export interface AuditEntry {
  id: ID;
  entity: 'transaction' | 'settings' | 'trash';
  entityId: ID;
  action: AuditAction;
  summary: string;
  before?: unknown;
  after?: unknown;
  createdAt: string;
}

export interface SavedView {
  id: ID;
  scope: 'transactions' | 'reports';
  name: string;
  query: Record<string, string>;
  createdAt: string;
}

export interface ErrorLogEntry {
  id?: number;
  message: string;
  stack?: string;
  route: string;
  context: string;
  appVersion: string;
  userAgent: string;
  createdAt: string;
}

export type SyncEntity =
  | 'transaction'
  | 'category'
  | 'account'
  | 'budget'
  | 'project'
  | 'recurring'
  | 'loan'
  | 'settings';

export type SyncAction = 'create' | 'update' | 'delete';

export interface SyncQueueRecord {
  key: string;
  id: ID;
  entity: SyncEntity;
  entityId: ID;
  action: SyncAction;
  payload: unknown;
  timestamp: string;
  updatedAt: string;
  synced: boolean;
  attempts: number;
  lastError?: string;
}

export interface CloudSyncMeta {
  lastSyncAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
  conflicts: number;
  pushed: number;
  pulled: number;
}
