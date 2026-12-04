import type { AuthLanguage, AuthSession, AuthUser } from './types';

export const SESSION_KEY = 'deal-session';
export const GUEST_KEY = 'deal-guest';
export const AUTH_LANGUAGE_KEY = 'deal-auth-language';

export function readSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed || typeof parsed.userId !== 'string' || typeof parsed.email !== 'string') return null;
    return {
      userId: parsed.userId,
      name: typeof parsed.name === 'string' ? parsed.name : parsed.email,
      email: parsed.email,
      provider: parsed.provider === 'google' ? 'google' : parsed.provider === 'guest' ? 'guest' : 'password',
      signedInAt: typeof parsed.signedInAt === 'string' ? parsed.signedInAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function sessionForUser(user: AuthUser): AuthSession {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    provider: user.provider,
    signedInAt: new Date().toISOString(),
  };
}

export function writeSession(session: AuthSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    localStorage.removeItem(GUEST_KEY);
  } catch {
    // The app still works for this page view; the next visit asks again.
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing else to clear.
  }
}

export function isGuestMode(): boolean {
  try {
    return localStorage.getItem(GUEST_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGuestMode(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(GUEST_KEY, '1');
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.removeItem(GUEST_KEY);
    }
  } catch {
    // Guest mode is a convenience; failure only affects the next visit.
  }
}

export function readAuthLanguage(): AuthLanguage {
  try {
    return localStorage.getItem(AUTH_LANGUAGE_KEY) === 'de' ? 'de' : 'en';
  } catch {
    return 'en';
  }
}

export function writeAuthLanguage(language: AuthLanguage): void {
  try {
    localStorage.setItem(AUTH_LANGUAGE_KEY, language);
  } catch {
    // Language preference falls back to English on the next visit.
  }
}
