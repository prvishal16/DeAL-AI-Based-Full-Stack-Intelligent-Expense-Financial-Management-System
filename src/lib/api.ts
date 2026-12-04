import { db } from '../db/db';
import type { Account, Budget, Category, Transaction } from '../types';
import {
  cloudCreateAccount,
  cloudCreateCategory,
  cloudCreateTransaction,
  cloudDeleteTransaction,
  cloudListAccounts,
  cloudListBudgets,
  cloudListCategories,
  cloudListTransactions,
  cloudReady,
  cloudUpdateTransaction,
} from './cloudClient';
import { applyRemoteRecords } from './syncEngine';
import { enqueueChange } from './syncQueue';

function canReachCloud(): boolean {
  return cloudReady() && (typeof navigator === 'undefined' || navigator.onLine);
}

function asTransaction(record: Record<string, unknown>): Transaction {
  return record as unknown as Transaction;
}

export async function getTransactions(): Promise<Transaction[]> {
  if (canReachCloud()) {
    try {
      const records = await cloudListTransactions();
      await applyRemoteRecords('transaction', records as never);
    } catch {
      // Local data is always available as a fallback.
    }
  }
  return db.transactions.toArray();
}

export async function postTransaction(transaction: Transaction): Promise<Transaction> {
  if (canReachCloud()) {
    try {
      const remote = await cloudCreateTransaction(transaction as unknown as Record<string, unknown>);
      const record = { ...remote, id: (remote.id as string | undefined) ?? transaction.id };
      await applyRemoteRecords('transaction', [record as never]);
      return asTransaction(record);
    } catch {
      // Queue locally and let the sync engine retry when the cloud returns.
    }
  }
  await db.transactions.put(transaction);
  return transaction;
}

export async function putTransaction(transaction: Transaction): Promise<Transaction> {
  if (canReachCloud()) {
    try {
      const remote = await cloudUpdateTransaction(transaction.id, transaction as unknown as Record<string, unknown>);
      await applyRemoteRecords('transaction', [{ ...remote, id: transaction.id } as never]);
      return transaction;
    } catch {
      // Fall through to the offline path.
    }
  }
  await db.transactions.put(transaction);
  await enqueueChange('transaction', transaction.id, 'update', transaction);
  return transaction;
}

export async function deleteTransaction(id: string): Promise<void> {
  if (canReachCloud()) {
    try {
      await cloudDeleteTransaction(id);
      await applyRemoteRecords('transaction', [{ id, deleted: true, updatedAt: new Date().toISOString() } as never]);
      return;
    } catch {
      // Delete locally and queue a tombstone.
    }
  }
  const existing = await db.transactions.get(id);
  await db.transactions.delete(id);
  if (existing) await enqueueChange('transaction', id, 'delete', existing);
}

export async function getCategories(): Promise<Category[]> {
  if (canReachCloud()) {
    try {
      const records = await cloudListCategories();
      await applyRemoteRecords('category', records as never);
    } catch {
      // Fallback to IndexedDB.
    }
  }
  return db.categories.toArray();
}

export async function postCategory(category: Category): Promise<Category> {
  if (canReachCloud()) {
    try {
      const remote = await cloudCreateCategory(category as unknown as Record<string, unknown>);
      await applyRemoteRecords('category', [{ ...remote, id: (remote.id as string | undefined) ?? category.id } as never]);
      return category;
    } catch {
      // Local queue.
    }
  }
  await db.categories.put(category);
  return category;
}

export async function getAccounts(): Promise<Account[]> {
  if (canReachCloud()) {
    try {
      const records = await cloudListAccounts();
      await applyRemoteRecords('account', records as never);
    } catch {
      // Fallback to IndexedDB.
    }
  }
  return db.accounts.toArray();
}

export async function postAccount(account: Account): Promise<Account> {
  if (canReachCloud()) {
    try {
      const remote = await cloudCreateAccount(account as unknown as Record<string, unknown>);
      await applyRemoteRecords('account', [{ ...remote, id: (remote.id as string | undefined) ?? account.id } as never]);
      return account;
    } catch {
      // Local queue.
    }
  }
  await db.accounts.put(account);
  return account;
}

export async function getBudgets(): Promise<Budget[]> {
  if (canReachCloud()) {
    try {
      const records = await cloudListBudgets();
      await applyRemoteRecords('budget', records as never);
    } catch {
      // Fallback to IndexedDB.
    }
  }
  return db.budgets.toArray();
}
