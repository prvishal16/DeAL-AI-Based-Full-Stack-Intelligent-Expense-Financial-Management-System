import type { SyncAction, SyncEntity } from '../types';
import type { PlanCatalogResponse, PaymentMethodsResponse } from '../../shared/types';
import { configuredApiUrl, fetchWithTimeout, normalizeApiUrl } from './backendDetector';

export interface CloudUser {
  id: string;
  email: string;
  name: string;
  plan?: string;
}

export interface CloudSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  apiUrl: string;
  user: CloudUser;
}

export interface CloudAuthResponse {
  user: CloudUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface CloudChange {
  entity: SyncEntity;
  entityId: string;
  action: SyncAction;
  payload: unknown;
  timestamp: string;
  updatedAt: string;
}

export interface CloudRecord {
  id: string;
  entity?: SyncEntity;
  deleted?: boolean;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CloudBatchResponse {
  applied: number;
  deleted?: number;
  conflicts: number;
  records: CloudRecord[];
  serverTime: string;
}

export interface CloudExportResponse {
  transactions: CloudRecord[];
  categories: CloudRecord[];
  accounts: CloudRecord[];
  budgets: CloudRecord[];
  projects: CloudRecord[];
  recurring: CloudRecord[];
  loans: CloudRecord[];
  settings: CloudRecord | null;
  serverTime: string;
}

export interface CloudPaymentIntent {
  clientSecret: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
}

export class CloudApiError extends Error {
  status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'CloudApiError';
    this.status = status;
  }
}

const SESSION_KEY = 'deal-cloud-session';
const REQUEST_TIMEOUT_MS = 12_000;
const REFRESH_MARGIN_MS = 45_000;

let refreshInFlight: Promise<CloudSession | null> | null = null;

function readStoredSession(): CloudSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudSession>;
    if (!parsed.accessToken || !parsed.user?.id || !parsed.user.email) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : '',
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
      apiUrl: typeof parsed.apiUrl === 'string' && parsed.apiUrl ? normalizeApiUrl(parsed.apiUrl) : configuredApiUrl(),
      user: {
        id: parsed.user.id,
        email: parsed.user.email,
        name: typeof parsed.user.name === 'string' ? parsed.user.name : parsed.user.email,
        plan: typeof parsed.user.plan === 'string' ? parsed.user.plan : undefined,
      },
    };
  } catch {
    return null;
  }
}

function writeStoredSession(session: CloudSession | null): void {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // The in-memory session still works for this page view.
  }
  try {
    window.dispatchEvent(new CustomEvent('deal-cloud-auth', { detail: { signedIn: Boolean(session) } }));
  } catch {
    // Custom event dispatch is a convenience for the provider.
  }
}

export function readCloudSession(): CloudSession | null {
  return readStoredSession();
}

export function saveCloudSession(session: CloudSession): CloudSession {
  writeStoredSession(session);
  return session;
}

export function updateCloudSessionUser(user: CloudUser): CloudSession | null {
  const current = readStoredSession();
  if (!current) return null;
  const next: CloudSession = { ...current, user };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  } catch {
    // Keep the in-memory session usable when storage is blocked.
  }
  return next;
}

export function clearCloudSession(): void {
  writeStoredSession(null);
}

export function cloudSessionFromAuth(auth: CloudAuthResponse, apiUrl = configuredApiUrl()): CloudSession {
  return {
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresAt: Date.now() + Math.max(30, auth.expiresIn || 900) * 1000,
    apiUrl: normalizeApiUrl(apiUrl),
    user: auth.user,
  };
}

function sessionNeedsRefresh(session: CloudSession): boolean {
  return Boolean(session.refreshToken) && session.expiresAt > 0 && session.expiresAt - Date.now() < REFRESH_MARGIN_MS;
}

export async function refreshCloudSession(): Promise<CloudSession | null> {
  if (refreshInFlight) return refreshInFlight;
  const current = readStoredSession();
  if (!current?.refreshToken) return null;
  refreshInFlight = (async () => {
    try {
      const response = await fetchWithTimeout(
        `${current.apiUrl}/api/auth/refresh`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ refreshToken: current.refreshToken }),
          credentials: 'include',
        },
        REQUEST_TIMEOUT_MS,
      );
      if (!response.ok) {
        clearCloudSession();
        return null;
      }
      const payload = (await response.json()) as Partial<CloudAuthResponse>;
      if (!payload.accessToken) {
        clearCloudSession();
        return null;
      }
      const next: CloudSession = {
        ...current,
        accessToken: payload.accessToken,
        refreshToken: payload.refreshToken || current.refreshToken,
        expiresAt: Date.now() + Math.max(30, payload.expiresIn || 900) * 1000,
        user: payload.user?.id ? payload.user : current.user,
      };
      writeStoredSession(next);
      return next;
    } catch {
      return current;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function ensureCloudSession(): Promise<CloudSession | null> {
  const session = readStoredSession();
  if (!session) return null;
  if (sessionNeedsRefresh(session)) return refreshCloudSession();
  return session;
}

interface RequestOptions {
  auth?: boolean;
  retryAuth?: boolean;
  timeoutMs?: number;
}

async function request<T>(path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<T> {
  const session = readStoredSession();
  const apiUrl = session?.apiUrl || configuredApiUrl();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (options.auth !== false && session?.accessToken) headers.set('Authorization', `Bearer ${session.accessToken}`);
  const response = await fetchWithTimeout(
    `${apiUrl}${path}`,
    { ...init, headers, credentials: 'include' },
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  if (response.status === 401 && options.auth !== false && options.retryAuth !== false) {
    const refreshed = await refreshCloudSession();
    if (refreshed) return request<T>(path, init, { ...options, retryAuth: false });
    clearCloudSession();
    throw new CloudApiError('Your cloud session expired. Sign in to the cloud again.', 401);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    const message = typeof record?.error === 'string'
      ? record.error
      : typeof record?.detail === 'string'
        ? record.detail
        : `Cloud request failed (${response.status}).`;
    throw new CloudApiError(message, response.status);
  }
  return payload as T;
}

function listOf<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const items = (payload as Record<string, unknown>).items;
    if (Array.isArray(items)) return items as T[];
  }
  return [];
}

export async function cloudRegister(name: string, email: string, password: string): Promise<CloudSession> {
  const auth = await request<CloudAuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  }, { auth: false });
  return saveCloudSession(cloudSessionFromAuth(auth));
}

