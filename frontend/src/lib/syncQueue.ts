import { db } from '../db/db';
import { hasExplicitApiUrl } from './backendDetector';
import { cloudReady } from './cloudClient';
import type { ID, SyncAction, SyncEntity, SyncQueueRecord } from '../types';

let suppressed = 0;

function cloudEnabled(): boolean {
  return hasExplicitApiUrl() || cloudReady();
}

export function isSyncSuppressed(): boolean {
  return suppressed > 0;
}

export async function withSyncSuppressed<T>(action: () => Promise<T>): Promise<T> {
  suppressed += 1;
  try {
    return await action();
  } finally {
    suppressed = Math.max(0, suppressed - 1);
  }
}

function updatedAtOf(payload: unknown): string {
  if (payload && typeof payload === 'object') {
    const value = (payload as Record<string, unknown>).updatedAt;
    if (typeof value === 'string' && value) return value;
    const created = (payload as Record<string, unknown>).createdAt;
    if (typeof created === 'string' && created) return created;
  }
  return new Date().toISOString();
}

export async function enqueueChange(
  entity: SyncEntity,
  entityId: ID,
  action: SyncAction,
  payload: unknown,
): Promise<void> {
  if (isSyncSuppressed() || !entityId || !cloudEnabled()) return;
  const key = `${entity}:${entityId}`;
  try {
    const existing = await db.syncQueue.get(key);
    if (action === 'delete' && existing?.action === 'create') {
      await db.syncQueue.delete(key);
      return;
    }
    if (existing?.action === 'delete' && action !== 'delete') return;
    const now = new Date().toISOString();
    const record: SyncQueueRecord = {
      key,
      id: key,
      entity,
      entityId,
      action: existing?.action === 'create' ? 'create' : action,
      payload: action === 'delete' ? (existing?.payload ?? payload) : payload,
      timestamp: now,
      updatedAt: updatedAtOf(payload),
      synced: false,
      attempts: existing?.attempts ?? 0,
      lastError: undefined,
    };
    await db.syncQueue.put(record);
    dispatchSyncRequest();
  } catch {
    // A failed queue write must never block the local-first write path.
  }
}

let requestTimer: number | null = null;

function dispatchSyncRequest(): void {
  if (typeof window === 'undefined' || isSyncSuppressed()) return;
  if (requestTimer !== null) window.clearTimeout(requestTimer);
  requestTimer = window.setTimeout(() => {
    requestTimer = null;
    window.dispatchEvent(new CustomEvent('deal-sync-request'));
  }, 1200);
}

export async function pendingChanges(limit = 250): Promise<SyncQueueRecord[]> {
  const rows = await db.syncQueue.filter((row) => !row.synced).toArray();
  return rows
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(0, Math.max(1, limit));
}

export async function pendingCount(): Promise<number> {
  try {
    return await db.syncQueue.filter((row) => !row.synced).count();
  } catch {
    return 0;
  }
}

export async function clearSyncedQueue(sent: Pick<SyncQueueRecord, 'key' | 'timestamp'>[]): Promise<void> {
  if (sent.length === 0) return;
  await db.transaction('rw', db.syncQueue, async () => {
    for (const row of sent) {
      const current = await db.syncQueue.get(row.key);
      if (current && current.timestamp === row.timestamp) await db.syncQueue.delete(row.key);
    }
  });
}

export async function markQueueFailures(keys: ID[], message: string): Promise<void> {
  if (keys.length === 0) return;
  await db.syncQueue.toCollection().modify((row) => {
    if (!keys.includes(row.key)) return;
    row.attempts += 1;
    row.lastError = message;
  });
}

export async function clearSyncQueue(): Promise<void> {
  await db.syncQueue.clear();
}

export async function queueAllLocalRecords(): Promise<number> {
  let queued = 0;
  async function queueTable<T extends { id: string }>(tableName: 'transactions' | 'categories' | 'accounts' | 'budgets' | 'projects' | 'recurring' | 'loans', entity: SyncEntity): Promise<void> {
    const rows = await db.table<T, string>(tableName).toArray();
    for (const row of rows) {
      const key = `${entity}:${row.id}`;
      const existing = await db.syncQueue.get(key);
      if (existing) continue;
      await db.syncQueue.put({
        key,
        id: key,
        entity,
        entityId: row.id,
        action: 'create',
        payload: row,
        timestamp: new Date().toISOString(),
        updatedAt: updatedAtOf(row),
        synced: false,
        attempts: 0,
      });
      queued += 1;
    }
  }
  await queueTable('transactions', 'transaction');
  await queueTable('categories', 'category');
  await queueTable('accounts', 'account');
  await queueTable('budgets', 'budget');
  await queueTable('projects', 'project');
  await queueTable('recurring', 'recurring');
  await queueTable('loans', 'loan');
  const settings = await db.settings.get('app');
  if (settings) {
    const key = 'settings:app';
    if (!(await db.syncQueue.get(key))) {
      await db.syncQueue.put({
        key,
        id: key,
        entity: 'settings',
        entityId: 'app',
        action: 'create',
        payload: settings,
        timestamp: new Date().toISOString(),
        updatedAt: updatedAtOf(settings),
        synced: false,
        attempts: 0,
      });
      queued += 1;
    }
  }
  return queued;
}
