export type BackendProvider = 'node' | 'fastapi' | 'unknown';

export interface BackendDetection {
  online: boolean;
  url: string;
  provider: BackendProvider;
  latencyMs?: number;
  checkedAt: number;
  error?: string;
  service?: string;
  version?: string;
}

const DEFAULT_API_URL = 'http://localhost:3000';
const API_URL_KEY = 'deal-cloud-api-url';
const DEFAULT_TIMEOUT_MS = 3000;

function readOverride(): string | null {
  try {
    const value = localStorage.getItem(API_URL_KEY);
    return value?.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function normalizeApiUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export function configuredApiUrl(): string {
  const override = readOverride();
  if (override) return normalizeApiUrl(override);
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  if (envUrl?.trim()) return normalizeApiUrl(envUrl);
  return DEFAULT_API_URL;
}

export function hasExplicitApiUrl(): boolean {
  return Boolean(readOverride() || (import.meta.env.VITE_API_URL as string | undefined)?.trim());
}

export function setApiUrlOverride(url: string | null): string {
  try {
    if (url?.trim()) localStorage.setItem(API_URL_KEY, normalizeApiUrl(url));
    else localStorage.removeItem(API_URL_KEY);
  } catch {
    // The configured environment URL remains the fallback when storage is blocked.
  }
  return configuredApiUrl();
}

export function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(250, timeoutMs));
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function detectProvider(payload: Record<string, unknown> | null): BackendProvider {
  if (!payload) return 'unknown';
  const service = String(payload.service ?? payload.name ?? '');
  const runtime = String(payload.runtime ?? payload.framework ?? '');
  const probe = `${service} ${runtime}`.toLowerCase();
  if (probe.includes('fastapi') || probe.includes('python') || probe.includes('uvicorn')) return 'fastapi';
  if (probe.includes('node') || probe.includes('express')) return 'node';
  return 'unknown';
}

export async function detectBackend(url = configuredApiUrl(), timeoutMs = DEFAULT_TIMEOUT_MS): Promise<BackendDetection> {
  const base = normalizeApiUrl(url);
  const started = performance.now();
  const checkedAt = Date.now();
  try {
    const response = await fetchWithTimeout(`${base}/health`, { method: 'GET', headers: { Accept: 'application/json' } }, timeoutMs);
    const latencyMs = Math.round(performance.now() - started);
    let payload: Record<string, unknown> | null = null;
    try {
      const parsed = (await response.json()) as unknown;
      if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      return {
        online: false,
        url: base,
        provider: detectProvider(payload),
        latencyMs,
        checkedAt,
        error: `Health check returned ${response.status}.`,
        service: typeof payload?.service === 'string' ? payload.service : undefined,
        version: typeof payload?.version === 'string' ? payload.version : undefined,
      };
    }
    return {
      online: true,
      url: base,
      provider: detectProvider(payload),
      latencyMs,
      checkedAt,
      service: typeof payload?.service === 'string' ? payload.service : undefined,
      version: typeof payload?.version === 'string' ? payload.version : undefined,
    };
  } catch (error) {
    return {
      online: false,
      url: base,
      provider: 'unknown',
      checkedAt,
      error: error instanceof Error
        ? error.name === 'AbortError'
          ? 'The server did not answer in time.'
          : error.message
        : 'The server could not be reached.',
    };
  }
}
