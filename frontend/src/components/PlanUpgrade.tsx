import { useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Banknote, Check, CreditCard, ExternalLink, Lock, RefreshCw, Smartphone, Sparkles, Star } from 'lucide-react';
import { Badge, SectionCard } from '../components/ui';
import { useCloudSync } from '../hooks/useCloudSync';
import type { PlanInfo, PaymentMethodInfo } from '../../shared/types';

const STATIC_PLANS: Record<string, PlanInfo[]> = {
  inr: [
    {
      key: 'free',
      name: 'Free',
      label: 'DeAl Free',
      amountMinor: 0,
      currency: 'inr',
      interval: 'month',
      membership: 'free',
      description: 'Every core feature, fully offline.',
      features: ['All expense features', 'Offline IndexedDB storage', 'Browser receipt OCR'],
    },
    {
      key: 'pro_monthly_inr',
      name: 'Pro',
      label: 'DeAl Pro',
      amountMinor: 49_900,
      currency: 'inr',
      interval: 'month',
      membership: 'pro',
      description: 'Cloud sync, priority sync and email support.',
      features: ['Cloud sync on every device', 'Priority sync queue', 'Receipt OCR and smart categories', 'Email support'],
    },
    {
      key: 'plus_monthly_inr',
      name: 'Plus',
      label: 'DeAl Plus',
      amountMinor: 99_900,
      currency: 'inr',
      interval: 'month',
      membership: 'plus',
      description: 'Everything in Pro plus advanced analytics and household sharing.',
      features: ['Everything in Pro', 'Advanced analytics and forecasts', 'Household sharing', 'Priority support'],
      recommended: true,
    },
  ],
  usd: [
    {
      key: 'free',
      name: 'Free',
      label: 'DeAl Free',
      amountMinor: 0,
      currency: 'usd',
      interval: 'month',
      membership: 'free',
      description: 'Every core feature, fully offline.',
      features: ['All expense features', 'Offline IndexedDB storage', 'Browser receipt OCR'],
    },
    {
      key: 'pro_monthly_usd',
      name: 'Pro',
      label: 'DeAl Pro',
      amountMinor: 600,
      currency: 'usd',
      interval: 'month',
      membership: 'pro',
      description: 'Cloud sync, priority sync and email support.',
      features: ['Cloud sync on every device', 'Priority sync queue', 'Receipt OCR and smart categories', 'Email support'],
    },
    {
      key: 'plus_monthly_usd',
      name: 'Plus',
      label: 'DeAl Plus',
      amountMinor: 1_200,
      currency: 'usd',
      interval: 'month',
      membership: 'plus',
      description: 'Everything in Pro plus advanced analytics and household sharing.',
      features: ['Everything in Pro', 'Advanced analytics and forecasts', 'Household sharing', 'Priority support'],
      recommended: true,
    },
  ],
};

const STATIC_METHODS: Record<string, PaymentMethodInfo[]> = {
  inr: [
    { id: 'card', label: 'Cards', description: 'Visa, Mastercard, American Express and RuPay.', enabled: true },
    { id: 'upi', label: 'UPI', description: 'Pay from any UPI app with an INR checkout.', enabled: true },
    {
      id: 'netbanking',
      label: 'Net banking',
      description: 'Use your bank account with an INR checkout.',
      enabled: true,
    },
    {
      id: 'crypto',
      label: 'Crypto / NFT',
      description: 'Requires a separate settlement provider.',
      enabled: false,
      note: 'Stripe cannot settle NFT or crypto payments.',
    },
  ],
  usd: [
    { id: 'card', label: 'Cards', description: 'Visa, Mastercard and American Express.', enabled: true },
    { id: 'upi', label: 'UPI', description: 'UPI is available for INR plans only.', enabled: false },
    {
      id: 'netbanking',
      label: 'Net banking',
      description: 'Net banking is available for INR plans only.',
      enabled: false,
    },
    {
      id: 'crypto',
      label: 'Crypto / NFT',
      description: 'Requires a separate settlement provider.',
      enabled: false,
      note: 'Stripe cannot settle NFT or crypto payments.',
    },
  ],
};

function currencyLabel(code: string): string {
  return code === 'usd' ? 'USD' : code === 'eur' ? 'EUR' : 'INR';
}

function formatPlanPrice(plan: PlanInfo): string {
  if (plan.amountMinor <= 0) return 'Free';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: plan.currency.toUpperCase(),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(plan.amountMinor / 100);
}

