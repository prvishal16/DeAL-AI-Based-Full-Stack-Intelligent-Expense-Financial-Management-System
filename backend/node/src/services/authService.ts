import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import { env } from '../config/env';
import { User } from '../models/User';
import { ApiError } from '../middleware/error';
import { accessTokenSeconds, signAccessToken, signRefreshToken, verifyRefreshToken } from '../middleware/auth';

const REFRESH_COOKIE = 'deal_refresh';
const BCRYPT_ROUNDS = 12;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function publicUser(user: {
  _id: unknown;
  email: string;
  name: string;
  plan?: string;
  createdAt?: Date;
}) {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    plan: user.plan ?? 'free',
    createdAt: user.createdAt?.toISOString?.() ?? new Date().toISOString(),
  };
}

export function authPayload(user: {
  _id: unknown;
  email: string;
  name: string;
  plan?: string;
  createdAt?: Date;
}) {
  return {
    user: publicUser(user),
    accessToken: signAccessToken(user),
    refreshToken: signRefreshToken(user),
    expiresIn: accessTokenSeconds(),
  };
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.isProduction ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    domain: env.cookieDomain,
    path: '/api/auth',
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.isProduction ? 'none' : 'lax',
    domain: env.cookieDomain,
    path: '/api/auth',
  });
}

export async function registerUser(input: { email?: string; password?: string; name?: string }) {
  const email = normalizeEmail(input.email ?? '');
  const password = input.password ?? '';
  const name = (input.name ?? '').trim() || email.split('@')[0] || 'DeAl user';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError(400, 'Enter a valid email address.');
  if (password.length < 8) throw new ApiError(400, 'Password must be at least 8 characters.');
  if (Buffer.byteLength(password, 'utf8') > 72) throw new ApiError(400, 'Password must be at most 72 bytes.');
  const existing = await User.findOne({ email });
  if (existing) throw new ApiError(409, 'An account with this email already exists.');
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await User.create({ email, name, passwordHash, plan: 'free' });
  return authPayload(user);
}

export async function loginUser(input: { email?: string; password?: string }) {
  const email = normalizeEmail(input.email ?? '');
  const password = input.password ?? '';
  const user = await User.findOne({ email }).select('+passwordHash');
  if (!user) throw new ApiError(401, 'Email or password is incorrect.');
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw new ApiError(401, 'Email or password is incorrect.');
  return authPayload(user);
}

export async function refreshSession(token?: string) {
  if (!token) throw new ApiError(401, 'Missing refresh token.');
  const claims = verifyRefreshToken(token);
  const user = await User.findById(claims.sub);
  if (!user) throw new ApiError(401, 'Account no longer exists.');
  return authPayload(user);
}

export async function getCurrentUser(userId: string) {
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'Account not found.');
  return publicUser(user);
}

export const REFRESH_COOKIE_NAME = REFRESH_COOKIE;
