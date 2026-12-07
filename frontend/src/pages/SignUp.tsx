import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { passwordProblem } from '../auth/crypto';
import { isGoogleConfigured } from '../auth/google';
import { AuthError, registerWithPassword } from '../auth/service';
import { AuthLayout } from '../components/AuthLayout';
import { PasswordInput } from '../components/PasswordInput';
import { RecoveryCodes } from '../components/RecoveryCodes';

export default function SignUp() {
  const { copy, status } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);

  if (status === 'signed-in' && codes.length === 0) return <Navigate to="/" replace />;

  if (codes.length > 0) {
    return (
      <AuthLayout wide>
        <RecoveryCodes codes={codes} continueLabel={copy.openApp} onContinue={() => window.location.assign('/')} email={email} />
      </AuthLayout>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirm) {
      setError(copy.passwordMismatch);
      return;
    }
    setBusy(true);
    try {
      const result = await registerWithPassword({ name, email, password });
      setCodes(result.recoveryCodes);
    } catch (cause) {
      setError(cause instanceof AuthError ? cause.message : copy.formError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={copy.signUpTitle} subtitle={copy.signUpSubtitle}>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="field auth-field">
          <label className="field-label" htmlFor="signup-name">{copy.name}</label>
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Alex"
          />
          <p className="field-hint">{copy.nameHint}</p>
        </div>
        <div className="field auth-field">
          <label className="field-label" htmlFor="signup-email">{copy.email}</label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <PasswordInput
          id="signup-password"
          value={password}
          onChange={setPassword}
          label={copy.password}
          autoComplete="new-password"
          hint={copy.passwordHint}
        />
        <PasswordInput
          id="signup-confirm"
          value={confirm}
          onChange={setConfirm}
          label={copy.confirmPassword}
          autoComplete="new-password"
        />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="button button-primary button-block" disabled={busy || !name || !email || !password || !confirm}>
          {busy ? <LoaderCircle size={17} className="spin" /> : null} {copy.createAccountButton}
        </button>
      </form>

      <div className="auth-divider"><span>{copy.or}</span></div>
      <Link to="/sign-in" className="button button-secondary button-block">
        {copy.continueWithGoogle}
      </Link>
      <p className="auth-fineprint">
        {isGoogleConfigured()
          ? 'Continue with Google from the sign-in screen to create the same local account without a password.'
          : copy.googleUnavailable}
      </p>
      <p className="auth-switch">{copy.haveAccount} <Link to="/sign-in">{copy.signIn}</Link></p>
    </AuthLayout>
  );
}
