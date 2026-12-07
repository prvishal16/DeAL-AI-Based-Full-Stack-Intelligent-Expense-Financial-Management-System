import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { verifyPin } from '../lib/security';
import { APP_NAME } from '../lib/constants';
interface LockContextValue {
  lock: () => void;
}
const LockContext = createContext<LockContextValue>({
  lock: () => undefined
});
const SESSION_KEY = 'kk-unlocked';
function isSessionUnlocked(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}
export function AppLock({
  children
}: {
  children: ReactNode;
}) {
  const {
    settings
  } = useSettings();
  const [unlocked, setUnlocked] = useState(isSessionUnlocked);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const lock = useCallback(() => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {

      // Session storage can be blocked; state still locks the UI.
    }
    setUnlocked(false);
    setPin('');
    setError('');
  }, []);
  const enabled = Boolean(settings.pinHash && settings.pinSalt);
  if (!enabled || unlocked) {
    return <LockContext.Provider value={{
      lock
    }}>{children}</LockContext.Provider>;
  }
  async function handleUnlock(event: FormEvent) {
    event.preventDefault();
    if (!settings.pinHash || !settings.pinSalt) return;
    setChecking(true);
    setError('');
    const valid = await verifyPin(pin, settings.pinSalt, settings.pinHash);
    if (valid) {
      try {
        sessionStorage.setItem(SESSION_KEY, '1');
      } catch {

        // Unlocked state still applies for this page session.
      }
      setUnlocked(true);
      setPin('');
    } else {
      await new Promise(resolve => setTimeout(resolve, 450));
      setError("Incorrect PIN. Try again.");
    }
    setChecking(false);
  }
  return <div className="lock-screen">
      <div className="lock-card">
        <div className="brand-mark brand-mark-large" aria-hidden="true">K</div>
        <span className="lock-app">{APP_NAME}</span>
        <h1><LockKeyhole size={24} aria-hidden="true" /> App locked</h1>
        <p>Your financial data is stored locally on this device. Enter your PIN to continue.</p>
        <form onSubmit={handleUnlock}>
          <label htmlFor="lock-pin" className="sr-only">PIN</label>
          <input id="lock-pin" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={12} value={pin} onChange={event => {
          setPin(event.target.value.replace(/\D/g, ''));
          setError('');
        }} placeholder="PIN" aria-describedby={error ? 'lock-error' : undefined} />
          
          {error ? <p id="lock-error" className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="button button-primary button-block" disabled={checking || pin.length < 4}>
            {checking ? "Checking…" : "Unlock"}
          </button>
        </form>
        <p className="lock-note">
          <ShieldCheck size={14} aria-hidden="true" /> The PIN protects the interface but does not encrypt the browser database.
        </p>
        <p className="lock-note">Forgot your PIN? Only clearing browser data helps — keep regular backups.</p>
      </div>
    </div>;
}
export function useAppLock(): LockContextValue {
  return useContext(LockContext);
}