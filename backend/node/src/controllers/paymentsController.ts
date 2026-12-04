import type { Request, Response } from 'express';
import type Stripe from 'stripe';
import { allowedOrigins, env } from '../config/env';
import { PLAN_PRICES, normalizeCurrency, paymentMethods, planCatalog, stripe } from '../config/stripe';
import { ApiError } from '../middleware/error';
import { Transaction } from '../models/Transaction';
import { User } from '../models/User';

function userIdOf(req: Request): string {
  if (!req.user) throw new ApiError(401, 'Authentication required.');
  return req.user.id;
}

function requireStripe(): Stripe {
  if (!stripe) throw new ApiError(503, 'Payments are not configured on this server.');
  return stripe;
}

function safeRedirect(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    const parsed = new URL(value);
    if (allowedOrigins.includes(parsed.origin)) return parsed.toString();
  } catch {
    return fallback;
  }
  return fallback;
}

async function customerFor(userId: string): Promise<string> {
  const client = requireStripe();
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'Account not found.');
  if (user.stripeCustomerId) return user.stripeCustomerId;
  const customer = await client.customers.create({
    email: user.email,
    name: user.name,
    metadata: { userId },
  });
  user.stripeCustomerId = customer.id;
  await user.save();
  return customer.id;
}

export function listPlans(req: Request, res: Response): void {
  const currency = normalizeCurrency(req.query.currency);
  res.json({ currency, plans: planCatalog(currency) });
}

export function listPaymentMethods(req: Request, res: Response): void {
  const currency = normalizeCurrency(req.query.currency);
  res.json({ currency, methods: paymentMethods(currency) });
}

export async function createIntent(req: Request, res: Response): Promise<void> {
  const client = requireStripe();
  const userId = userIdOf(req);
  const amount = Number(req.body?.amountMinor ?? 500);
  if (!Number.isInteger(amount) || amount < 50 || amount > 500_000) {
    throw new ApiError(400, 'amountMinor must be an integer between 50 and 500000.');
  }
  const currency = String(req.body?.currency ?? 'eur').toLowerCase();
  const customer = await customerFor(userId);
  const intent = await client.paymentIntents.create({
    amount,
    currency,
    customer,
    automatic_payment_methods: { enabled: true },
    metadata: { userId },
  });
  res.json({
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount,
    currency,
  });
}

export async function createCheckout(req: Request, res: Response): Promise<void> {
  const client = requireStripe();
  const userId = userIdOf(req);
  const planKey = String(req.body?.plan ?? '');
  const plan = PLAN_PRICES[planKey];
  if (!plan) throw new ApiError(400, 'Unknown plan.');
  const customer = await customerFor(userId);
  const successUrl = safeRedirect(req.body?.successUrl, `${allowedOrigins[0]}/plan?checkout=success`);
  const cancelUrl = safeRedirect(req.body?.cancelUrl, `${allowedOrigins[0]}/plan?checkout=cancelled`);
  const session = await client.checkout.sessions.create({
    customer,
    mode: plan.mode,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: plan.currency,
        unit_amount: plan.amountMinor,
        product_data: { name: plan.label },
        ...(plan.mode === 'subscription' ? { recurring: { interval: plan.interval ?? 'month' } } : {}),
      },
    }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    metadata: { userId, plan: planKey },
    ...(plan.mode === 'subscription' ? { subscription_data: { metadata: { userId, plan: planKey } } } : {}),
  });
  res.json({ url: session.url, sessionId: session.id });
}

export async function createPortal(req: Request, res: Response): Promise<void> {
  const client = requireStripe();
  const user = await User.findById(userIdOf(req));
  if (!user) throw new ApiError(404, 'Account not found.');
  if (!user.stripeCustomerId) throw new ApiError(400, 'No Stripe customer exists for this account yet.');
  const returnUrl = safeRedirect(req.body?.returnUrl, `${allowedOrigins[0]}/plan`);
  const session = await client.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: returnUrl,
  });
  res.json({ url: session.url });
}

