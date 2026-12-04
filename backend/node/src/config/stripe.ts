import Stripe from 'stripe';
import { env } from './env';

export const stripe: Stripe | null = env.stripeSecretKey
  ? new Stripe(env.stripeSecretKey, { apiVersion: '2023-10-16' })
  : null;

export type BillingCurrency = 'inr' | 'usd' | 'eur';
export type PlanMembership = 'free' | 'supporter' | 'pro' | 'plus' | 'lifetime';

export interface PlanDefinition {
  amountMinor: number;
  currency: BillingCurrency;
  mode: 'payment' | 'subscription';
  label: string;
  name: string;
  interval?: 'month' | 'year';
  membership: PlanMembership;
  description: string;
  features: string[];
  recommended?: boolean;
  public?: boolean;
}

export interface PublicPlan {
  key: string;
  name: string;
  label: string;
  amountMinor: number;
  currency: BillingCurrency;
  interval: 'month' | 'year' | 'once';
  membership: PlanMembership;
  description: string;
  features: string[];
  recommended?: boolean;
}

export const PLAN_PRICES: Record<string, PlanDefinition> = {
  pro_monthly_inr: {
    amountMinor: 49_900,
    currency: 'inr',
    mode: 'subscription',
    label: 'DeAl Pro',
    name: 'Pro',
    interval: 'month',
    membership: 'pro',
    description: 'Cloud sync, priority sync and email support.',
    features: ['Cloud sync on every device', 'Priority sync queue', 'Receipt OCR and smart categories', 'Email support'],
    public: true,
  },
  pro_monthly_usd: {
    amountMinor: 600,
    currency: 'usd',
    mode: 'subscription',
    label: 'DeAl Pro',
    name: 'Pro',
    interval: 'month',
    membership: 'pro',
    description: 'Cloud sync, priority sync and email support.',
    features: ['Cloud sync on every device', 'Priority sync queue', 'Receipt OCR and smart categories', 'Email support'],
    public: true,
  },
  plus_monthly_inr: {
    amountMinor: 99_900,
    currency: 'inr',
    mode: 'subscription',
    label: 'DeAl Plus',
    name: 'Plus',
    interval: 'month',
    membership: 'plus',
    description: 'Everything in Pro plus advanced analytics and household sharing.',
    features: ['Everything in Pro', 'Advanced analytics and forecasts', 'Household sharing', 'Priority support'],
    recommended: true,
    public: true,
  },
  plus_monthly_usd: {
    amountMinor: 1_200,
    currency: 'usd',
    mode: 'subscription',
    label: 'DeAl Plus',
    name: 'Plus',
    interval: 'month',
    membership: 'plus',
    description: 'Everything in Pro plus advanced analytics and household sharing.',
    features: ['Everything in Pro', 'Advanced analytics and forecasts', 'Household sharing', 'Priority support'],
    recommended: true,
    public: true,
  },
  supporter_monthly: {
    amountMinor: 500,
    currency: 'eur',
    mode: 'subscription',
    label: 'DeAl Supporter',
    name: 'Supporter',
    interval: 'month',
    membership: 'supporter',
    description: 'Legacy supporter membership.',
    features: [],
  },
  pro_monthly: {
    amountMinor: 1_500,
    currency: 'eur',
    mode: 'subscription',
    label: 'DeAl Pro',
    name: 'Pro',
    interval: 'month',
    membership: 'pro',
    description: 'Legacy Pro membership.',
    features: [],
  },
  lifetime: {
    amountMinor: 7_900,
    currency: 'eur',
    mode: 'payment',
    label: 'DeAl Lifetime',
    name: 'Lifetime',
    membership: 'lifetime',
    description: 'Legacy lifetime membership.',
    features: [],
  },
  one_time_5: {
    amountMinor: 500,
    currency: 'eur',
    mode: 'payment',
    label: 'DeAl one-time support',
    name: 'Support',
    membership: 'supporter',
    description: 'Legacy one-time support payment.',
    features: [],
  },
};

const FREE_FEATURES = ['All expense features', 'Offline IndexedDB storage', 'Browser receipt OCR'];

export function normalizeCurrency(value: unknown): BillingCurrency {
  const currency = String(value ?? 'inr').trim().toLowerCase();
  return currency === 'usd' || currency === 'eur' ? currency : 'inr';
}

export function planCatalog(currency: BillingCurrency): PublicPlan[] {
  const paid = Object.entries(PLAN_PRICES)
    .filter(([, plan]) => plan.public && plan.currency === currency)
    .map(([key, plan]) => ({
      key,
      name: plan.name,
      label: plan.label,
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      interval: plan.mode === 'subscription' ? plan.interval ?? 'month' : 'once' as const,
      membership: plan.membership,
      description: plan.description,
      features: plan.features,
      recommended: plan.recommended,
    }));
  return [
    {
      key: 'free',
      name: 'Free',
      label: 'DeAl Free',
      amountMinor: 0,
      currency,
      interval: 'month',
      membership: 'free',
      description: 'Every core feature, fully offline.',
      features: FREE_FEATURES,
    },
    ...paid,
  ];
}

export function paymentMethods(currency: BillingCurrency) {
  const inr = currency === 'inr';
  return [
    {
      id: 'card' as const,
      label: 'Cards',
      description: 'Visa, Mastercard, American Express and RuPay.',
      enabled: true,
    },
    {
      id: 'upi' as const,
      label: 'UPI',
      description: 'Pay from any UPI app with an INR checkout.',
      enabled: inr,
      note: inr ? undefined : 'UPI is available for INR plans only.',
    },
    {
      id: 'netbanking' as const,
      label: 'Net banking',
      description: 'Use your bank account with an INR checkout.',
      enabled: inr,
      note: inr ? undefined : 'Net banking is available for INR plans only.',
    },
    {
      id: 'crypto' as const,
      label: 'Crypto / NFT',
      description: 'Requires a separate crypto settlement provider.',
      enabled: false,
      note: 'Stripe cannot settle NFT or crypto payments. Configure a dedicated processor before enabling this method.',
    },
  ];
}