export default function PlanUpgrade() {
  const cloud = useCloudSync();
  const [searchParams] = useSearchParams();
  const checkoutStatus = searchParams.get('checkout');
  const [checkoutError, setCheckoutError] = useState('');
  const [busyPlan, setBusyPlan] = useState<string | null>(null);

  const session = cloud.session;
  const isSignedIn = Boolean(session);
  const backendOnline = Boolean(cloud.backend?.online);
  const currentMembership = session?.user?.plan ?? 'free';
  const currency = cloud.currency ?? 'inr';
  const plans = cloud.plans ?? STATIC_PLANS[currency];
  const methods = cloud.methods ?? STATIC_METHODS[currency];

  const handleCurrency = useCallback(
    (next: string) => {
      setCheckoutError('');
      void cloud.loadCatalog(next as 'inr' | 'usd' | 'eur');
    },
    [cloud.loadCatalog],
  );

  const handleCheckout = useCallback(
    async (plan: PlanInfo) => {
      setCheckoutError('');
      setBusyPlan(plan.key);
      try {
        const url = await cloud.createCheckout(plan.key, currency);
        window.location.assign(url);
      } catch (cause) {
        setCheckoutError(cause instanceof Error ? cause.message : 'Checkout could not be started.');
      } finally {
        setBusyPlan(null);
      }
    },
    [cloud.createCheckout, currency],
  );

  const handlePortal = useCallback(async () => {
    setCheckoutError('');
    setBusyPlan('portal');
    try {
      const url = await cloud.billingPortal();
      window.location.assign(url);
    } catch (cause) {
      setCheckoutError(cause instanceof Error ? cause.message : 'Billing portal could not be opened.');
    } finally {
      setBusyPlan(null);
    }
  }, [cloud.billingPortal]);

  const isCurrent = (plan: PlanInfo) => plan.membership === currentMembership;
  const canCheckout = isSignedIn && backendOnline;

  return (
    <SectionCard
      title="Plan & upgrade"
      subtitle="Free, Pro and Plus tiers. Live Stripe Checkout is used when Stripe keys are configured on the backend."
      action={
        <div className="currency-toggle">
          {['inr', 'usd', 'eur'].map((code) => (
            <button
              key={code}
              type="button"
              role="switch"
              aria-checked={currency === code}
              className={currency === code ? 'button button-secondary' : 'button button-ghost button-small'}
              onClick={() => handleCurrency(code)}
            >
              {currencyLabel(code)}
            </button>
          ))}
        </div>
      }
    >
      {checkoutStatus === 'success' ? (
        <p className="field-hint" style={{ color: 'var(--success)' }}>
          Payment received. The Stripe webhook updates your membership shortly. Refresh Settings if your plan does not change.
        </p>
      ) : null}
      {checkoutStatus === 'cancelled' ? (
        <p className="field-hint">Checkout was cancelled. No charge was created.</p>
      ) : null}
      {checkoutError ? (
        <div className="field-error" role="alert">
          {checkoutError}
          {!backendOnline ? <span> Start the cloud backend first.</span> : null}
        </div>
      ) : null}
      {cloud.catalogError && !backendOnline ? (
        <p className="field-hint">The cloud backend is offline. Cached plan prices are shown; live checkout needs Stripe configured on the server.</p>
      ) : null}

      <div className="plan-grid">
        {plans.map((plan) => {
          const current = isCurrent(plan);
          const paid = plan.membership !== 'free';
          const disabled = !canCheckout;
          return (
            <div className="plan-card" key={plan.key} data-plan={plan.key}>
              <div>
                <strong>
                  {plan.recommended ? (
                    <>
                      <Star size={16} /> {plan.name} <span className="badge">Recommended</span>
                    </>
                  ) : current ? (
                    <>
                      <Check size={16} /> {plan.name}
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} /> {plan.name}
                    </>
                  )}
                </strong>
                <span className="plan-price">{formatPlanPrice(plan)} / month</span>
                {current ? <Badge tone="success">Your plan</Badge> : null}
                <ul className="plan-features">
                  {plan.features.map((feature) => <li key={feature}>{feature}</li>)}
                </ul>
              </div>
              <div className="plan-actions">
                {current ? (
                  <button type="button" className="button button-secondary" disabled>
                    Current plan
                  </button>
                ) : paid ? (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={disabled}
                    onClick={() => void handleCheckout(plan)}
                  >
                    {busyPlan === plan.key ? <RefreshCw size={14} /> : null}
                    {busyPlan === plan.key ? ' Starting...' : `Upgrade to ${plan.name}`}
                    {!isSignedIn ? ' (sign in required)' : null}
                    {!backendOnline ? ' (backend offline)' : null}
                  </button>
                ) : null}
                {current && paid && canCheckout ? (
                  <button type="button" className="button button-ghost button-small" onClick={handlePortal}>
                    <CreditCard size={14} /> Manage subscription
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="method-panel">
        <strong>Payment methods</strong>
        <p className="field-hint">Availability depends on your Stripe Dashboard and checkout currency.</p>
        <div className="method-chips">
          {methods.map((method) => (
            <button
              key={method.id}
              type="button"
              className={`method-chip ${method.enabled ? '' : 'method-chip-disabled'}`}
              disabled={!method.enabled}
              aria-label={method.enabled ? method.label : `${method.label} unavailable`}
            >
              {method.id === 'card' ? <Banknote size={14} /> : method.id === 'upi' ? <Smartphone size={14} /> : method.id === 'netbanking' ? <Lock size={14} /> : <ExternalLink size={14} />}
              {method.label}
              {method.enabled ? '' : ' — unavailable'}
              {method.note ? <span className="method-note">{method.note}</span> : null}
            </button>
          ))}
        </div>
      </div>

      <p className="field-hint">
        Test card numbers never create real charges. Stripe keys are read from server environment variables only; no keys are stored in the frontend.
      </p>
    </SectionCard>
  );
}
