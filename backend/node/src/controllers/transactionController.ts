import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { ApiError } from '../middleware/error';
import { Transaction } from '../models/Transaction';
import { emitToUser } from '../sockets';
import { applyChange, sanitize, type SyncChange } from '../services/syncService';

function userIdOf(req: Request): string {
  if (!req.user) throw new ApiError(401, 'Authentication required.');
  return req.user.id;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clean(record: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!record) return null;
  const copy = { ...record };
  delete copy._id;
  delete copy.__v;
  delete copy.userId;
  return copy;
}

function numeric(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function list(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const filter: Record<string, unknown> = { userId };
  if (req.query.includeDeleted !== 'true') filter.deletedAt = null;
  if (typeof req.query.type === 'string' && req.query.type) filter.type = req.query.type;
  if (typeof req.query.categoryId === 'string' && req.query.categoryId) filter.categoryId = req.query.categoryId;
  if (typeof req.query.accountId === 'string' && req.query.accountId) filter.accountId = req.query.accountId;
  if (typeof req.query.from === 'string' || typeof req.query.to === 'string') {
    const range: Record<string, string> = {};
    if (typeof req.query.from === 'string' && req.query.from) range.$gte = req.query.from;
    if (typeof req.query.to === 'string' && req.query.to) range.$lte = req.query.to;
    filter.date = range;
  }
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const pattern = new RegExp(escapeRegex(req.query.search.trim()), 'i');
    filter.$or = [{ description: pattern }, { merchant: pattern }, { notes: pattern }];
  }

  const limit = Math.min(500, Math.max(1, numeric(req.query.limit) ?? 100));
  const page = Math.max(1, numeric(req.query.page) ?? 1);
  const [items, total] = await Promise.all([
    Transaction.find(filter)
      .sort({ date: -1, updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Transaction.countDocuments(filter),
  ]);
  res.json({
    items: items.map((item) => clean(item)),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    limit,
  });
}

export async function getOne(req: Request, res: Response): Promise<void> {
  const record = await Transaction.findOne({ userId: userIdOf(req), id: req.params.id, deletedAt: null }).lean();
  if (!record) throw new ApiError(404, 'Transaction not found.');
  res.json(clean(record));
}

export async function create(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const payload = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const id = typeof payload.id === 'string' && payload.id ? payload.id : randomUUID();
  if (!payload.date || !payload.type || !Number.isFinite(Number(payload.amountMinor))) {
    throw new ApiError(400, 'date, type and amountMinor are required.');
  }
  if (typeof payload.description !== 'string' || !payload.description.trim()) {
    throw new ApiError(400, 'description is required.');
  }
  const now = new Date().toISOString();
  const change: SyncChange = {
    entity: 'transaction',
    entityId: id,
    action: 'create',
    payload: {
      ...payload,
      id,
      baseAmountMinor: payload.baseAmountMinor ?? payload.amountMinor,
      currency: payload.currency ?? 'EUR',
      baseCurrency: payload.baseCurrency ?? payload.currency ?? 'EUR',
      createdAt: payload.createdAt ?? now,
      updatedAt: payload.updatedAt ?? now,
    },
    timestamp: now,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : now,
  };
  const outcome = await applyChange(userId, change);
  if (outcome.duplicate) {
    res.status(409).json({ error: 'This transaction already exists in the cloud.', duplicateOf: outcome.record?.duplicateOf });
    return;
  }
  if (outcome.conflict) {
    res.status(409).json({ error: 'A newer version exists in the cloud.', transaction: outcome.record });
    return;
  }
  emitToUser(userId, 'transaction:created', outcome.record);
  res.status(201).json(outcome.record);
}

export async function update(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const existing = await Transaction.findOne({ userId, id: req.params.id });
  if (!existing) throw new ApiError(404, 'Transaction not found.');
  const safe = sanitize(req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  delete safe._id;
  delete safe.userId;
  delete safe.__v;
  const updatedAt = new Date().toISOString();
  const record = await Transaction.findOneAndUpdate(
    { userId, id: req.params.id },
    { $set: { ...safe, id: req.params.id, userId, updatedAt, deletedAt: null } },
    { new: true, lean: true },
  );
  emitToUser(userId, 'transaction:updated', clean(record as unknown as Record<string, unknown>));
  res.json(clean(record as unknown as Record<string, unknown>));
}

export async function remove(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  const updatedAt = new Date().toISOString();
  const record = await Transaction.findOneAndUpdate(
    { userId, id: req.params.id },
    { $set: { deletedAt: updatedAt, updatedAt } },
    { new: true, lean: true },
  );
  if (!record) throw new ApiError(404, 'Transaction not found.');
  emitToUser(userId, 'transaction:updated', clean(record as unknown as Record<string, unknown>));
  res.status(204).end();
}
