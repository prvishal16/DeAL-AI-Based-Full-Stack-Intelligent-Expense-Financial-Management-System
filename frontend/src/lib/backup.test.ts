import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  createBackupPayload,
  parseBackupFile,
  validatePayload,
} from './backup';
import { account } from '../test/fixtures';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterAll(() => {
  db.close();
});

describe('backup version 1', () => {
  it('creates and reads the stable version 1 format', async () => {
    await db.accounts.put(account);
    const payload = await createBackupPayload();
    expect(payload.format).toBe(BACKUP_FORMAT);
    expect(payload.version).toBe(BACKUP_VERSION);
    expect(payload.data.accounts).toHaveLength(1);
    const file = new File([JSON.stringify(payload)], 'kassenklar-backup.json', { type: 'application/json' });
    const parsed = await parseBackupFile(file);
    expect(parsed.data.accounts[0].name).toBe('Checking account');
  });

  it('rejects malformed and future payloads without crashing', () => {
    expect(() => validatePayload(null)).toThrow(/empty or invalid/i);
    expect(() => validatePayload({ format: 'something-else' })).toThrow(/unknown backup format/i);
    expect(() => validatePayload({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION + 1,
      data: {},
    })).toThrow(/unsupported backup version/i);
  });
});
