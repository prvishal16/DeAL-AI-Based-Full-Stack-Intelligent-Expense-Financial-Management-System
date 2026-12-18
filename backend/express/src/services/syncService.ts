import type { Model } from 'mongoose';
import { Account } from '../models/Account';
import { AppSettings } from '../models/AppSettings';
import { Budget } from '../models/Budget';
import { Category } from '../models/Category';
import { Loan } from '../models/Loan';
import { Project } from '../models/Project';
import { RecurringItem } from '../models/RecurringItem';
import { SyncState } from '../models/SyncState';
import { Transaction } from '../models/Transaction';
import { buildImportHash } from './dedupe';

export const SYNC_ENTITIES = [
  'transaction', 'category', 'account', 'budget', 'project', 'recurring', 'loan', 'settings',
] as const;

export type SyncEntity = typeof SYNC_ENTITIES[number];
export type SyncAction = 'create' | 'update' | 'delete' | 'upsert';

export interface SyncChange {
  entity: SyncEntity;
  entityId: string;
  action: SyncAction;
  payload?: Record<string, unknown>;
  timestamp?: string;
  updatedAt?: string;
}

export interface SyncOutcome {
  entity: SyncEntity;
  record: Record<string, unknown> | null;
  conflict: boolean;
  deleted: boolean;
  duplicate: boolean;
  created: boolean;
}

const ENTITY_MODEL: Record<SyncEntity, Model<Record<string, unknown>>> = {
  transaction: Transaction,
  category: Category,
  account: Account,
  budget: Budget,
  project: Project,
  recurring: RecurringItem,
  loan: Loan,
  settings: AppSettings,
};

export function isSyncEntity(value: unknown): value is SyncEntity {
  return typeof value === 'string' && (SYNC_ENTITIES as readonly string[]).includes(value);
}

function nowIso(): string {
  return new Date().toISOString();
}

function timestampOf(value: unknown): number {
  const parsed = Date.parse(typeof value === 'string' ? value : '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function clean(record: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!record) return null;
  const copy: Record<string, unknown> = { ...record };
  delete copy._id;
  delete copy.__v;
  delete copy.userId;
  return copy;
}

export function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitize(item));
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      if (key.startsWith('$') || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      output[key] = sanitize(item);
    }
    return output;
  }
  return value;
}

function sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const copy = sanitize(payload) as Record<string, unknown>;
  delete copy._id;
  delete copy.__v;
  delete copy.userId;
  return copy;
}

async function findRecord(userId: string, entity: SyncEntity, id: string) {
  return ENTITY_MODEL[entity].findOne({ userId, id }).lean() as Promise<Record<string, unknown> | null>;
}

async function saveRecord(
  userId: string,
  entity: SyncEntity,
  id: string,
  payload: Record<string, unknown>,
): Promise<{ created: boolean; record: Record<string, unknown> }> {
  const existing = await ENTITY_MODEL[entity].findOne({ userId, id }).select('_id').lean();
  await ENTITY_MODEL[entity].updateOne(
    { userId, id },
    { $set: { ...payload, id, userId } },
    { upsert: true, setDefaultsOnInsert: true },
  );
  const record = await ENTITY_MODEL[entity].findOne({ userId, id }).lean() as Record<string, unknown> | null;
  return { created: !existing, record: clean(record) ?? { ...payload, id, userId } };
}

