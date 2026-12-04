import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/db';
import { clearSyncQueue, enqueueChange, pendingCount } from './syncQueue';

describe('syncQueue cloud opt-in gate', () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearSyncQueue();
  });

  afterEach(async () => {
    localStorage.clear();
    await clearSyncQueue();
  });

  it('does not queue local-only changes', async () => {
    await enqueueChange('transaction', 'local-only-1', 'create', { id: 'local-only-1' });
    expect(await pendingCount()).toBe(0);
    expect(await db.syncQueue.count()).toBe(0);
  });

  it('queues changes once a cloud URL is configured', async () => {
    localStorage.setItem('deal-cloud-api-url', 'http://localhost:3000');
    await enqueueChange('transaction', 'cloud-1', 'create', { id: 'cloud-1' });
    expect(await pendingCount()).toBe(1);
    expect((await db.syncQueue.get('transaction:cloud-1'))?.action).toBe('create');
  });
});
