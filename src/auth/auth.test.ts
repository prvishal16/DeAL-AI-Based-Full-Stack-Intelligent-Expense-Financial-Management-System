import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { KassenklarDB, db, setActiveDatabase, userDbName } from '../db/db';
import { transaction } from '../test/fixtures';
import { decodeGoogleCredential } from './google';
import { authDb } from './registry';
import {
  migrateGuestData,
  registerWithPassword,
  resetPasswordWithCode,
  signInWithPassword,
  userById,
} from './service';
import { clearSession, readSession } from './session';
import { normalizeRecoveryCode, passwordProblem } from './crypto';

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

describe('local auth', () => {
  beforeEach(async () => {
    clearSession();
    try {
      localStorage.clear();
    } catch {
      // Storage can be blocked in some test environments.
    }
    await authDb.delete();
    await authDb.open();
  });

  it('creates a hashed local account, a session and eight one-time codes', async () => {
    const result = await registerWithPassword({ name: 'Alex', email: 'Alex@Example.com', password: 'Secret123' });
    expect(result.recoveryCodes).toHaveLength(8);
    expect(result.user.email).toBe('Alex@Example.com');
    expect(result.user.emailNormalized).toBe('alex@example.com');
    expect(result.user.passwordHash).toBeTruthy();
    expect(result.user.passwordHash).not.toContain('Secret123');
    expect(result.user.iterations).toBe(310_000);
    expect(result.user.recoveryCodes).toHaveLength(8);
    expect(result.user.recoveryCodes.every((code) => code.hash.length === 64 && !code.usedAt)).toBe(true);
    expect(readSession()?.userId).toBe(result.user.id);
    expect((await userById(result.user.id)).name).toBe('Alex');
  });

  it('rejects duplicates and weak passwords and verifies the correct password', async () => {
    await registerWithPassword({ name: 'Alex', email: 'alex@example.com', password: 'Secret123' });
    await expect(registerWithPassword({ name: 'Other', email: 'ALEX@example.com', password: 'Secret456' })).rejects.toThrow(/already exists/i);
    await expect(registerWithPassword({ name: 'Weak', email: 'weak@example.com', password: 'short' })).rejects.toThrow(/8 characters/i);
    expect(passwordProblem('Secret123')).toBeNull();
    expect(passwordProblem('secret')).toMatch(/8 characters/);
    expect(passwordProblem('secretpass')).toMatch(/number/);

    await expect(signInWithPassword('alex@example.com', 'Wrong1234')).rejects.toThrow(/incorrect/i);
    const session = await signInWithPassword('alex@example.com', 'Secret123');
    expect(session.email).toBe('alex@example.com');
    expect(readSession()?.userId).toBe(session.userId);
  });

  it('resets the password once with a recovery code and invalidates that code', async () => {
    const { user, recoveryCodes } = await registerWithPassword({ name: 'Alex', email: 'alex@example.com', password: 'Secret123' });
    const session = await resetPasswordWithCode('alex@example.com', recoveryCodes[0].toLowerCase(), 'NewSecret456');
    expect(session.userId).toBe(user.id);
    await expect(signInWithPassword('alex@example.com', 'Secret123')).rejects.toThrow(/incorrect/i);
    await expect(signInWithPassword('alex@example.com', 'NewSecret456')).resolves.toMatchObject({ userId: user.id });

    const stored = await userById(user.id);
    expect(stored.recoveryCodes[0].usedAt).toBeTruthy();
    await expect(resetPasswordWithCode('alex@example.com', recoveryCodes[1], 'Another789')).resolves.toBeTruthy();
    await expect(resetPasswordWithCode('alex@example.com', recoveryCodes[1], 'Reuse7890')).rejects.toThrow(/used/i);
    expect(normalizeRecoveryCode(recoveryCodes[0])).toBe(recoveryCodes[0].replace('-', ''));
  });

  it('decodes Google identity tokens in the browser only', () => {
    const payload = decodeGoogleCredential(jwt({ sub: 'google-1', email: 'g@example.com', name: 'G', exp: Math.floor(Date.now() / 1000) + 60 }));
    expect(payload).toMatchObject({ sub: 'google-1', email: 'g@example.com' });
    expect(() => decodeGoogleCredential('not-a-token')).toThrow(/unreadable/i);
    expect(() => decodeGoogleCredential(jwt({ sub: 'google-1', email: 'g@example.com', exp: 10 }))).toThrow(/expired/i);
  });

  it('keeps each account ledger in its own database', async () => {
    setActiveDatabase();
    await db.delete();
    await db.open();
    const a = new KassenklarDB(userDbName('account-a'));
    const b = new KassenklarDB(userDbName('account-b'));
    await a.open();
    await b.open();
    await a.transactions.put(transaction({ id: 'tx-a' }));
    await b.transactions.put(transaction({ id: 'tx-b' }));
    await db.transactions.put(transaction({ id: 'tx-guest' }));

    setActiveDatabase(userDbName('account-a'));
    expect((await db.transactions.toArray()).map((row) => row.id)).toEqual(['tx-a']);
    setActiveDatabase(userDbName('account-b'));
    expect((await db.transactions.toArray()).map((row) => row.id)).toEqual(['tx-b']);
    setActiveDatabase();
    expect((await db.transactions.toArray()).map((row) => row.id)).toEqual(['tx-guest']);

    a.close();
    b.close();
    await Dexie.delete(userDbName('account-a'));
    await Dexie.delete(userDbName('account-b'));
  });

  it('copies guest data into the first account without deleting the guest copy', async () => {
    setActiveDatabase();
    await db.delete();
    await db.open();
    await db.transactions.put(transaction({ id: 'legacy-tx', description: 'Old guest expense' }));
    const targetName = userDbName('migration-target');
    expect(await migrateGuestData(targetName)).toBe(true);

    const target = new KassenklarDB(targetName);
    await target.open();
    expect((await target.transactions.get('legacy-tx'))?.description).toBe('Old guest expense');
    expect(await db.transactions.count()).toBe(1);
    target.close();
    await Dexie.delete(targetName);
  });
});