export async function cloudLogin(email: string, password: string): Promise<CloudSession> {
  const auth = await request<CloudAuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  }, { auth: false });
  return saveCloudSession(cloudSessionFromAuth(auth));
}

export async function cloudMe(): Promise<CloudUser | null> {
  const session = await ensureCloudSession();
  if (!session) return null;
  const payload = await request<{ user: CloudUser }>('/api/auth/me');
  return payload.user ?? null;
}

export async function cloudLogout(): Promise<void> {
  try {
    if (readStoredSession()) {
      await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, { timeoutMs: 4000 });
    }
  } catch {
    // Local sign-out always proceeds.
  } finally {
    clearCloudSession();
  }
}

export async function cloudExport(): Promise<CloudExportResponse> {
  return request<CloudExportResponse>('/api/sync/export');
}

export async function cloudBatch(changes: CloudChange[]): Promise<CloudBatchResponse> {
  return request<CloudBatchResponse>('/api/sync/batch', {
    method: 'POST',
    body: JSON.stringify({ changes }),
  }, { timeoutMs: 20_000 });
}

export async function cloudSyncStatus(): Promise<{ pending: number; lastSyncAt?: string }> {
  return request<{ pending: number; lastSyncAt?: string }>('/api/sync/status');
}

export async function cloudListTransactions(query: Record<string, string> = {}): Promise<Record<string, unknown>[]> {
  const params = new URLSearchParams(query);
  const payload = await request<unknown>(`/api/transactions${params.size ? `?${params.toString()}` : ''}`);
  return listOf<Record<string, unknown>>(payload);
}

export async function cloudCreateTransaction(transaction: Record<string, unknown>): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/transactions', {
    method: 'POST',
    body: JSON.stringify(transaction),
  });
}

export async function cloudUpdateTransaction(id: string, transaction: Record<string, unknown>): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(transaction),
  });
}

export async function cloudDeleteTransaction(id: string): Promise<void> {
  await request(`/api/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function cloudListCategories(): Promise<Record<string, unknown>[]> {
  return listOf<Record<string, unknown>>(await request<unknown>('/api/categories'));
}

export async function cloudCreateCategory(category: Record<string, unknown>): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/categories', { method: 'POST', body: JSON.stringify(category) });
}

export async function cloudListAccounts(): Promise<Record<string, unknown>[]> {
  return listOf<Record<string, unknown>>(await request<unknown>('/api/accounts'));
}

export async function cloudCreateAccount(account: Record<string, unknown>): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/accounts', { method: 'POST', body: JSON.stringify(account) });
}

export async function cloudListBudgets(): Promise<Record<string, unknown>[]> {
  return listOf<Record<string, unknown>>(await request<unknown>('/api/budgets'));
}

export async function cloudCreatePaymentIntent(amountMinor: number, currency = 'eur'): Promise<CloudPaymentIntent> {
  return request<CloudPaymentIntent>('/api/payments/create-intent', {
    method: 'POST',
    body: JSON.stringify({ amountMinor, currency }),
  });
}

export async function cloudListPlans(currency = 'inr'): Promise<PlanCatalogResponse> {
  const params = new URLSearchParams({ currency });
  return request<PlanCatalogResponse>(`/api/payments/plans?${params.toString()}`, {}, { auth: false });
}

export async function cloudListPaymentMethods(currency = 'inr'): Promise<PaymentMethodsResponse> {
  const params = new URLSearchParams({ currency });
  return request<PaymentMethodsResponse>(`/api/payments/methods?${params.toString()}`, {}, { auth: false });
}

export async function cloudCreateCheckout(
  plan: string,
  currency = 'inr',
  successUrl?: string,
  cancelUrl?: string,
): Promise<string> {
  const origin = window.location.origin;
  const params = new URLSearchParams({ currency });
  const payload = await request<{ url?: string; sessionId?: string }>(`/api/payments/create-checkout-session?${params.toString()}`, {
    method: 'POST',
    body: JSON.stringify({
      plan,
      successUrl: successUrl ?? `${origin}/plan?checkout=success`,
      cancelUrl: cancelUrl ?? `${origin}/plan?checkout=cancelled`,
    }),
  });
  if (!payload.url) throw new CloudApiError('Stripe did not return a checkout URL.');
  return payload.url;
}

export async function cloudBillingPortal(): Promise<string> {
  const payload = await request<{ url?: string }>('/api/payments/portal', {
    method: 'POST',
    body: JSON.stringify({ returnUrl: `${window.location.origin}/plan` }),
  });
  if (!payload.url) throw new CloudApiError('Stripe did not return a billing portal URL.');
  return payload.url;
}

export function cloudReady(): boolean {
  return Boolean(readStoredSession()?.accessToken);
}

export function cloudAuthToken(): string | null {
  return readStoredSession()?.accessToken ?? null;
}
