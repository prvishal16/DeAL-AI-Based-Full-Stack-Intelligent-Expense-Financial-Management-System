import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { APP_TAGLINE } from '../lib/constants';

interface AuthLayoutProps {
  title?: string;
  subtitle?: string;
  children: ReactNode;
  backTo?: string;
  wide?: boolean;
  footer?: ReactNode;
}

export function AuthLayout({ title, subtitle, children, backTo, wide, footer }: AuthLayoutProps) {
  const { language, setLanguage, appName, copy } = useAuth();
  return (
    <div className="auth-screen">
      <div className="auth-topbar">
        <Link to="/welcome" className="auth-brand" aria-label={`${appName} home`}>
          <span className="brand-mark" aria-hidden="true">DE</span>
          <span>
            <strong>{appName}</strong>
            <small>{APP_TAGLINE}</small>
          </span>
        </Link>
        <div className="auth-language" role="group" aria-label="Language">
          <button type="button" className={language === 'en' ? 'active' : ''} onClick={() => setLanguage('en')} aria-pressed={language === 'en'}>EN</button>
          <button type="button" className={language === 'de' ? 'active' : ''} onClick={() => setLanguage('de')} aria-pressed={language === 'de'}>DE</button>
        </div>
      </div>

      <div className={`auth-card ${wide ? 'auth-card-wide' : ''}`}>
        {backTo ? (
          <Link to={backTo} className="auth-back">
            <ArrowLeft size={16} /> {copy.back}
          </Link>
        ) : null}
        {title ? <h1>{title}</h1> : null}
        {subtitle ? <p className="auth-subtitle">{subtitle}</p> : null}
        {children}
        {footer}
        <p className="auth-device-note">
          <ShieldCheck size={15} aria-hidden="true" /> {copy.localNote}
        </p>
      </div>

      <div className="auth-legal">
        <Link to="/privacy">{copy.privacy}</Link>
        <span aria-hidden="true">·</span>
        <Link to="/terms">{copy.terms}</Link>
      </div>
    </div>
  );
}
