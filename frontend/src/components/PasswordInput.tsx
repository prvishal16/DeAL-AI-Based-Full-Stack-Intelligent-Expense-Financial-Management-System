import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';

interface PasswordInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  autoComplete?: 'current-password' | 'new-password';
  hint?: string;
  id?: string;
  autoFocus?: boolean;
}

export function PasswordInput({
  value,
  onChange,
  label,
  autoComplete = 'current-password',
  hint,
  id,
  autoFocus,
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const { copy } = useAuth();
  return (
    <div className="field auth-field">
      {label ? <label className="field-label" htmlFor={inputId}>{label}</label> : null}
      <div className="password-wrap">
        <input
          id={inputId}
          type={visible ? 'text' : 'password'}
          value={value}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={visible ? copy.hide : copy.show}
          title={visible ? copy.hide : copy.show}
          onClick={() => setVisible((state) => !state)}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}
