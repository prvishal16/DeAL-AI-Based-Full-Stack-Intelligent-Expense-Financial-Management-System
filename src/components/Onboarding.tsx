import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, CheckCircle2, Landmark, LockKeyhole, Palette, Receipt, Sparkles, Wallet } from 'lucide-react';
import { db } from '../db/db';
import type { AccountType, ThemeMode } from '../types';
import { ACCOUNT_TYPES, CURRENCIES } from '../lib/constants';
import { parseAmountToMinor } from '../lib/money';
import { uid } from '../lib/actions';
import { useSettings } from '../hooks/useSettings';
import { Modal } from './ui';

export function Onboarding() {
  const { settings, loading, update } = useSettings();
  const accounts = useLiveQuery(() => db.accounts.toArray(), []);
  const [step, setStep] = useState(0);
  const [accountName, setAccountName] = useState('Main account');
  const [accountTouched, setAccountTouched] = useState(false);
  const [accountType, setAccountType] = useState<AccountType>('bank');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [secondaryCurrency, setSecondaryCurrency] = useState(settings.secondaryCurrency || 'INR');
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loading || settings.onboarded) return;
    setTheme(settings.theme);
    setSecondaryCurrency(settings.secondaryCurrency || 'INR');
  }, [loading, settings.onboarded, settings.theme, settings.secondaryCurrency]);

  async function finish(skipAccount = false) {
    setBusy(true);
    try {
      if (!skipAccount && accountName.trim() && (accountTouched || (accounts?.length ?? 0) === 0)) {
        await db.accounts.add({
          id: uid(),
          name: accountName.trim(),
          type: accountType,
          openingBalanceMinor: parseAmountToMinor(openingBalance) ?? 0,
          color: '#0f5c4d',
          archived: false,
          createdAt: new Date().toISOString(),
        });
      }
      await update({ onboarded: true, secondaryCurrency, theme });
    } finally {
      setBusy(false);
    }
  }

  const steps = ['Welcome', 'Account', 'Preferences'];

  if (loading || accounts === undefined) return null;

  return <Modal open={!settings.onboarded} onClose={() => void finish(true)} title="Welcome to DeAl" size="md" className="onboarding-modal" footer={<div className="onboarding-footer">
    <button type="button" className="text-button" onClick={() => void finish(true)} disabled={busy}>Skip setup</button>
    <div className="inline-actions">
      {step > 0 ? <button type="button" className="button button-secondary" onClick={() => setStep(current => current - 1)}>Back</button> : null}
      {step < 2 ? <button type="button" className="button button-primary" onClick={() => setStep(current => current + 1)}>Continue <ArrowRight size={15} /></button> : <button type="button" className="button button-primary" disabled={busy} onClick={() => void finish()}><CheckCircle2 size={15} /> {busy ? 'Setting up…' : 'Start using DeAl'}</button>}
    </div>
  </div>}>
    <div className="onboarding-steps" aria-label={`Step ${step + 1} of 3`}>
      {steps.map((label, index) => <span key={label} className={index === step ? 'active' : index < step ? 'done' : ''}>{index < step ? '✓' : index + 1} {label}</span>)}
    </div>

    {step === 0 ? <div className="onboarding-panel">
      <span className="onboarding-icon"><Sparkles size={25} /></span>
      <h3>Your money, kept on your device</h3>
      <p>DeAl brings accounts, budgets, receipts, loans and long-term planning into one private workspace. Nothing leaves this browser unless you export it.</p>
      <div className="onboarding-points">
        <div><LockKeyhole size={18} /><div><strong>Local by default</strong><span>Your financial data is stored in this browser's local database.</span></div></div>
        <div><Receipt size={18} /><div><strong>Fast capture</strong><span>Add expenses manually, scan receipts or import bank statements.</span></div></div>
        <div><Landmark size={18} /><div><strong>Beyond budgeting</strong><span>Track net worth, cash flow, household costs and long-term scenarios.</span></div></div>
      </div>
    </div> : null}

    {step === 1 ? <div className="onboarding-panel">
      <span className="onboarding-icon"><Wallet size={25} /></span>
      <h3>Add a starting account</h3>
      <p>You already have {accounts?.length ?? 0} account(s). Add another only if you need one; you can always create accounts later in Settings.</p>
      <label className="field"><span>Account name</span><input value={accountName} onChange={event => { setAccountName(event.target.value); setAccountTouched(true); }} placeholder="e.g. Everyday account" autoFocus /></label>
      <div className="form-grid two">
        <label className="field"><span>Account type</span><select value={accountType} onChange={event => setAccountType(event.target.value as AccountType)}>{ACCOUNT_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
        <label className="field"><span>Opening balance ({settings.baseCurrency})</span><input inputMode="decimal" value={openingBalance} onChange={event => setOpeningBalance(event.target.value)} placeholder="0,00" /></label>
      </div>
      <p className="field-hint">Nothing is saved until you finish setup. Leave the name empty to skip this step.</p>
    </div> : null}

    {step === 2 ? <div className="onboarding-panel">
      <span className="onboarding-icon"><Palette size={25} /></span>
      <h3>Set your preferences</h3>
      <p>These choices can be changed at any time. Your base currency is {settings.baseCurrency}; add a secondary currency for travel or family finances.</p>
      <label className="field"><span>Secondary currency</span><select value={secondaryCurrency} onChange={event => setSecondaryCurrency(event.target.value)}>{CURRENCIES.filter(currency => currency.code !== settings.baseCurrency).map(currency => <option key={currency.code} value={currency.code}>{currency.code} · {currency.label}</option>)}</select></label>
      <fieldset className="field"><legend>Theme</legend><div className="theme-picker onboarding-theme">
        {(['system', 'light', 'dark'] as ThemeMode[]).map(value => <button key={value} type="button" className={theme === value ? 'active' : ''} aria-pressed={theme === value} onClick={() => setTheme(value)}>{value === 'system' ? 'System' : value === 'light' ? 'Light' : 'Dark'}</button>)}
      </div></fieldset>
      <div className="info-tile"><LockKeyhole size={18} /><div><strong>You stay in control</strong><p>Create backups whenever you want and restore them from Settings. No account is required.</p></div></div>
    </div> : null}
  </Modal>;
}
