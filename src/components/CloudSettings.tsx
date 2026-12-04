import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Cloud,
  CloudOff,
  CreditCard,
  LogIn,
  LogOut,
  RefreshCw,
  Save,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { useCloudSync } from '../hooks/useCloudSync';
import { useToast } from '../hooks/useToast';
import { Badge, Field, SectionCard } from './ui';
import { readSyncMeta } from '../lib/syncEngine';
import { formatDateTime } from '../lib/dates';

type AuthMode = 'sign-in' | 'sign-up';

function statusTone(status: string): 'success' | 'warning' | 'neutral' {
  if (status === 'online') return 'success';
  if (status === 'checking') return 'warning';
  return 'neutral';
}

export function CloudSettings() {
  const cloud = useCloudSync();
  const { session: localSession } = useAuth();
  const { notify } = useToast();
  const [urlDraft, setUrlDraft] = useState(cloud.apiUrl);
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [name, setName] = useState(localSession?.name ?? '');
  const [email, setEmail] = useState(localSession?.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'auth' | 'sync' | 'url' | null>(null);
  const [formError, setFormError] = useState('');

  const meta = useMemo(() => (cloud.session ? readSyncMeta(cloud.session.user.id) : null), [cloud.session, cloud.lastSyncAt]);

  async function submitAuth(event: FormEvent) {
    event.preventDefault();
    setFormError('');
    setBusy('auth');
    try {
      if (mode === 'sign-up') await cloud.cloudSignUp(name, email, password);
      else await cloud.cloudSignIn(email, password);
      setPassword('');
      notify('Cloud account connected. Local data is syncing in the background.', 'success');
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Cloud sign-in failed.');
    } finally {
      setBusy(null);
    }
  }

  async function saveUrl(event: FormEvent) {
    event.preventDefault();
    setBusy('url');
    setFormError('');
    try {
      await cloud.changeApiUrl(urlDraft);
      notify('API endpoint saved and checked.', 'success');
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The endpoint could not be checked.');
    } finally {
      setBusy(null);
    }
  }

  async function runSync() {
    setBusy('sync');
    try {
      await cloud.syncNow();
      notify('Cloud sync finished.', 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Sync failed.', 'info');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <SectionCard
        title="Cloud sync"
        subtitle="Optional. The app keeps working from IndexedDB even if this server is offline."
        action={<Badge tone={statusTone(cloud.status)}>{cloud.status === 'online' ? 'Server online' : cloud.status === 'checking' ? 'Checking' : 'Server offline'}</Badge>}
      >
        <div className="cloud-status-grid">
          <div className="cloud-status-item">
            {cloud.status === 'online' ? <Cloud size={20} /> : <CloudOff size={20} />}
            <div>
              <strong>{cloud.backend?.provider === 'fastapi' ? 'FastAPI' : cloud.backend?.provider === 'node' ? 'Node/Express' : 'Backend'} · {cloud.backend?.latencyMs ?? 0} ms</strong>
              <small>{cloud.backend?.service ?? 'DeAl cloud API'}{cloud.backend?.version ? ` · v${cloud.backend.version}` : ''}</small>
            </div>
          </div>
          <div className="cloud-status-item">
            <ShieldCheck size={20} />
            <div>
              <strong>{cloud.session ? cloud.session.user.email : 'Local-only mode'}</strong>
              <small>{cloud.pending} change(s) queued · {cloud.lastSyncAt ? `last sync ${formatDateTime(cloud.lastSyncAt)}` : 'never synced'}</small>
            </div>
          </div>
        </div>

        <form className="cloud-inline-form" onSubmit={saveUrl}>
          <Field label="Backend URL" htmlFor="cloud-api-url" hint="Node runs on :3000, FastAPI on :8000. Saved in this browser only.">
            <input id="cloud-api-url" value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} placeholder="https://your-api.azurewebsites.net" />
          </Field>
          <button type="submit" className="button button-secondary" disabled={busy === 'url'}>
            <Save size={15} /> {busy === 'url' ? 'Checking.' : 'Save & check'}
          </button>
          <button type="button" className="button button-primary" onClick={() => void runSync()} disabled={!cloud.session || busy === 'sync'}>
            <RefreshCw size={15} className={busy === 'sync' ? 'spin' : ''} /> Sync now
          </button>
        </form>

        {cloud.error ? <p className="form-error" role="alert">{cloud.error}</p> : null}
        {formError && cloud.session ? <p className="form-error" role="alert">{formError}</p> : null}
        {meta && (meta.conflicts > 0 || meta.lastError) ? (
          <p className="field-hint">
            {meta.conflicts > 0 ? `${meta.conflicts} conflict(s) resolved using the newest updatedAt. ` : ''}
            {meta.lastError ? `Last error: ${meta.lastError}` : ''}
          </p>
        ) : null}
      </SectionCard>

      {!cloud.session ? (
        <SectionCard title="Link a cloud account" subtitle="Local email/password accounts are separate. Cloud sign-in enables MongoDB sync and WebSocket updates.">
          <div className="segmented cloud-auth-switch">
            <button type="button" className={mode === 'sign-in' ? 'active' : ''} onClick={() => setMode('sign-in')}>Sign in</button>
            <button type="button" className={mode === 'sign-up' ? 'active' : ''} onClick={() => setMode('sign-up')}>Create cloud account</button>
          </div>
          <form className="cloud-auth-form" onSubmit={submitAuth}>
            {mode === 'sign-up' ? (
              <Field label="Name" htmlFor="cloud-name">
                <input id="cloud-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />
              </Field>
            ) : null}
            <Field label="Email" htmlFor="cloud-email">
              <input id="cloud-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
            </Field>
            <Field label="Password" htmlFor="cloud-password" hint="Hashed with bcrypt cost 12 on the server.">
              <input id="cloud-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'} minLength={8} required />
            </Field>
            {formError ? <p className="form-error" role="alert">{formError}</p> : null}
            <button type="submit" className="button button-primary" disabled={busy === 'auth' || cloud.status !== 'online'}>
              {mode === 'sign-up' ? <UserPlus size={16} /> : <LogIn size={16} />} {busy === 'auth' ? 'Connecting.' : mode === 'sign-up' ? 'Create and sync' : 'Connect cloud account'}
            </button>
          </form>
          <p className="field-hint">If the server is unreachable, keep using the offline app. Nothing is uploaded until you sign in here.</p>
        </SectionCard>
      ) : (
        <SectionCard title="Cloud account" subtitle={`Signed in as ${cloud.session.user.email}`}>
          <div className="cloud-account-row">
            <Badge tone="success">JWT session active</Badge>
            <span>{cloud.session.user.plan ? `Plan: ${cloud.session.user.plan}` : 'Free plan'}</span>
            <Link to="/plan" className="button button-secondary button-small">
              <CreditCard size={14} /> View plans
            </Link>
            <button type="button" className="button button-ghost button-small" onClick={() => void cloud.cloudSignOut()}>
              <LogOut size={14} /> Disconnect
            </button>
          </div>
          <p className="field-hint">Disconnecting keeps all local data. Queued cloud changes remain on this device.</p>
        </SectionCard>
      )}

      <SectionCard title="Billing" subtitle="Plan selection and live Stripe Checkout are on the separate top-level Plan page, above Settings.">
        <div className="cloud-payment-actions">
          <Link to="/plan" className="button button-secondary">
            <CreditCard size={15} /> Open Plan & upgrade
          </Link>
          <span className="field-hint">Live checkout is env-gated: Stripe keys must be configured on the backend.</span>
        </div>
      </SectionCard>
    </>
  );
}
