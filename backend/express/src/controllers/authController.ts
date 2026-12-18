import type { Request, Response } from 'express';
import { ApiError } from '../middleware/error';
import {
  clearRefreshCookie,
  getCurrentUser,
  loginUser,
  refreshSession,
  registerUser,
  setRefreshCookie,
} from '../services/authService';

export async function register(req: Request, res: Response): Promise<void> {
  const payload = await registerUser(req.body ?? {});
  setRefreshCookie(res, payload.refreshToken);
  res.status(201).json(payload);
}

export async function login(req: Request, res: Response): Promise<void> {
  const payload = await loginUser(req.body ?? {});
  setRefreshCookie(res, payload.refreshToken);
  res.json(payload);
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const token = (req.body?.refreshToken as string | undefined)
    ?? (req.cookies?.deal_refresh as string | undefined);
  const payload = await refreshSession(token);
  setRefreshCookie(res, payload.refreshToken);
  res.json(payload);
}

export async function me(req: Request, res: Response): Promise<void> {
  if (!req.user) throw new ApiError(401, 'Authentication required.');
  res.json({ user: await getCurrentUser(req.user.id) });
}

export async function logout(_req: Request, res: Response): Promise<void> {
  clearRefreshCookie(res);
  res.json({ ok: true });
}
