export type ID = string;
export type ISODate = string;
export type MonthKey = string;

export interface CloudUser {
  id: ID;
  email: string;
  name: string;
  plan: string;
  createdAt: string;
}

export interface AuthResponse {
  user: CloudUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface ListResponse<T> {
  items: T[];
  total?: number;
  page?: number;
  pages?: number;
  limit?: number;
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

export interface SyncChange {
  entity: SyncEntity;
  entityId: ID;
  updatedAt: ISODate;
  timestamp?: ISODate;
  deletedAt?: ISODate | null;
  data?: Record<string, unknown>;
}

export interface SyncBatchRequest {
  changes: SyncChange[];
}

export interface SyncBatchResponse {
  applied: number;
  deleted: number;
  conflicts: number;
  records: Record<string, unknown>[];
  serverTime: ISODate;
}

export interface CloudExport {
  transactions: Record<string, unknown>[];
  categories: Record<string, unknown>[];
  accounts: Record<string, unknown>[];
  budgets: Record<string, unknown>[];
  projects: Record<string, unknown>[];
  recurring: Record<string, unknown>[];
  loans: Record<string, unknown>[];
  settings: Record<string, unknown> | null;
  serverTime: ISODate;
}

export type BackendProvider = 'node' | 'fastapi';

export interface CloudBackendInfo {
  provider: BackendProvider;
  url: string;
}

export type PlanKey =
  | 'free'
  | 'pro_monthly_inr'
  | 'pro_monthly_usd'
  | 'plus_monthly_inr'
  | 'plus_monthly_usd'
  | 'supporter_monthly'
  | 'pro_monthly'
  | 'lifetime'
  | 'one_time_5';

export type PlanMembership = 'free' | 'supporter' | 'pro' | 'plus' | 'lifetime';
export type BillingCurrency = 'inr' | 'usd' | 'eur';

export interface PlanInfo {
  key: PlanKey;
  name: string;
  label: string;
  amountMinor: number;
  currency: BillingCurrency;
  interval: 'month' | 'year' | 'once';
  membership: PlanMembership;
  description: string;
  features: string[];
  recommended?: boolean;
}

export interface PlanCatalogResponse {
  currency: BillingCurrency;
  plans: PlanInfo[];
}

export interface PaymentMethodInfo {
  id: 'card' | 'upi' | 'netbanking' | 'crypto';
  label: string;
  description: string;
  enabled: boolean;
  note?: string;
}

export interface PaymentMethodsResponse {
  currency: BillingCurrency;
  methods: PaymentMethodInfo[];
}

export interface ReceiptLineItem {
  description: string;
  quantity?: number;
  unitPriceMinor?: number;
  amountMinor: number;
  confidence?: number;
  categoryId?: string;
}

export interface OcrResult {
  merchant?: string;
  date?: ISODate;
  totalMinor?: number;
  currency?: string;
  items: ReceiptLineItem[];
  text: string;
  confidence: number;
  engine: 'tesseract' | 'onnx' | 'hybrid';
}

export interface CategorizeRequest {
  merchant?: string;
  description?: string;
  amount?: number;
  categories?: { id: ID; name: string; keywords?: string[] }[];
}

export interface CategorizeResponse {
  categoryId: ID | null;
  categoryName: string;
  confidence: number;
  alternatives: { categoryId: ID; categoryName: string; score: number }[];
  source: 'heuristic' | 'model';
}

export interface AnalyticsResponse {
  rangeDays: number;
  startDate: ISODate;
  endDate: ISODate;
  totals: { income: number; expense: number; net: number; count: number };
  savingsRate: number;
  monthly: { month: MonthKey; income: number; expense: number; net: number }[];
  topCategories: { categoryId: ID; categoryName: string; amount: number }[];
  forecast: { month: MonthKey; expenseSoFar: number; projectedExpense: number };
  generatedAt: ISODate;
}
