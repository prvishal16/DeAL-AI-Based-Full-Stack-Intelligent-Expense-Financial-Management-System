import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Model } from 'mongoose';
import { ApiError } from '../middleware/error';
import { sanitize } from '../services/syncService';

function userIdOf(req: Request): string {
  if (!req.user) throw new ApiError(401, 'Authentication required.');
  return req.user.id;
}

function clean(record: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!record) return null;
  const copy = { ...record };
  delete copy._id;
  delete copy.__v;
  delete copy.userId;
  return copy;
}

function payloadOf(req: Request): Record<string, unknown> {
  return sanitize(req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
}

export function createResourceController(model: Model<Record<string, unknown>>) {
  return {
    async list(req: Request, res: Response): Promise<void> {
      const items = await model.find({ userId: userIdOf(req), deletedAt: null }).sort({ updatedAt: -1 }).lean();
      res.json({ items: items.map((item) => clean(item)) });
    },

    async create(req: Request, res: Response): Promise<void> {
      const userId = userIdOf(req);
      const payload = payloadOf(req);
      const now = new Date().toISOString();
      const id = typeof payload.id === 'string' && payload.id ? payload.id : randomUUID();
      const record = await model.findOneAndUpdate(
        { userId, id },
        {
          $set: {
            ...payload,
            id,
            userId,
            createdAt: payload.createdAt ?? now,
            updatedAt: payload.updatedAt ?? now,
            deletedAt: null,
          },
        },
        { upsert: true, new: true, lean: true },
      );
      res.status(201).json(clean(record as unknown as Record<string, unknown>));
    },

    async update(req: Request, res: Response): Promise<void> {
      const userId = userIdOf(req);
      const safe = payloadOf(req);
      delete safe._id;
      delete safe.userId;
      delete safe.__v;
      const record = await model.findOneAndUpdate(
        { userId, id: req.params.id },
        { $set: { ...safe, id: req.params.id, userId, updatedAt: new Date().toISOString(), deletedAt: null } },
        { new: true, lean: true },
      );
      if (!record) throw new ApiError(404, 'Record not found.');
      res.json(clean(record as unknown as Record<string, unknown>));
    },

    async remove(req: Request, res: Response): Promise<void> {
      const now = new Date().toISOString();
      const record = await model.findOneAndUpdate(
        { userId: userIdOf(req), id: req.params.id },
        { $set: { deletedAt: now, updatedAt: now } },
        { new: true, lean: true },
      );
      if (!record) throw new ApiError(404, 'Record not found.');
      res.status(204).end();
    },
  };
}
