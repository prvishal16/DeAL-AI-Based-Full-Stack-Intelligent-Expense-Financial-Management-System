import type { Table } from 'dexie';
import { db } from '../db/db';
import type { Account, AppSettings, Budget, Category, CloudSyncMeta, Loan, Project, RecurringItem, SyncEntity, Transaction } from '../types';
import {
  cloudBatch,
  cloudExport,
  cloudReady,
  type CloudChange,
  type CloudExportResponse,
  type CloudRecord,
} from './cloudClient';
import {
  clearSyncedQueue,
  enqueueChange,
  markQueueFailures,
  pendingChanges,
  pendingCount,
  queueAllLocalRecords,
  withSyncSuppressed,
} from './syncQueue';

export interface SyncResult {
  ok: boolean;
  pushed: number;
  pulled: number;
  conflicts: number;
  pending: number;
  lastSyncAt?: string;
  error?: string;
}

const META_PREFIX = 'deal-cloud-meta:';
let hooksAttached = false;
let syncInFlight: Promise<SyncResult> | null = null;

function dispatchReport(result: SyncResult): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('deal-cloud-sync', { detail: result }));
}

export function readSyncMeta(userId: string): CloudSyncMeta {
  try {
    const raw = localStorage.getItem(`${META_PREFIX}${userId}`);
    if (!raw) return { conflicts: 0, pushed: 0, pulled: 0 };
    const parsed = JSON.parse(raw) as Partial<CloudSyncMeta>;
    return {
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : undefined,
      lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : undefined,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : undefined,
      conflicts: Number(parsed.conflicts) || 0,
      pushed: Number(parsed.pushed) || 0,
      pulled: Number(parsed.pulled) || 0,
    };
  } catch {
    return { conflicts: 0, pushed: 0, pulled: 0 };
  }
}

function writeSyncMeta(userId: string, patch: Partial<CloudSyncMeta>): CloudSyncMeta {
  const next = { ...readSyncMeta(userId), ...patch };
  try {
    localStorage.setItem(`${META_PREFIX}${userId}`, JSON.stringify(next));
  } catch {
    // Sync still works for this session when storage is blocked.
  }
  return next;
}

function attachTableHooks<T extends { id: string }>(table: Table<T, string>, entity: SyncEntity): void {
  table.hook('creating', (_primKey, obj) => {
    void enqueueChange(entity, obj.id, 'create', obj);
  });
  table.hook('updating', (modifications, primKey, obj) => {
    const next = { ...(obj as Record<string, unknown>), ...(modifications as Record<string, unknown>) } as T;
    void enqueueChange(entity, String(primKey), 'update', next);
  });
  table.hook('deleting', (_primKey, obj) => {
    void enqueueChange(entity, obj.id, 'delete', obj);
  });
}

export function attachSyncHooks(): void {
  if (hooksAttached) return;
  hooksAttached = true;
  attachTableHooks(db.transactions as Table<Transaction, string>, 'transaction');
  attachTableHooks(db.categories as Table<Category, string>, 'category');
  attachTableHooks(db.accounts as Table<Account, string>, 'account');
  attachTableHooks(db.budgets as Table<Budget, string>, 'budget');
  attachTableHooks(db.projects as Table<Project, string>, 'project');
  attachTableHooks(db.recurring as Table<RecurringItem, string>, 'recurring');
  attachTableHooks(db.loans as Table<Loan, string>, 'loan');
  attachTableHooks(db.settings as Table<AppSettings, string>, 'settings');
}

export function queueFullLocalSnapshot(): Promise<number> {
  return queueAllLocalRecords();
}

function cleanRecord(record: CloudRecord): Record<string, unknown> & { id: string } {
  const copy: Record<string, unknown> = { ...record };
  delete copy._id;
  delete copy.userId;
  delete copy.__v;
  delete copy.entity;
  delete copy.deleted;
  return copy as Record<string, unknown> & { id: string };
}

