import { useState } from 'react';
import { Check, Copy, Download, KeyRound, ShieldAlert } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';

interface RecoveryCodesProps {
  codes: string[];
  onContinue: () => void;
  continueLabel: string;
  email?: string;
}

export function RecoveryCodes({ codes, onContinue, continueLabel, email }: RecoveryCodesProps) {
  const { copy } = useAuth();
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  async function copyCodes() {
    const text = `${copy.recoveryTitle}\n${codes.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function downloadCodes() {
    const text = `DeAl recovery codes${email ? ` for ${email}` : ''}\nEach code can be used once.\n\n${codes.join('\n')}\n`;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'deal-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="recovery-panel">
      <div className="recovery-heading">
        <span className="recovery-icon"><KeyRound size={22} /></span>
        <div>
          <h2>{copy.recoveryTitle}</h2>
          <p>{copy.recoverySubtitle}</p>
        </div>
      </div>
      <ol className="recovery-codes">
        {codes.map((code) => <li key={code}><code>{code}</code></li>)}
      </ol>
      <div className="recovery-actions">
        <button type="button" className="button button-secondary button-small" onClick={() => void copyCodes()}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? copy.copied : copy.copyCodes}
        </button>
        <button type="button" className="button button-secondary button-small" onClick={downloadCodes}>
          <Download size={15} /> {copy.downloadCodes}
        </button>
      </div>
      <p className="recovery-warning"><ShieldAlert size={16} aria-hidden="true" /> {copy.recoveryWarning}</p>
      <label className="recovery-confirm">
        <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
        <span>I saved these codes somewhere safe.</span>
      </label>
      <button type="button" className="button button-primary button-block" disabled={!saved} onClick={onContinue}>
        {continueLabel}
      </button>
    </div>
  );
}
