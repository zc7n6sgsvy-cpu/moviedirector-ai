import { PAID_TRIAL_DAYS, PAID_TRIAL_FEE_CENTS, type PaidPlanId } from '@/lib/plans';

import Stripe from 'stripe';

let stripeSingleton: Stripe | null = null;

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export function getStripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is not configured');
  }
  if (!stripeSingleton) {
    // Use account/SDK default API version — avoid pinning a version the types don't match.
    stripeSingleton = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeSingleton;
}

export function appUrl(path = ''): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export const PAID_TRIAL_CHECKOUT_KIND = 'paid_trial';

/** Optional pre-created one-time $9 Stripe Price. Falls back to inline price_data. */
export function paidTrialPriceId(): string | null {
  const val = process.env.STRIPE_PAID_TRIAL_PRICE_ID;
  return val && val.length > 0 ? val : null;
}

/** Day-0 $9 one-time line item charged immediately alongside the trialing subscription. */
export function paidTrialFeeLineItem(): Stripe.Checkout.SessionCreateParams.LineItem {
  const priceId = paidTrialPriceId();
  if (priceId) return { price: priceId, quantity: 1 };
  return {
    quantity: 1,
    price_data: {
      currency: 'usd',
      unit_amount: PAID_TRIAL_FEE_CENTS,
      product_data: {
        name: 'MovieDirector.ai 10-day mini-trial',
        description: 'Up to 90s video, 15 stills, and 3,000 voice characters over 10 days.',
      },
    },
  };
}

export function paidTrialMetadata(userId: string, plan: PaidPlanId): Record<string, string> {
  return {
    userId,
    plan,
    planId: plan,
    kind: PAID_TRIAL_CHECKOUT_KIND,
    paidTrial: 'true',
    paidTrialFeeCents: String(PAID_TRIAL_FEE_CENTS),
    paidTrialDays: String(PAID_TRIAL_DAYS),
  };
}

/**
 * Checkout (mode subscription):
 *  - one-time $9 line item -> charged today (Day 0)
 *  - recurring plan price + trial_period_days 10 -> first plan charge on Day 10
 */
export function buildPaidTrialCheckoutParams(input: {
  customerId: string;
  userId: string;
  plan: PaidPlanId;
  planPriceId: string;
}): Stripe.Checkout.SessionCreateParams {
  const metadata = paidTrialMetadata(input.userId, input.plan);
  return {
    mode: 'subscription',
    customer: input.customerId,
    line_items: [paidTrialFeeLineItem(), { price: input.planPriceId, quantity: 1 }],
    payment_method_collection: 'always',
    success_url: appUrl('/?billing=trial_success&paid_trial=1'),
    cancel_url: appUrl('/?billing=trial_canceled'),
    client_reference_id: input.userId,
    metadata,
    subscription_data: {
      trial_period_days: PAID_TRIAL_DAYS,
      metadata: { ...metadata },
    },
    // The $9 fee is fixed; discounts could drop it below break-even.
    allow_promotion_codes: false,
  };
}
