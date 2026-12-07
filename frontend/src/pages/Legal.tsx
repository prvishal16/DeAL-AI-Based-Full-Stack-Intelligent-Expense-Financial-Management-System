import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { AuthLayout } from '../components/AuthLayout';

export default function Legal() {
  const { pathname } = useLocation();
  const { copy, appName } = useAuth();
  const privacy = pathname.startsWith('/privacy');

  return (
    <AuthLayout
      title={privacy ? copy.privacy : copy.terms}
      subtitle={`${appName} · ${privacy ? 'How your data is handled' : 'Plain-language terms of use'}`}
      backTo="/welcome"
    >
      <div className="legal-copy">
        {privacy ? (
          <>
            <h2>Local by default</h2>
            <p>Accounts, transactions, budgets, receipts and settings are stored in your browser's IndexedDB on this device. By default {appName} operates no server that receives your financial data.</p>
            <h2>Optional cloud sync</h2>
            <p>If you explicitly enable cloud sync in Settings, the records you choose to sync are sent to the backend URL you configure, protected by JWT authentication. The local database remains the working copy and cloud sync can be disconnected at any time.</p>
            <h2>Receipt scanning</h2>
            <p>Receipt photos are processed by an OCR engine inside this browser. Images and extracted text are only sent elsewhere if you explicitly configure an optional AI scanning provider with your own API key.</p>
            <h2>Accounts and sessions</h2>
            <p>Sign-in details stay in a local account registry. Passwords are stored as salted PBKDF2-SHA-256 hashes. Sessions hold only your account id, name and email. DeAl never stores your plain password. Cloud accounts are separate from local accounts and use short-lived access tokens.</p>
            <h2>Third parties</h2>
            <p>Optional Google sign-in loads Google's script and returns a signed identity token that is read in your browser. Optional email delivery uses the EmailJS endpoint only when configured by you. Optional billing is handled by Stripe Checkout; card details never reach {appName}. Optional cloud sync contacts only the backend you configure.</p>
            <h2>Your control</h2>
            <p>You can export a JSON backup, delete all data, or delete your account in Settings. Clearing browser storage removes everything.</p>
          </>
        ) : (
          <>
            <h2>Your data, your device</h2>
            <p>{appName} is a local-first tool. You are responsible for keeping backups and for the security of the device where your ledger is stored.</p>
            <h2>No financial advice</h2>
            <p>Totals, VAT splits, forecasts and reports are estimates for personal organization, not tax or financial advice.</p>
            <h2>Receipt recognition</h2>
            <p>OCR and optional AI extraction can make mistakes. Always check amounts, dates and tax lines before saving or filing.</p>
            <h2>Accounts</h2>
            <p>Local accounts do not provide server-side password recovery; keep your recovery codes safe. Cloud sync uses a separate account and is optional.</p>
            <h2>Availability</h2>
            <p>The app is provided as is, without warranties. Features that depend on third-party scripts or networks may be unavailable offline.</p>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
