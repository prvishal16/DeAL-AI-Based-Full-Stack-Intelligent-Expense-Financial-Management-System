import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, LoaderCircle } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { AuthError, resetPasswordWithCode } from '../auth/service';
import { AuthLayout } from '../components/AuthLayout';
import { PasswordInput } from '../components/PasswordInput';

export default function ForgotPassword() {
  const { copy } = useAuth();
  const [step, setStep] = useState<'email' | 'reset' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function handleEmail(event: FormEvent) {
    event.preventDefault();
    setError('');
    setStep('reset');
  }

  async function handleReset(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (password !== confirm) {
      setError(copy.passwordMismatch);
      return;
    }
    setBusy(true);
    try {
      await resetPasswordWithCode(email, code, password);
      setStep('done');
    } catch (cause) {
      setError(cause instanceof AuthError ? cause.message : copy.formError);
    } finally {
      setBusy(false);
    }
  }

  if (step === 'done') {
    return (
      <AuthLayout title={copy.resetDone} subtitle={copy.resetDoneSubtitle}>
        <div className="auth-success">
          <CheckCircle2 size={38} />
          <button type="button" className="button button-primary button-block" onClick={() => window.location.assign('/')}>
            {copy.openApp}
          </button>
        </div>
      </AuthLayout>
    );
  }

  if (step === 'reset') {
    return (
      <AuthLayout
        title={copy.resetTitle}
        subtitle={copy.resetSubtitle}
        backTo="/forgot-password"
      >
        <p className="auth-step">{copy.stepReset}</p>
        <form className="auth-form" onSubmit={handleReset}>
          <div className="field auth-field">
            <label className="field-label" htmlFor="reset-email">{copy.email}</label>
            <input id="reset-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="field auth-field">
            <label className="field-label" htmlFor="reset-code">{copy.recoveryCode}</label>
            <input
              id="reset-code"
              type="text"
              autoComplete="one-time-code"
              spellCheck={false}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="ABCD-EFGH"
              className="recovery-code-input"
            />
          </div>
          <PasswordInput id="reset-password" value={password} onChange={setPassword} label={copy.newPassword} autoComplete="new-password" hint={copy.passwordHint} />
          <PasswordInput id="reset-confirm" value={confirm} onChange={setConfirm} label={copy.confirmPassword} autoComplete="new-password" />
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button type="submit" className="button button-primary button-block" disabled={busy || !code || !password || !confirm}>
            {busy ? <LoaderCircle size={17} className="spin" /> : null} {copy.resetButton}
          </button>
        </form>
        <p className="auth-fineprint">{copy.recoveryNote}</p>
        <p className="auth-switch"><Link to="/sign-in">{copy.backToSignIn}</Link></p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={copy.forgotPassword} subtitle={copy.recoveryNote} backTo="/sign-in">
      <p className="auth-step">{copy.stepEmail}</p>
      <form className="auth-form" onSubmit={handleEmail}>
        <div className="field auth-field">
          <label className="field-label" htmlFor="forgot-email">{copy.email}</label>
          <input
            id="forgot-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="submit" className="button button-primary button-block" disabled={!email}>
          {copy.sendResetCode}
        </button>
      </form>
      <p className="auth-switch"><Link to="/sign-in">{copy.backToSignIn}</Link></p>
    </AuthLayout>
  );
}
