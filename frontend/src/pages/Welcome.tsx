import { Link, Navigate } from 'react-router-dom';
import { ArrowRight, Camera, ChartPie, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { AuthLayout } from '../components/AuthLayout';

export default function Welcome() {
  const { copy, status, continueAsGuest } = useAuth();
  if (status === 'signed-in') return <Navigate to="/" replace />;

  return (
    <AuthLayout wide>
      <div className="welcome-hero">
        <p className="welcome-eyebrow"><Sparkles size={15} /> {copy.welcomeEyebrow}</p>
        <h1>{copy.welcomeHeadline}</h1>
        <p className="welcome-subtitle">{copy.welcomeSubtitle}</p>
        <div className="welcome-actions">
          <Link to="/sign-up" className="button button-primary button-large">
            {copy.createAccount} <ArrowRight size={17} />
          </Link>
          <Link to="/sign-in" className="button button-secondary button-large">
            {copy.signIn}
          </Link>
        </div>
        <button type="button" className="link-button welcome-guest" onClick={continueAsGuest}>
          {copy.useWithoutAccount}
        </button>
        <p className="welcome-note"><LockKeyhole size={15} /> {copy.localNote}</p>
        <div className="welcome-features">
          <div>
            <span><Camera size={18} /></span>
            <strong>Scan receipts</strong>
            <p>Photo to items, VAT and totals in seconds, fully on-device.</p>
          </div>
          <div>
            <span><ChartPie size={18} /></span>
            <strong>See the whole month</strong>
            <p>Clear totals, category breakdowns and budgets without spreadsheets.</p>
          </div>
          <div>
            <span><ShieldCheck size={18} /></span>
            <strong>Private by design</strong>
            <p>No bank login, no tracking, no cloud account required.</p>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}
