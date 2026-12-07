import Dexie, { type Table } from 'dexie';
import { AUTH_DB_NAME, type AuthUser } from './types';

class AuthRegistry extends Dexie {
  users!: Table<AuthUser, string>;

  constructor() {
    super(AUTH_DB_NAME);
    this.version(1).stores({
      users: 'id, &emailNormalized, googleId',
    });
  }
}

export const authDb = new AuthRegistry();

export async function findUserByEmail(emailNormalized: string): Promise<AuthUser | undefined> {
  return authDb.users.where('emailNormalized').equals(emailNormalized).first();
}

export async function findUserByGoogleId(googleId: string): Promise<AuthUser | undefined> {
  return authDb.users.where('googleId').equals(googleId).first();
}

export async function putUser(user: AuthUser): Promise<void> {
  await authDb.users.put(user);
}

export async function deleteUserRecord(userId: string): Promise<void> {
  await authDb.users.delete(userId);
}
