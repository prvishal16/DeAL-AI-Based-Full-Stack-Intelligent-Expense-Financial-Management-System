import Dexie from 'dexie';
import { GUEST_DB_NAME, KassenklarDB, userDbName } from '../db/db';
import { clearCloudSession, cloudLogin, cloudRegister } from '../lib/cloudClient';
import {
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  isValidEmail,
  normalizeEmail,
  normalizeRecoveryCode,
  passwordProblem,
  randomBase64,
  randomId,
  verifyPasswordHash,
} from './crypto';
import { sendRecoveryCodesEmail } from './email';
import { decodeGoogleCredential, GOOGLE_CLIENT_ID } from './google';
import { deleteUserRecord, findUserByEmail, findUserByGoogleId, putUser, authDb } from './registry';
import { clearSession, sessionForUser, setGuestMode, writeSession } from './session';
import type { AuthSession, AuthUser } from './types';

const THROTTLE_KEY = 'deal-auth-throttle';
const MAX_ATTEMPTS = 5;
const LOCK_MS = 30_000;

export class AuthError extends Error {}

function throttleMap(): Record<string, { count: number; until: number }> {
  try {
    return JSON.parse(localStorage.getItem(THROTTLE_KEY) ?? '{}') as Record<string, { count: number; until: number }>;
  } catch {
    return {};
  }
}

function saveThrottle(map: Record<string, { count: number; until: number }>): void {
  try {
    localStorage.setItem(THROTTLE_KEY, JSON.stringify(map));
  } catch {
    // Rate limiting is best effort when storage is blocked.
  }
}

function assertNotThrottled(emailNormalized: string): void {
  const entry = throttleMap()[emailNormalized];
  if (entry && entry.until > Date.now()) {
    const seconds = Math.ceil((entry.until - Date.now()) / 1000);
    throw new AuthError(`Too many attempts. Try again in ${seconds} seconds.`);
  }
}

function recordFailure(emailNormalized: string): void {
  const map = throttleMap();
  const previous = map[emailNormalized];
  const count = (previous?.count ?? 0) + 1;
  map[emailNormalized] = {
    count: count >= MAX_ATTEMPTS ? 0 : count,
    until: count >= MAX_ATTEMPTS ? Date.now() + LOCK_MS : 0,
  };
  saveThrottle(map);
}

function clearFailures(emailNormalized: string): void {
  const map = throttleMap();
  delete map[emailNormalized];
  saveThrottle(map);
}

function assertPassword(password: string): void {
  const problem = passwordProblem(password);
  if (problem) throw new AuthError(problem);
}

function cloudConfigured(): boolean {
  const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  return Boolean(url);
}

function tryCloudAccount(email: string, password: string, name: string, create: boolean): void {
  if (!cloudConfigured() || !navigator.onLine) return;
  void (async () => {
    try {
      if (create) {
        try {
          await cloudRegister(name, email, password);
        } catch {
          await cloudLogin(email, password);
        }
      } else {
        await cloudLogin(email, password);
      }
    } catch {
      return;
    }
  })();
}