export async function applyChange(userId: string, change: SyncChange): Promise<SyncOutcome> {
  const entity = change.entity;
  const id = change.entityId;
  const incomingTime = change.updatedAt || change.timestamp || nowIso();
  const base = { entity, record: null as Record<string, unknown> | null, conflict: false, deleted: false, duplicate: false, created: false };

  if (!id) return { ...base, conflict: true };

  if (change.action === 'delete') {
    const existing = await findRecord(userId, entity, id);
    if (existing && timestampOf(existing.updatedAt) > timestampOf(incomingTime)) {
      return { ...base, record: clean(existing), conflict: true };
    }
    const tombstone = { id, userId, updatedAt: incomingTime, deletedAt: incomingTime };
    await ENTITY_MODEL[entity].updateOne({ userId, id }, { $set: tombstone }, { upsert: true });
    return { ...base, deleted: true, created: !existing, record: clean(tombstone) };
  }

  const payload = sanitizePayload(change.payload ?? {});
  const incomingUpdated = typeof payload.updatedAt === 'string' ? payload.updatedAt : incomingTime;

  if (entity === 'transaction') {
    const importHash = typeof payload.importHash === 'string' && payload.importHash
      ? payload.importHash
      : buildImportHash(payload);
    const duplicate = await Transaction.findOne({
      userId,
      importHash,
      id: { $ne: id },
      deletedAt: null,
    }).lean() as Record<string, unknown> | null;
    if (duplicate) {
      const tombstone = {
        id,
        userId,
        updatedAt: nowIso(),
        deletedAt: nowIso(),
        importHash,
        duplicateOf: duplicate.id,
      };
      await Transaction.updateOne({ userId, id }, { $set: tombstone }, { upsert: true });
      return { ...base, deleted: true, duplicate: true, record: clean(tombstone) };
    }
    payload.importHash = importHash;
  }

  const existing = await findRecord(userId, entity, id);
  if (existing && timestampOf(existing.updatedAt) > timestampOf(incomingUpdated)) {
    return { ...base, record: clean(existing), conflict: true };
  }

  const document = {
    ...payload,
    id,
    userId,
    updatedAt: incomingUpdated,
    deletedAt: null,
  };
  const saved = await saveRecord(userId, entity, id, document);
  return { ...base, created: saved.created, record: clean(saved.record) };
}

export async function applyBatch(userId: string, changes: SyncChange[]): Promise<{
  applied: number;
  deleted: number;
  conflicts: number;
  records: Record<string, unknown>[];
  outcomes: SyncOutcome[];
}> {
  const records: Record<string, unknown>[] = [];
  const outcomes: SyncOutcome[] = [];
  let applied = 0;
  let deleted = 0;
  let conflicts = 0;

  for (const change of changes.slice(0, 500)) {
    if (!isSyncEntity(change.entity) || !change.entityId) {
      conflicts += 1;
      continue;
    }
    const outcome = await applyChange(userId, { ...change, entity: change.entity });
    outcomes.push(outcome);
    if (outcome.conflict) conflicts += 1;
    if (outcome.deleted) deleted += 1;
    if (!outcome.conflict) applied += 1;
    if (outcome.record) {
      records.push({ ...outcome.record, entity: change.entity });
    }
  }

  const serverTime = nowIso();
  await SyncState.findOneAndUpdate(
    { userId },
    { $set: { lastSyncAt: serverTime } },
    { upsert: true },
  );

  return { applied, deleted, conflicts, records, outcomes };
}

export async function exportData(userId: string) {
  const [
    transactions, categories, accounts, budgets, projects, recurring, loans, settings,
  ] = await Promise.all([
    Transaction.find({ userId, deletedAt: null }).lean(),
    Category.find({ userId, deletedAt: null }).lean(),
    Account.find({ userId, deletedAt: null }).lean(),
    Budget.find({ userId, deletedAt: null }).lean(),
    Project.find({ userId, deletedAt: null }).lean(),
    RecurringItem.find({ userId, deletedAt: null }).lean(),
    Loan.find({ userId, deletedAt: null }).lean(),
    AppSettings.findOne({ userId, deletedAt: null }).lean(),
  ]);

  const serverTime = nowIso();
  await SyncState.findOneAndUpdate({ userId }, { $set: { lastSyncAt: serverTime } }, { upsert: true });

  return {
    transactions: transactions.map((record) => clean(record)),
    categories: categories.map((record) => clean(record)),
    accounts: accounts.map((record) => clean(record)),
    budgets: budgets.map((record) => clean(record)),
    projects: projects.map((record) => clean(record)),
    recurring: recurring.map((record) => clean(record)),
    loans: loans.map((record) => clean(record)),
    settings: clean(settings),
    serverTime,
  };
}

export async function syncStatus(userId: string) {
  const [transactions, categories, accounts, budgets, projects, recurring, loans, state] = await Promise.all([
    Transaction.countDocuments({ userId, deletedAt: null }),
    Category.countDocuments({ userId, deletedAt: null }),
    Account.countDocuments({ userId, deletedAt: null }),
    Budget.countDocuments({ userId, deletedAt: null }),
    Project.countDocuments({ userId, deletedAt: null }),
    RecurringItem.countDocuments({ userId, deletedAt: null }),
    Loan.countDocuments({ userId, deletedAt: null }),
    SyncState.findOne({ userId }).lean(),
  ]);
  return {
    lastSyncAt: state?.lastSyncAt ?? null,
    counts: { transactions, categories, accounts, budgets, projects, recurring, loans },
    serverTime: nowIso(),
  };
}
