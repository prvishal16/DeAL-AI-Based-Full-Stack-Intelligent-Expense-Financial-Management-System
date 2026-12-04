export const AUTH_DB_NAME = 'deal-auth';
export const PASSWORD_ITERATIONS = 310_000;

export type AuthProviderKind = 'password' | 'google';

export interface RecoveryCodeRecord {
  id: string;
  hash: string;
  createdAt: string;
  usedAt?: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  emailNormalized: string;
  salt: string;
  passwordHash: string | null;
  recoverySalt: string;
  iterations: number;
  googleId?: string;
  provider: AuthProviderKind;
  recoveryCodes: RecoveryCodeRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthSession {
  userId: string;
  name: string;
  email: string;
  provider: AuthProviderKind | 'guest';
  signedInAt: string;
}

export interface GooglePayload {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export type AuthLanguage = 'en' | 'de';
