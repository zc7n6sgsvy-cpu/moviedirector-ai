import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { getBillingSnapshot } from '@/lib/billing';
import { getStripe, isStripeConfigured, buildPaidTrialCheckoutParams } from '@/lib/stripe';
import { PLANS, resolveStripePriceId, isPaidPlanId, PAID_TRIAL_DEFAULT_PLAN } from '@/lib/plans';
import {
  PAID_TRIAL_DAYS,
  PAID_TRIAL_FEE_USD,
  PAID_TRIAL_MAX_VIDEO_SECONDS,
  PAID_TRIAL_MAX_STILLS,
  PAID_TRIAL_MAX_TTS_CHARS,
} from '@/lib/plans';

const PAID_TRIAL_OFFER = {
  feeUsd: PAID_TRIAL_FEE_USD,
  days: PAID_TRIAL_DAYS,
  videoSeconds: PAID_TRIAL_MAX_VIDEO_SECONDS,
  stills: PAID_TRIAL_MAX_STILLS,
  ttsChars: PAID_TRIAL_MAX_TTS_CHARS,
};

/**
 * Start the $9 / 10-day paid mini-trial.
 *
 * body.mode:
 *  - "stripe" (default): Checkout subscription — $9 one-time charged today,
 *    selected plan (creator | pro | studio) starts on day 10 unless canceled.
 *  - "platform": DISABLED. The no-card platform trial granted 1,000 unbacked
 *    Creator credits and is rejected with HTTP 402.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`trial:${auth.userId}:${clientIp(req)}`, 10, 60 * 60 * 1000);
  if (!limited.ok) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const body = await req.json().catch(() => ({}));
  const mode = typeof body.mode === 'string' && body.mode ? body.mode : 'stripe';

  if (mode === 'platform') {
    return NextResponse.json(
      {
        error:
          'The no-card trial is no longer available. Start the $9 / 10-day mini-trial: up to 90s video, 15 stills, and 3,000 voice characters. Your selected plan starts on day 10 unless you cancel.',
        code: 'PLATFORM_TRIAL_DISABLED',
        nextStep: 'start_paid_trial',
        checkout: { endpoint: '/api/billing/start-trial', mode: 'stripe' },
        paidTrial: PAID_TRIAL_OFFER,
      },
      { status: 402 }
    );
  }
  if (mode !== 'stripe') {
    return NextResponse.json({ error: 'mode must be "stripe"' }, { status: 400 });
  }

  const requestedPlan = body.plan ?? body.planId ?? PAID_TRIAL_DEFAULT_PLAN;
  if (!isPaidPlanId(requestedPlan)) {
    return NextResponse.json(
      { error: 'plan must be creator, pro, or studio', code: 'INVALID_PLAN' },
      { status: 400 }
    );
  }
  const plan = requestedPlan;

  await dbConnect();
  const user = await User.findById(auth.userId);
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  if (user.planStatus === 'trialing' && user.trialEndsAt && user.trialEndsAt > new Date()) {
    const snapshot = await getBillingSnapshot(auth.userId);
    return NextResponse.json({
      ok: true,
      alreadyOnTrial: true,
      trialEndsAt: user.trialEndsAt,
      creditBalance: user.creditBalance,
      account: snapshot,
    });
  }

  if (user.stripeSubscriptionId && (user.planStatus === 'active' || user.planStatus === 'past_due')) {
    return NextResponse.json(
      {
        error: 'You already have an active membership.',
        code: 'ALREADY_SUBSCRIBED',
        nextStep: 'upgrade',
      },
      { status: 409 }
    );
  }

  if (user.hasUsedTrial) {
    return NextResponse.json(
      {
        error: 'You already used your mini-trial. Choose a paid plan or buy credits.',
        code: 'TRIAL_USED',
        nextStep: 'upgrade',
      },
      { status: 403 }
    );
  }

  if (!isStripeConfigured()) {
    return NextResponse.json(
      { error: 'Stripe not configured', code: 'STRIPE_NOT_CONFIGURED' },
      { status: 503 }
    );
  }
  const priceId = resolveStripePriceId(PLANS[plan].stripePriceEnv);
  if (!priceId) {
    return NextResponse.json(
      { error: `${PLANS[plan].name} price not configured`, code: 'PRICE_NOT_CONFIGURED' },
      { status: 503 }
    );
  }

  const stripe = getStripe();
  let customerId = user.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email || undefined,
      name: user.displayName || user.username,
      metadata: { userId: user._id.toString(), username: user.username },
    });
    customerId = customer.id;
    user.stripeCustomerId = customerId;
    await user.save();
  }

  const session = await stripe.checkout.sessions.create(
    buildPaidTrialCheckoutParams({
      customerId,
      userId: user._id.toString(),
      plan,
      planPriceId: priceId,
    })
  );

  return NextResponse.json({
    ok: true,
    mode: 'stripe',
    url: session.url,
    sessionId: session.id,
    plan,
    paidTrial: PAID_TRIAL_OFFER,
    trialDays: PAID_TRIAL_DAYS,
    message: `$9 today for ${PAID_TRIAL_DAYS} days. ${PLANS[plan].name} starts on day ${PAID_TRIAL_DAYS} unless you cancel.`,
  });
}
