import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { APP_NAME } from '../lib/constants';
import { clearCloudSession } from '../lib/cloudClient';
import { AUTH_COPY, type AuthCopy } from './copy';
import {
  clearSession,
  isGuestMode,
  readAuthLanguage,
  readSession,
  setGuestMode,
  writeAuthLanguage,
} from './session';
import { userById } from './service';
import type { AuthLanguage, AuthSession } from './types';

export type AuthStatus = 'signed-out' | 'guest' | 'signed-in';

interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  language: AuthLanguage;
  copy: AuthCopy;
  appName: string;
  setLanguage: (language: AuthLanguage) => void;
  continueAsGuest: () => void;
  signOutNow: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => readSession());
  const [guest, setGuest] = useState<boolean>(() => isGuestMode());
  const [language, setLanguageState] = useState<AuthLanguage>(() => readAuthLanguage());

  useEffect(() => {
    if (!session) return;
    let alive = true;
    userById(session.userId).catch(() => {
      if (!alive) return;
      clearSession();
      setSession(null);
      setGuest(false);
    });
    return () => {
      alive = false;
    };
  }, [session]);

  const setLanguage = useCallback((next: AuthLanguage) => {
    setLanguageState(next);
    writeAuthLanguage(next);
  }, []);

  const continueAsGuest = useCallback(() => {
    setGuestMode(true);
    clearSession();
    setSession(null);
    setGuest(true);
    window.location.assign('/');
  }, []);

  const signOutNow = useCallback(() => {
    clearSession();
    setGuestMode(false);
    setSession(null);
    setGuest(false);
    clearCloudSession();
    window.location.assign('/welcome');
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    status: session ? 'signed-in' : guest ? 'guest' : 'signed-out',
    session,
    language,
    copy: AUTH_COPY[language],
    appName: APP_NAME,
    setLanguage,
    continueAsGuest,
    signOutNow,
  }), [session, guest, language, setLanguage, continueAsGuest, signOutNow]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider.');
  return value;
}
