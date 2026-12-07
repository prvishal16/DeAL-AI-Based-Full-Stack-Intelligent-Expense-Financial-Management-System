import { db } from '../db/db';
import type { ErrorLogEntry } from '../types';

const APP_VERSION = '1.0.0';
const MAX_ENTRIES = 100;

export interface ErrorDetails {
  message: string;
  stack?: string;
  route: string;
  context: string;
}

export function browserSummary(): string {
  return `${navigator.userAgent} · ${window.screen.width}x${window.screen.height} · ${window.devicePixelRatio}x`;
}

export async function logClientError(details: ErrorDetails): Promise<void> {
  const entry: ErrorLogEntry = {
    message: details.message.slice(0, 2000),
    stack: details.stack?.slice(0, 8000),
    route: details.route,
    context: details.context.slice(0, 2000),
    appVersion: APP_VERSION,
    userAgent: browserSummary(),
    createdAt: new Date().toISOString(),
  };

  try {
    await db.errorLog.add(entry);
    const count = await db.errorLog.count();
    if (count > MAX_ENTRIES) {
      const stale = await db.errorLog.orderBy('createdAt').limit(count - MAX_ENTRIES).primaryKeys();
      await db.errorLog.bulkDelete(stale);
    }
  } catch {
    try {
      const raw = localStorage.getItem('kk-error-log');
      const entries = raw ? JSON.parse(raw) as ErrorLogEntry[] : [];
      entries.unshift(entry);
      localStorage.setItem('kk-error-log', JSON.stringify(entries.slice(0, 20)));
    } catch {
      // Logging must never hide the original failure.
    }
  }
}

export async function readClientErrors(limit = 50): Promise<ErrorLogEntry[]> {
  try {
    return await db.errorLog.orderBy('createdAt').reverse().limit(limit).toArray();
  } catch {
    try {
      const raw = localStorage.getItem('kk-error-log');
      return raw ? (JSON.parse(raw) as ErrorLogEntry[]).slice(0, limit) : [];
    } catch {
      return [];
    }
  }
}

export async function clearClientErrors(): Promise<void> {
  try {
    await db.errorLog.clear();
  } catch {
    // Fall through to the localStorage copy.
  }
  try {
    localStorage.removeItem('kk-error-log');
  } catch {
    // Storage may be unavailable.
  }
}

export function errorReport(entry: ErrorLogEntry, extra = ''): string {
  return [
    `${APP_VERSION} · ${entry.route || '/'} · ${entry.createdAt}`,
    `Browser: ${entry.userAgent}`,
    `Context: ${entry.context}${extra ? ` · ${extra}` : ''}`,
    `Message: ${entry.message}`,
    entry.stack ? `Stack:\n${entry.stack}` : '',
  ].filter(Boolean).join('\n');
}
