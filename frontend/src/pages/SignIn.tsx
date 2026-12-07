import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { isGoogleConfigured, renderGoogleButton } from '../auth/google';
import { AuthError, signInWithGoogleCredential, signInWithPassword } from '../auth/service';
import { AuthLayout } from '../components/AuthLayout';
import { PasswordInput } from '../components/PasswordInput';
import { RecoveryCodes } from '../components/RecoveryCodes';

export default function SignIn() {
  const { copy, status } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const googleSlot = useRef<HTMLDivElement>(null);
  const [googleError, setGoogleError] = useState('');
  const googleReady = isGoogleConfigured();

  useEffect(() => {
    if (!googleReady || !googleSlot.current) return;
    let active = true;
    renderGoogleButton(googleSlot.current, (credential) => {
      setError('');
      setBusy(true);
      signInWithGoogleCredential(credential)
        .then((result) => {
          if (result.recoveryCodes.length > 0) {
            setCodes(result.recoveryCodes);
          } else {
            window.location.assign('/');
          }
        })
        .catch((cause: unknown) => {
          if (active) setError(cause instanceof Error ? cause.message : copy.formError);
        })
        .finally(() => {
          if (active) setBusy(false);
        });
    }).catch((cause: unknown) => {
      if (active) setGoogleError(cause instanceof Error ? cause.message : copy.formError);
    });
    return () => {
      active = false;
    };
  }, [googleReady, copy.formError]);

  if (status === 'signed-in') return <Navigate to="/" replace />;
  if (codes.length > 0) {
    return (
      <AuthLayout title={copy.recoveryTitle} wide>
        <RecoveryCodes codes={codes} continueLabel={copy.openApp} onContinue={() => window.location.assign('/')} email={email} />
      </AuthLayout>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signInWithPassword(email, password);
      window.location.assign('/');
    } catch (cause) {
      setError(cause instanceof AuthError ? cause.message : copy.formError);
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={copy.signInTitle} subtitle={copy.signInSubtitle}>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="field auth-field">
          <label className="field-label" htmlFor="signin-email">{copy.email}</label>
          <input
            id="signin-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <PasswordInput id="signin-password" value={password} onChange={setPassword} label={copy.password} autoComplete="current-password" />
        <div className="auth-inline-links">
          <Link to="/forgot-password">{copy.forgotPassword}</Link>
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="button button-primary button-block" disabled={busy || !email || !password}>
          {busy ? <LoaderCircle size={17} className="spin" /> : null} {copy.signInButton}
        </button>
      </form>

      <div className="auth-divider"><span>{copy.or}</span></div>
      {googleReady ? (
        <>
          <div ref={googleSlot} className="google-slot" />
          {googleError ? <p className="form-error" role="alert">{googleError}</p> : null}
          <p className="auth-fineprint">{copy.googleNote}</p>
        </>
      ) : (
        <>
          <button type="button" className="button button-secondary button-block" disabled>{copy.continueWithGoogle}</button>
          <p className="auth-fineprint">{copy.googleUnavailable}</p>
        </>
      )}

      <p className="auth-switch">{copy.newHere} <Link to="/sign-up">{copy.createAccount}</Link></p>
    </AuthLayout>
  );
}
