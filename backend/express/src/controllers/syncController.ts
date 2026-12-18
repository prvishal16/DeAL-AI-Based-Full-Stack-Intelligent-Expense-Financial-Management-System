import type { Request, Response } from 'express';
import { ApiError } from '../middleware/error';
import { emitToUser } from '../sockets';
import {
  applyBatch,
  exportData,
  syncStatus,
  type SyncChange,
} from '../services/syncService';

function userIdOf(req: Request): string {
  if (!req.user) throw new ApiError(401, 'Authentication required.');
  return req.user.id;
}

export async function batch(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const changes = Array.isArray(req.body?.changes) ? req.body.changes as SyncChange[] : null;
  if (!changes) throw new ApiError(400, 'Expected a changes array.');
  if (changes.length > 500) throw new ApiError(413, 'Sync batches are limited to 500 changes.');

  const result = await applyBatch(userId, changes);
  for (const outcome of result.outcomes) {
    if (outcome.entity !== 'transaction' || !outcome.record) continue;
    const event = outcome.created ? 'transaction:created' : 'transaction:updated';
    emitToUser(userId, event, outcome.record);
  }
  emitToUser(userId, 'sync:complete', {
    applied: result.applied,
    deleted: result.deleted,
    conflicts: result.conflicts,
    serverTime: new Date().toISOString(),
  });
  res.json({
    applied: result.applied,
    deleted: result.deleted,
    conflicts: result.conflicts,
    records: result.records,
    serverTime: new Date().toISOString(),
  });
}

export async function exportAll(req: Request, res: Response): Promise<void> {
  res.json(await exportData(userIdOf(req)));
}

export async function status(req: Request, res: Response): Promise<void> {
  const payload = await syncStatus(userIdOf(req));
  res.json({ ...payload, pending: 0 });
}