async function recoveryCodeRecords(salt: string, codes: string[], createdAt: string) {
  return Promise.all(codes.map(async (code) => ({
    id: randomId('rc'),
    hash: await hashRecoveryCode(code, salt),
    createdAt,
  })));
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface AuthResult {
  session: AuthSession;
  user: AuthUser;
  recoveryCodes: string[];
}

export async function registerWithPassword(input: RegisterInput): Promise<AuthResult> {
  const email = input.email.trim();
  if (!isValidEmail(email)) throw new AuthError('Enter a valid email address.');
  assertPassword(input.password);
  const emailNormalized = normalizeEmail(email);
  if (await findUserByEmail(emailNormalized)) {
    throw new AuthError('An account with this email already exists. Sign in instead.');
  }
  const { salt, iterations, passwordHash } = await hashPassword(input.password);
  const now = new Date().toISOString();
  const recoveryCodes = generateRecoveryCodes();
  const recoverySalt = randomBase64(16);
  const user: AuthUser = {
    id: randomId('user'),
    name: input.name.trim() || email.split('@')[0],
    email,
    emailNormalized,
    salt,
    passwordHash,
    recoverySalt,
    iterations,
    provider: 'password',
    recoveryCodes: await recoveryCodeRecords(recoverySalt, recoveryCodes, now),
    createdAt: now,
    updatedAt: now,
  };
  await putUser(user);
  const session = sessionForUser(user);
  writeSession(session);
  await migrateGuestData(userDbName(user.id)).catch(() => false);
  await sendRecoveryCodesEmail(user.email, user.name, recoveryCodes).catch(() => false);
  tryCloudAccount(user.email, input.password, user.name, true);
  return { session, user, recoveryCodes };
}

export async function signInWithPassword(email: string, password: string): Promise<AuthSession> {
  const emailNormalized = normalizeEmail(email);
  assertNotThrottled(emailNormalized);
  const user = await findUserByEmail(emailNormalized);
  if (!user || !user.passwordHash) {
    recordFailure(emailNormalized);
    throw new AuthError(
      user
        ? 'This account uses Google sign-in. Continue with Google or reset with a recovery code.'
        : 'Email or password is incorrect.',
    );
  }
  const valid = await verifyPasswordHash(password, user.salt, user.passwordHash, user.iterations);
  if (!valid) {
    recordFailure(emailNormalized);
    throw new AuthError('Email or password is incorrect.');
  }
  clearFailures(emailNormalized);
  const session = sessionForUser(user);
  writeSession(session);
  tryCloudAccount(user.email, password, user.name, false);
  return session;
}

export async function resetPasswordWithCode(email: string, code: string, newPassword: string): Promise<AuthSession> {
  assertPassword(newPassword);
  const user = await findUserByEmail(normalizeEmail(email));
  if (!user) throw new AuthError('No account matches that email and recovery code.');
  const normalizedCode = normalizeRecoveryCode(code);
  if (normalizedCode.length < 6) throw new AuthError('Enter one of your recovery codes.');
  let matchedIndex = -1;
  const recoverySalt = user.recoverySalt ?? user.salt;
  for (let index = 0; index < user.recoveryCodes.length; index += 1) {
    const record = user.recoveryCodes[index];
    if (record.usedAt) continue;
    if ((await hashRecoveryCode(normalizedCode, recoverySalt)) === record.hash) {
      matchedIndex = index;
      break;
    }
  }
  if (matchedIndex < 0) throw new AuthError('That recovery code is not valid or was already used.');
  const { salt, iterations, passwordHash } = await hashPassword(newPassword);
  const now = new Date().toISOString();
  const updated: AuthUser = {
    ...user,
    salt,
    iterations,
    passwordHash,
    recoveryCodes: user.recoveryCodes.map((record, index) =>
      index === matchedIndex ? { ...record, usedAt: now } : record,
    ),
    updatedAt: now,
  };
  await putUser(updated);
  const session = sessionForUser(updated);
  writeSession(session);
  return session;
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  const user = await userById(userId);
  assertPassword(newPassword);
  if (user.passwordHash) {
    const valid = await verifyPasswordHash(currentPassword, user.salt, user.passwordHash, user.iterations);
    if (!valid) throw new AuthError('Current password is incorrect.');
  }
  const { salt, iterations, passwordHash } = await hashPassword(newPassword);
  await putUser({ ...user, salt, iterations, passwordHash, updatedAt: new Date().toISOString() });
}

export async function regenerateRecoveryCodes(userId: string, currentPassword: string): Promise<string[]> {
  const user = await userById(userId);
  if (user.passwordHash) {
    const valid = await verifyPasswordHash(currentPassword, user.salt, user.passwordHash, user.iterations);
    if (!valid) throw new AuthError('Current password is incorrect.');
  }
  const codes = generateRecoveryCodes();
  await putUser({
    ...user,
    recoveryCodes: await recoveryCodeRecords(user.recoverySalt ?? user.salt, codes, new Date().toISOString()),
    updatedAt: new Date().toISOString(),
  });
  await sendRecoveryCodesEmail(user.email, user.name, codes).catch(() => false);
  return codes;
}

export async function updateUserName(userId: string, name: string): Promise<AuthUser> {
  const user = await userById(userId);
  const updated = { ...user, name: name.trim() || user.name, updatedAt: new Date().toISOString() };
  await putUser(updated);
  const session = sessionForUser(updated);
  writeSession(session);
  return updated;
}

export async function userById(userId: string): Promise<AuthUser> {
  const user = await authDb.users.get(userId);
  if (!user) throw new AuthError('This account is no longer stored on this device. Create it again or sign in.');
  return user;
}

export async function signInWithGoogleCredential(credential: string): Promise<AuthResult> {
  const payload = decodeGoogleCredential(credential);
  if (!GOOGLE_CLIENT_ID) throw new AuthError('Google sign-in needs VITE_GOOGLE_CLIENT_ID.');
  if (!payload.email) throw new AuthError('Google did not share an email address.');
  const emailNormalized = normalizeEmail(payload.email);
  let user = await findUserByGoogleId(payload.sub);
  if (!user) user = await findUserByEmail(emailNormalized);
  let recoveryCodes: string[] = [];
  if (!user) {
    const now = new Date().toISOString();
    const salt = randomBase64(16);
    const recoverySalt = randomBase64(16);
    recoveryCodes = generateRecoveryCodes();
    user = {
      id: randomId('user'),
      name: (payload.name ?? payload.email.split('@')[0]).trim(),
      email: payload.email,
      emailNormalized,
      salt,
      passwordHash: null,
      recoverySalt,
      iterations: 310_000,
      googleId: payload.sub,
      provider: 'google',
      recoveryCodes: await recoveryCodeRecords(recoverySalt, recoveryCodes, now),
      createdAt: now,
      updatedAt: now,
    };
    await putUser(user);
    await migrateGuestData(userDbName(user.id)).catch(() => false);
    await sendRecoveryCodesEmail(user.email, user.name, recoveryCodes).catch(() => false);
  } else if (!user.googleId) {
    user = { ...user, googleId: payload.sub, provider: 'google', updatedAt: new Date().toISOString() };
    await putUser(user);
  }
  const session = sessionForUser(user);
  writeSession(session);
  return { session, user, recoveryCodes };
}

export async function deleteAccount(userId: string): Promise<void> {
  await Dexie.delete(userDbName(userId));
  await deleteUserRecord(userId);
  clearSession();
  setGuestMode(false);
}

export function signOut(): void {
  clearSession();
  setGuestMode(false);
  clearCloudSession();
}

export async function migrateGuestData(targetName: string): Promise<boolean> {
  if (targetName === GUEST_DB_NAME) return false;
  const source = new KassenklarDB(GUEST_DB_NAME);
  const target = new KassenklarDB(targetName);
  try {
    await source.open();
    await target.open();
    const counts = await Promise.all(source.tables.map((table) => table.count().catch(() => 0)));
    const hasUserData = source.tables.some((table, index) => table.name !== 'settings' && counts[index] > 0);
    if (!hasUserData) return false;
    const targetTransactions = await target.transactions.count().catch(() => 0);
    if (targetTransactions > 0) return false;
    for (const table of source.tables) {
      if (table.name === 'settings') continue;
      const rows = await table.toArray();
      if (rows.length === 0) continue;
      await target.table(table.name).bulkPut(rows as never[]);
    }
    return true;
  } catch {
    return false;
  } finally {
    source.close();
    target.close();
  }
}