async function recordBillingTransaction(
  userId: string,
  amountMinor: number,
  description: string,
  eventId: string,
  currency = 'eur',
): Promise<void> {
  const now = new Date().toISOString();
  await Transaction.updateOne(
    { userId, id: `stripe-${eventId}` },
    {
      $set: {
        id: `stripe-${eventId}`,
        userId,
        date: now.slice(0, 10),
        type: 'expense',
        amountMinor,
        baseAmountMinor: amountMinor,
        currency: currency.toUpperCase(),
        baseCurrency: currency.toUpperCase(),
        accountId: 'stripe',
        description,
        notes: 'Stripe billing event',
        tags: ['billing', 'stripe'],
        source: 'manual',
        excludedFromReports: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    },
    { upsert: true },
  );
}

function basePlan(planKey: string): 'supporter' | 'pro' | 'plus' | 'lifetime' | '' {
  const key = planKey.trim().toLowerCase();
  if (key.startsWith('supporter')) return 'supporter';
  if (key.startsWith('plus')) return 'plus';
  if (key.startsWith('pro')) return 'pro';
  if (key === 'lifetime') return 'lifetime';
  return '';
}

async function markPlan(userId: string, planKey: string, status = 'active'): Promise<void> {
  const plan = basePlan(planKey);
  if (!plan) return;
  await User.updateOne({ _id: userId }, { $set: { plan, subscriptionStatus: status } });
}

export async function stripeWebhook(req: Request, res: Response): Promise<void> {
  const client = requireStripe();
  if (!env.stripeWebhookSecret) throw new ApiError(503, 'Stripe webhook secret is not configured.');
  const signature = req.headers['stripe-signature'];
  if (typeof signature !== 'string' || !signature) throw new ApiError(400, 'Missing Stripe signature.');
  if (!Buffer.isBuffer(req.body)) throw new ApiError(400, 'Webhook body must be raw.');

  let event: Stripe.Event;
  try {
    event = client.webhooks.constructEvent(req.body, signature, env.stripeWebhookSecret);
  } catch (error) {
    throw new ApiError(400, `Webhook signature verification failed: ${(error as Error).message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.metadata?.userId;
    const planKey = session.metadata?.plan ?? '';
    if (userId) {
      await markPlan(userId, planKey);
      const amount = session.amount_total ?? PLAN_PRICES[planKey]?.amountMinor ?? 0;
      const paidPlan = basePlan(planKey) || planKey || 'support';
      const currency = session.currency ?? PLAN_PRICES[planKey]?.currency ?? 'eur';
      await recordBillingTransaction(userId, amount, `DeAl payment - ${paidPlan}`, event.id, currency);
    }
  } else if (event.type === 'invoice.payment_succeeded') {
    const invoice = event.data.object as Stripe.Invoice;
    const user = await User.findOne({ stripeCustomerId: String(invoice.customer ?? '') });
    if (user) {
      await User.updateOne({ _id: user._id }, { $set: { subscriptionStatus: 'active' } });
      await recordBillingTransaction(String(user._id), invoice.amount_paid ?? 0, 'DeAl subscription invoice', event.id, invoice.currency ?? 'eur');
    }
  } else if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object as Stripe.PaymentIntent;
    const userId = intent.metadata?.userId;
    if (userId) {
      await recordBillingTransaction(userId, intent.amount_received ?? intent.amount, 'DeAl one-time payment', event.id, intent.currency ?? 'eur');
    }
  } else if (event.type === 'invoice.payment_failed') {
    const invoice = event.data.object as Stripe.Invoice;
    await User.updateOne(
      { stripeCustomerId: String(invoice.customer ?? '') },
      { $set: { subscriptionStatus: 'past_due' } },
    );
  }

  res.json({ received: true });
}
