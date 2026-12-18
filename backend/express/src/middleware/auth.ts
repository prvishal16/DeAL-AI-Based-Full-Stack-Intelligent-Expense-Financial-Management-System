import type { NextFunction, Request, Response } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { ApiError } from './error';

export interface AccessClaims {
  sub: string;
  email: string;
  name: string;
  type: 'access';
}

export interface RefreshClaims {
  sub: string;
  type: 'refresh';
}

export function signAccessToken(user: { _id: unknown; email: string; name: string }): string {
  return jwt.sign(
    { sub: String(user._id), email: user.email, name: user.name, type: 'access' } satisfies AccessClaims,
    env.accessSecret,
    { expiresIn: env.accessExpires as SignOptions['expiresIn'] },
  );
}

export function signRefreshToken(user: { _id: unknown }): string {
  return jwt.sign(
    { sub: String(user._id), type: 'refresh' } satisfies RefreshClaims,
    env.refreshSecret,
    { expiresIn: env.refreshExpires as SignOptions['expiresIn'] },
  );
}

export function accessTokenSeconds(): number {
  return 15 * 60;
}

export function verifyAccessToken(token: string): AccessClaims {
  const claims = jwt.verify(token, env.accessSecret) as AccessClaims;
  if (claims.type !== 'access' || !claims.sub) throw new ApiError(401, 'Invalid access token');
  return claims;
}

export function verifyRefreshToken(token: string): RefreshClaims {
  const claims = jwt.verify(token, env.refreshSecret) as RefreshClaims;
  if (claims.type !== 'refresh' || !claims.sub) throw new ApiError(401, 'Invalid refresh token');
  return claims;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next(new ApiError(401, 'Authentication required'));
    return;
  }
  try {
    const claims = verifyAccessToken(header.slice(7));
    req.user = { id: claims.sub, email: claims.email, name: claims.name };
    next();
  } catch {
    next(new ApiError(401, 'Session expired or invalid'));
  }
}