function recordTimestamp(record: Record<string, unknown>): number {
  const updated = record.updatedAt;
  const deleted = record.deletedAt;
  const created = record.createdAt;
  const value = typeof updated === 'string' ? updated : typeof deleted === 'string' ? deleted : typeof created === 'string' ? created : '';
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function localTimestamp(entity: SyncEntity, id: string): Promise<{ exists: boolean; updatedAt: number }> {
  const table = tableFor(entity);
  if (!table) return { exists: false, updatedAt: 0 };
  const row = (await table.get(id)) as Record<string, unknown> | undefined;
  if (!row) return { exists: false, updatedAt: 0 };
  return { exists: true, updatedAt: recordTimestamp(row) };
}

function tableFor(entity: SyncEntity): Table<{ id: string }, string> | null {
  switch (entity) {
    case 'transaction': return db.transactions as unknown as Table<{ id: string }, string>;
    case 'category': return db.categories as unknown as Table<{ id: string }, string>;
    case 'account': return db.accounts as unknown as Table<{ id: string }, string>;
    case 'budget': return db.budgets as unknown as Table<{ id: string }, string>;
    case 'project': return db.projects as unknown as Table<{ id: string }, string>;
    case 'recurring': return db.recurring as unknown as Table<{ id: string }, string>;
    case 'loan': return db.loans as unknown as Table<{ id: string }, string>;
    case 'settings': return db.settings as unknown as Table<{ id: string }, string>;
    default: return null;
  }
}

export async function applyRemoteRecords(entity: SyncEntity, records: CloudRecord[]): Promise<{ applied: number; conflicts: number }> {
  let applied = 0;
  let conflicts = 0;
  if (records.length === 0) return { applied, conflicts };
  await withSyncSuppressed(async () => {
    const table = tableFor(entity);
    if (!table) return;
    for (const raw of records) {
      if (!raw?.id) continue;
      const record = cleanRecord(raw);
      const remoteUpdated = recordTimestamp(record);
      const local = await localTimestamp(entity, raw.id);
      if (local.exists && local.updatedAt > remoteUpdated) {
        conflicts += 1;
        continue;
      }
      if (raw.deleted || record.deletedAt) {
        if (entity === 'settings') continue;
        if (local.exists) {
          await table.delete(raw.id);
          applied += 1;
        }
        continue;
      }
      await table.put(record as never);
      applied += 1;
    }
  });
  return { applied, conflicts };
}

async function mergeExport(payload: CloudExportResponse): Promise<{ applied: number; conflicts: number }> {
  const groups: [SyncEntity, CloudRecord[]][] = [
    ['transaction', payload.transactions ?? []],
    ['category', payload.categories ?? []],
    ['account', payload.accounts ?? []],
    ['budget', payload.budgets ?? []],
    ['project', payload.projects ?? []],
    ['recurring', payload.recurring ?? []],
    ['loan', payload.loans ?? []],
    ['settings', payload.settings ? [payload.settings] : []],
  ];
  let applied = 0;
  let conflicts = 0;
  for (const [entity, records] of groups) {
    const result = await applyRemoteRecords(entity, records);
    applied += result.applied;
    conflicts += result.conflicts;
  }
  return { applied, conflicts };
}

async function pushPending(userId: string): Promise<{ pushed: number; conflicts: number; error?: string }> {
  let pushed = 0;
  let conflicts = 0;
  for (let round = 0; round < 12; round += 1) {
    const rows = await pendingChanges(100);
    if (rows.length === 0) break;
    const changes: CloudChange[] = rows.map((row) => ({
      entity: row.entity,
      entityId: row.entityId,
      action: row.action,
      payload: row.payload,
      timestamp: row.timestamp,
      updatedAt: row.updatedAt,
    }));
    try {
      const response = await cloudBatch(changes);
      const entityById = new Map(rows.map((row) => [row.entityId, row.entity]));
      const grouped = new Map<SyncEntity, CloudRecord[]>();
      for (const record of response.records ?? []) {
        const entity = (record.entity as SyncEntity | undefined) ?? entityById.get(record.id);
        if (!entity) continue;
        const list = grouped.get(entity) ?? [];
        list.push(record);
        grouped.set(entity, list);
      }
      for (const [entity, records] of grouped) {
        const result = await applyRemoteRecords(entity, records);
        conflicts += result.conflicts;
      }
      await clearSyncedQueue(rows.map((row) => ({ key: row.key, timestamp: row.timestamp })));
      pushed += response.applied ?? rows.length;
      conflicts += response.conflicts ?? 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cloud sync failed.';
      await markQueueFailures(rows.map((row) => row.key), message);
      return { pushed, conflicts, error: message };
    }
    if (rows.length < 100) break;
  }
  writeSyncMeta(userId, { pushed, conflicts });
  return { pushed, conflicts };
}

async function performSync(userId: string): Promise<SyncResult> {
  const startedAt = new Date().toISOString();
  if (!cloudReady()) {
    return { ok: false, pushed: 0, pulled: 0, conflicts: 0, pending: await pendingCount(), error: 'No cloud account is linked.' };
  }
  const pushed = await pushPending(userId);
  if (pushed.error) {
    const pending = await pendingCount();
    writeSyncMeta(userId, { lastAttemptAt: startedAt, lastError: pushed.error, conflicts: pushed.conflicts });
    const result: SyncResult = { ok: false, pushed: pushed.pushed, pulled: 0, conflicts: pushed.conflicts, pending, error: pushed.error };
    dispatchReport(result);
    return result;
  }
  let pulled = 0;
  let pullConflicts = 0;
  let serverTime = new Date().toISOString();
  try {
    const payload = await cloudExport();
    serverTime = payload.serverTime || serverTime;
    const merged = await mergeExport(payload);
    pulled = merged.applied;
    pullConflicts = merged.conflicts;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Cloud data could not be downloaded.';
    const pending = await pendingCount();
    writeSyncMeta(userId, { lastAttemptAt: startedAt, lastError: message, conflicts: pushed.conflicts + pullConflicts });
    const result: SyncResult = { ok: false, pushed: pushed.pushed, pulled: 0, conflicts: pushed.conflicts + pullConflicts, pending, error: message };
    dispatchReport(result);
    return result;
  }
  const pending = await pendingCount();
  const meta = writeSyncMeta(userId, {
    lastSyncAt: serverTime,
    lastAttemptAt: startedAt,
    lastError: undefined,
    conflicts: pushed.conflicts + pullConflicts,
    pulled,
  });
  const result: SyncResult = {
    ok: true,
    pushed: pushed.pushed,
    pulled,
    conflicts: pushed.conflicts + pullConflicts,
    pending,
    lastSyncAt: meta.lastSyncAt,
  };
  dispatchReport(result);
  return result;
}

export function syncWithCloud(userId: string): Promise<SyncResult> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = performSync(userId).catch(async (error: unknown): Promise<SyncResult> => {
    const message = error instanceof Error ? error.message : 'Cloud sync failed.';
    const result: SyncResult = {
      ok: false,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      pending: await pendingCount(),
      error: message,
    };
    writeSyncMeta(userId, { lastAttemptAt: new Date().toISOString(), lastError: message });
    dispatchReport(result);
    return result;
  }).finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

export function hasPendingSync(): Promise<boolean> {
  return pendingCount().then((count) => count > 0);
}
