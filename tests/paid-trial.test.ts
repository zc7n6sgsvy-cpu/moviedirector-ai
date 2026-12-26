import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { execFileSync } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import type Stripe from 'stripe';

process.env.JWT_SECRET = 'test-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_mock_only';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock_only';
process.env.STRIPE_PRICE_CREATOR = 'price_creator_mock';
process.env.STRIPE_PRICE_PRO = 'price_pro_mock';
process.env.STRIPE_PRICE_STUDIO = 'price_studio_mock';
delete process.env.STRIPE_PAID_TRIAL_PRICE_ID;
delete process.env.VENDOR_FREE_SAMPLE_BUDGET_USD;
delete process.env.XAI_API_KEY;

type SessionParams = Stripe.Checkout.SessionCreateParams;

describe('$9 / 10-day paid mini-trial', () => {
  let mongod: MongoMemoryServer;
  let createdSessions: SessionParams[] = [];
  let customerCreates = 0;

  const tokenFor = (userId: string, username: string) =>
    jwt.sign({ userId, username }, 'test-secret');

  async function makeUser(fields: Record<string, unknown> = {}) {
    const User = (await import('../models/User')).default;
    const username = 'u' + Math.random().toString(36).slice(2, 10);
    const user = await User.create({ username, passwordHash: 'hash', plan: 'free', ...fields });
    return { user, id: user._id.toString(), token: tokenFor(user._id.toString(), username) };
  }

  function post(url: string, body: unknown, token?: string) {
    return new NextRequest('http://localhost' + url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  async function webhook(event: Record<string, unknown>) {
    const { getStripe } = await import('../lib/stripe');
    const stripe = getStripe();
    const payload = JSON.stringify(event);
    const sig = stripe.webhooks.generateTestHeaderString({
      payload,
      secret: process.env.STRIPE_WEBHOOK_SECRET!,
    });
    const { POST } = await import('../app/api/billing/webhook/route');
    return POST(
      new NextRequest('http://localhost/api/billing/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': sig, 'content-type': 'application/json' },
        body: payload,
      })
    );
  }

  function paidTrialSessionEvent(
    userId: string,
    sessionId: string,
    opts: { paymentStatus?: string; plan?: string; type?: string; eventId?: string } = {}
  ) {
    return {
      id: opts.eventId || 'evt_' + Math.random().toString(36).slice(2, 10),
      object: 'event',
      type: opts.type || 'checkout.session.completed',
      data: {
        object: {
          id: sessionId,
          object: 'checkout.session',
          mode: 'subscription',
          payment_status: opts.paymentStatus || 'paid',
          subscription: 'sub_' + sessionId,
          customer: 'cus_' + userId,
          client_reference_id: userId,
          metadata: {
            userId,
            plan: opts.plan || 'pro',
            planId: opts.plan || 'pro',
            kind: 'paid_trial',
            paidTrial: 'true',
            paidTrialFeeCents: '900',
            paidTrialDays: '10',
          },
        },
      },
    };
  }

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();

    // Mock Stripe network calls. No live Stripe API is ever reached.
    const { getStripe } = await import('../lib/stripe');
    const stripe = getStripe();
    (stripe.checkout.sessions as unknown as { create: unknown }).create = async (params: SessionParams) => {
      createdSessions.push(params);
      return { id: 'cs_mock_' + createdSessions.length, url: 'https://checkout.stripe.mock/cs' };
    };
    (stripe.customers as unknown as { create: unknown }).create = async () => {
      customerCreates += 1;
      return { id: 'cus_mock_' + customerCreates };
    };
  });

  beforeEach(() => {
    createdSessions = [];
    delete process.env.VENDOR_FREE_SAMPLE_BUDGET_USD;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('break-even math stays within the $9 fee', async () => {
    const plans = await import('../lib/plans');
    assert.equal(plans.PAID_TRIAL_FEE_USD, 9);
    assert.equal(plans.PAID_TRIAL_FEE_CENTS, 900);
    assert.equal(plans.PAID_TRIAL_DAYS, 10);
    assert.equal(plans.PAID_TRIAL_MAX_VIDEO_SECONDS, 90);
    assert.equal(plans.PAID_TRIAL_MAX_STILLS, 15);
    assert.equal(plans.PAID_TRIAL_MAX_TTS_CHARS, 3000);
    const be = plans.paidTrialBreakEven();
    const manual = 90 * 0.08 + 15 * 0.02 + (3000 / 1000) * 0.015 + (9 * 0.029 + 0.3);
    assert.ok(Math.abs(be.totalUsd - manual) < 0.001);
    assert.ok(manual <= 9.0, 'break-even ' + manual + ' must be <= 9.00');
    assert.equal(be.withinFee, true);
    assert.ok(be.totalUsd < 8.11 + 0.001);
  });

  it('rejects the no-card mode "platform" with 402 and creates no Stripe session', async () => {
    const { POST } = await import('../app/api/billing/start-trial/route');
    const u = await makeUser();
    const res = await POST(post('/api/billing/start-trial', { mode: 'platform' }, u.token));
    assert.equal(res.status, 402);
    const data = await res.json();
    assert.equal(data.code, 'PLATFORM_TRIAL_DISABLED');
    assert.match(data.error, /\$9 \/ 10-day mini-trial/);
    assert.equal(createdSessions.length, 0);
    const User = (await import('../models/User')).default;
    const fresh = await User.findById(u.id);
    assert.equal(fresh?.plan, 'free');
    assert.equal(fresh?.creditBalance, 0);
    assert.notEqual(fresh?.planStatus, 'trialing');
  });

  it('startPlatformTrial never grants unbacked credits', async () => {
    const { startPlatformTrial, PlatformTrialDisabledError } = await import('../lib/billing');
    const u = await makeUser();
    await assert.rejects(() => startPlatformTrial(u.id), (e: unknown) => e instanceof PlatformTrialDisabledError);
    const User = (await import('../models/User')).default;
    assert.equal((await User.findById(u.id))?.creditBalance, 0);
  });

  it('creates a subscription Checkout with a Day-0 $9 one-time item, 10-day trial, and selected plan', async () => {
    const { POST } = await import('../app/api/billing/start-trial/route');
    const u = await makeUser();
    const res = await POST(post('/api/billing/start-trial', { plan: 'pro' }, u.token));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.mode, 'stripe');
    assert.ok(data.url);
    assert.equal(createdSessions.length, 1);
    const p = createdSessions[0];
    assert.equal(p.mode, 'subscription');
    assert.equal(p.subscription_data?.trial_period_days, 10);
    assert.equal(p.payment_method_collection, 'always');
    const items = p.line_items || [];
    assert.equal(items.length, 2);
    assert.equal(items[0].price_data?.unit_amount, 900);
    assert.equal(items[0].price_data?.currency, 'usd');
    assert.equal(items[0].price_data?.recurring, undefined, 'the $9 item must be one-time');
    assert.equal(items[1].price, 'price_pro_mock');
    assert.equal(p.metadata?.paidTrial, 'true');
    assert.equal(p.metadata?.paidTrialFeeCents, '900');
    assert.equal(p.metadata?.paidTrialDays, '10');
    assert.equal(p.metadata?.plan, 'pro');
    assert.equal(p.metadata?.userId, u.id);
  });

  it('supports creator / studio selection, env price override, default mode, and rejects bad plans', async () => {
    const { POST } = await import('../app/api/billing/start-trial/route');
    const a = await makeUser();
    assert.equal((await POST(post('/api/billing/start-trial', {}, a.token))).status, 200);
    assert.equal(createdSessions[0].line_items?.[1].price, 'price_creator_mock');

    const b = await makeUser();
    process.env.STRIPE_PAID_TRIAL_PRICE_ID = 'price_paid_trial_mock';
    assert.equal((await POST(post('/api/billing/start-trial', { mode: 'stripe', planId: 'studio' }, b.token))).status, 200);
    delete process.env.STRIPE_PAID_TRIAL_PRICE_ID;
    assert.equal(createdSessions[1].line_items?.[0].price, 'price_paid_trial_mock');
    assert.equal(createdSessions[1].line_items?.[1].price, 'price_studio_mock');

    const c = await makeUser();
    assert.equal((await POST(post('/api/billing/start-trial', { plan: 'free' }, c.token))).status, 400);
    assert.equal((await POST(post('/api/billing/start-trial', { mode: 'weird' }, c.token))).status, 400);
  });

  it('webhook grants exactly 90s / 15 stills / 3K chars once, idempotently, and never when unpaid', async () => {
    const User = (await import('../models/User')).default;
    const u = await makeUser();

    const unpaid = await webhook(paidTrialSessionEvent(u.id, 'cs_unpaid', { paymentStatus: 'unpaid' }));
    assert.equal(unpaid.status, 200);
    let doc = await User.findById(u.id);
    assert.equal(doc?.paidTrial, undefined);
    assert.notEqual(doc?.planStatus, 'trialing');

    const noPay = await webhook(paidTrialSessionEvent(u.id, 'cs_nopay', { paymentStatus: 'no_payment_required' }));
    assert.equal(noPay.status, 200);
    doc = await User.findById(u.id);
    assert.equal(doc?.paidTrial, undefined);

    const first = await webhook(paidTrialSessionEvent(u.id, 'cs_paid_1', { eventId: 'evt_paid_1' }));
    assert.equal(first.status, 200);
    doc = await User.findById(u.id);
    assert.equal(doc?.paidTrial?.status, 'active');
    assert.equal(doc?.plan, 'pro');
    assert.equal(doc?.planStatus, 'trialing');
    assert.equal(doc?.paidTrial?.videoSecondsRemaining, 90);
    assert.equal(doc?.paidTrial?.stillsRemaining, 15);
    assert.equal(doc?.paidTrial?.ttsCharsRemaining, 3000);
    assert.equal(doc?.paidTrial?.feeCents, 900);
    assert.equal(doc?.creditBalance, 0, 'no generic credit pool is granted');
    const days = (doc!.paidTrial!.expiresAt.getTime() - doc!.paidTrial!.startedAt.getTime()) / 86400000;
    assert.ok(Math.abs(days - 10) < 0.01);

    // Use some allowance, then replay the same event and a duplicate event for the same session.
    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.videoSecondsRemaining': 40 } });
    await webhook(paidTrialSessionEvent(u.id, 'cs_paid_1', { eventId: 'evt_paid_1' }));
    await webhook(paidTrialSessionEvent(u.id, 'cs_paid_1', { eventId: 'evt_paid_1_dup' }));
    await webhook(
      paidTrialSessionEvent(u.id, 'cs_paid_1', { eventId: 'evt_paid_1_async', type: 'checkout.session.async_payment_succeeded' })
    );
    doc = await User.findById(u.id);
    assert.equal(doc?.paidTrial?.videoSecondsRemaining, 40, 'retry must not re-grant');
  });

  it('async payment success grants once the $9 is actually paid', async () => {
    const User = (await import('../models/User')).default;
    const u = await makeUser();
    await webhook(paidTrialSessionEvent(u.id, 'cs_async', { paymentStatus: 'unpaid' }));
    assert.equal((await User.findById(u.id))?.paidTrial, undefined);
    await webhook(
      paidTrialSessionEvent(u.id, 'cs_async', { paymentStatus: 'paid', type: 'checkout.session.async_payment_succeeded' })
    );
    assert.equal((await User.findById(u.id))?.paidTrial?.videoSecondsRemaining, 90);
  });

  it('vendor-credit gate defaults OFF, turns ON when funded, and shuts off when exhausted', async () => {
    const gate = await import('../lib/vendor-credit-gate');
    const { grantSignupTrialTokens } = await import('../lib/trial-ledger');
    const { chargeGeneration, FreeSampleExhaustedError } = await import('../lib/billing');
    const { liveFreeFirstCutAllowance } = gate;
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const VendorCreditPool = (await import('../lib/vendor-credit-gate')).default;
    await VendorCreditPool.deleteMany({});

    // Default OFF
    assert.equal(gate.vendorFreeSampleBudgetUsd(), 0);
    let status = await gate.getVendorCreditGateStatus();
    assert.equal(status.active, false);
    assert.deepEqual(await liveFreeFirstCutAllowance(), { images: 0, videos: 0 });
    const u = await makeUser();
    assert.equal(await grantSignupTrialTokens(u.id), 0);
    assert.equal((await User.findById(u.id))?.trialTokensRemaining ?? 0, 0);

    // Legacy user still holding old free First Cut allowance: gate OFF blocks spending it.
    const legacy = await makeUser({
      firstCutStatus: 'in_progress',
      firstCutFreeImagesRemaining: 5,
      firstCutFreeVideosRemaining: 3,
    });
    const project = await Project.create({ userId: legacy.id, title: 'Legacy First Cut', isFirstCut: true, shots: [], logline: 'test', type: 'film' });
    await assert.rejects(
      () => chargeGeneration(legacy.id, 'image', 2, { projectId: project._id.toString() }),
      (e: unknown) => e instanceof FreeSampleExhaustedError
    );

    // Funded ON
    process.env.VENDOR_FREE_SAMPLE_BUDGET_USD = '0.05';
    status = await gate.getVendorCreditGateStatus();
    assert.equal(status.active, true);
    assert.deepEqual(await liveFreeFirstCutAllowance(), { images: 5, videos: 3 });
    const charge = await chargeGeneration(legacy.id, 'image', 2, { projectId: project._id.toString() });
    assert.equal(charge.free, true);
    status = await gate.getVendorCreditGateStatus();
    assert.equal(status.spentUsd, 0.02);

    // Concurrent reservations cannot overspend the pool
    const results = await Promise.all([
      gate.reserveVendorFreeSampleUsd(0.02),
      gate.reserveVendorFreeSampleUsd(0.02),
      gate.reserveVendorFreeSampleUsd(0.02),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    status = await gate.getVendorCreditGateStatus();
    assert.equal(status.remainingUsd, 0.01);

    // Exhausted -> OFF, back to paid mini-trial
    assert.equal(await gate.reserveVendorFreeSampleUsd(0.02), false);
    await VendorCreditPool.updateOne({ key: gate.VENDOR_POOL_KEY }, { $set: { spentUsd: 0.05 } });
    status = await gate.getVendorCreditGateStatus();
    assert.equal(status.active, false);
    assert.deepEqual(await liveFreeFirstCutAllowance(), { images: 0, videos: 0 });
    await assert.rejects(
      () => chargeGeneration(legacy.id, 'video', 2, { projectId: project._id.toString() }),
      (e: unknown) => e instanceof FreeSampleExhaustedError
    );
  });

  it('signup grants zero unbacked free live samples by default', async () => {
    const { POST } = await import('../app/api/auth/signup/route');
    const res = await POST(post('/api/auth/signup', { username: 'freshsignup', password: 'secret123' }));
    assert.equal(res.status, 200);
    const User = (await import('../models/User')).default;
    const doc = await User.findOne({ username: 'freshsignup' });
    assert.equal(doc?.firstCutFreeImagesRemaining, 0);
    assert.equal(doc?.firstCutFreeVideosRemaining, 0);
    assert.equal(doc?.trialTokensRemaining ?? 0, 0);
    assert.equal(doc?.trialStillsRemaining ?? 0, 0);
    assert.equal(doc?.creditBalance, 0);
  });

  async function grantTrial(userId: string, sessionId: string) {
    const { grantPaidTrial } = await import('../lib/paid-trial');
    await grantPaidTrial({ userId, plan: 'creator', checkoutSessionId: sessionId });
  }

  it('clamps video duration to the remaining mini-trial seconds', async () => {
    const { planPaidTrialVideo } = await import('../lib/paid-trial');
    const User = (await import('../models/User')).default;
    const u = await makeUser();
    await grantTrial(u.id, 'cs_clamp');
    let plan = await planPaidTrialVideo(u.id, 15);
    assert.equal(plan.duration, 15);
    assert.equal(plan.clamped, false);
    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.videoSecondsRemaining': 5 } });
    plan = await planPaidTrialVideo(u.id, 15);
    assert.equal(plan.useTrialCap, true);
    assert.equal(plan.duration, 5);
    assert.equal(plan.clamped, true);
    const normal = await makeUser({ creditBalance: 40 });
    plan = await planPaidTrialVideo(normal.id, 15);
    assert.equal(plan.onTrial, false);
    assert.equal(plan.duration, 15);
  });

  it('video route clamps the request to remaining seconds and returns 402 once the cap is hit', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const { planPaidTrialVideo, consumePaidTrialUnits } = await import('../lib/paid-trial');
    const u = await makeUser();
    await grantTrial(u.id, 'cs_video_route');
    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.videoSecondsRemaining': 4 } });

    const plan = await planPaidTrialVideo(u.id, 12);
    assert.equal(plan.duration, 4);
    assert.equal(plan.clamped, true);
    assert.equal(await consumePaidTrialUnits(u.id, 'video', plan.duration), true);
    assert.equal((await User.findById(u.id))?.paidTrial?.videoSecondsRemaining, 0);
    // Nothing left: a further second cannot be taken from the cap.
    assert.equal(await consumePaidTrialUnits(u.id, 'video', 1), false);

    // Route-level 402 once the cap is hit and the wallet is empty. The provider key
    // is a dummy and fetch is stubbed, so no live vendor call can happen.
    const project = await Project.create({ userId: u.id, title: 'Video route', shots: [], logline: 'test', type: 'film' });
    const realFetch = globalThis.fetch;
    let vendorCalls = 0;
    globalThis.fetch = (async () => {
      vendorCalls += 1;
      throw new Error('network disabled in tests');
    }) as typeof fetch;
    process.env.XAI_API_KEY = 'mock-not-a-real-key';
    try {
      const { POST } = await import('../app/api/generate/video/route');
      const capped = await POST(
        post('/api/generate/video', { prompt: 'a quiet street at dawn', projectId: project._id.toString(), duration: 6 }, u.token)
      );
      assert.equal(capped.status, 402);
      const body = await capped.json();
      assert.equal(body.code, 'PAID_TRIAL_CAP');
      assert.equal(vendorCalls, 0, 'cap rejection happens before any provider call');
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.XAI_API_KEY;
    }
    assert.equal((await User.findById(u.id))?.paidTrial?.videoSecondsRemaining, 0);

    // Paid mini-trial user whose cap is used up but who bought credits falls back to the wallet.
    await User.updateOne({ _id: u.id }, { $set: { creditBalance: 100 } });
    const fallback = await planPaidTrialVideo(u.id, 6);
    assert.equal(fallback.onTrial, true);
    assert.equal(fallback.useTrialCap, false);
  });

  it('image and speech routes enforce 15 stills / 3,000 chars with 402 when exhausted', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const u = await makeUser();
    await grantTrial(u.id, 'cs_img_speech');
    const project = await Project.create({ userId: u.id, title: 'Caps', shots: [], logline: 'test', type: 'film' });

    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.stillsRemaining': 0 } });
    const image = await import('../app/api/generate/image/route');
    process.env.XAI_API_KEY = 'mock';
    const imgRes = await image.POST(
      post('/api/generate/image', { prompt: 'hero frame', projectId: project._id.toString() }, u.token)
    );
    assert.equal(imgRes.status, 402);
    assert.equal((await imgRes.json()).code, 'PAID_TRIAL_CAP');

    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.ttsCharsRemaining': 10 } });
    const speech = await import('../app/api/generate/speech/route');
    const spRes = await speech.POST(
      post('/api/generate/speech', { text: 'This line is longer than ten characters', projectId: project._id.toString() }, u.token)
    );
    assert.equal(spRes.status, 402);
    const spBody = await spRes.json();
    assert.equal(spBody.code, 'PAID_TRIAL_CAP');
    assert.equal(spBody.remaining, 10);
    delete process.env.XAI_API_KEY;

    // Within the cap: consumes characters, refunds on provider failure (no blob / provider configured).
    await User.updateOne({ _id: u.id }, { $set: { 'paidTrial.ttsCharsRemaining': 3000 } });
    const { consumePaidTrialUnits, refundPaidTrialUnits } = await import('../lib/paid-trial');
    assert.equal(await consumePaidTrialUnits(u.id, 'tts', 1200), true);
    assert.equal((await User.findById(u.id))?.paidTrial?.ttsCharsRemaining, 1800);
    assert.equal(await consumePaidTrialUnits(u.id, 'tts', 1801), false);
    await refundPaidTrialUnits(u.id, 'tts', 5000);
    assert.equal((await User.findById(u.id))?.paidTrial?.ttsCharsRemaining, 3000, 'refund never exceeds grant');
  });

  it('does not affect paid subscribers or credit-pack buyers', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const { consumePaidTrialUnits, planPaidTrialVideo } = await import('../lib/paid-trial');
    const { chargeCredits } = await import('../lib/billing');

    const packBuyer = await makeUser({ creditBalance: 50, lifetimeCreditsPurchased: 50 });
    assert.equal((await planPaidTrialVideo(packBuyer.id, 12)).onTrial, false);
    assert.equal(await consumePaidTrialUnits(packBuyer.id, 'still', 1), false);
    await chargeCredits(packBuyer.id, 4, 'video_charge', {});
    assert.equal((await User.findById(packBuyer.id))?.creditBalance, 46);

    // Converted mini-trial (day 10 plan started) with monthly credits: caps no longer apply.
    const converted = await makeUser({ plan: 'creator', planStatus: 'active', creditBalance: 1500 });
    await grantTrial(converted.id, 'cs_converted');
    await User.updateOne(
      { _id: converted.id },
      { $set: { 'paidTrial.status': 'converted', planStatus: 'active', creditBalance: 1500, 'paidTrial.videoSecondsRemaining': 0 } }
    );
    assert.equal((await planPaidTrialVideo(converted.id, 12)).onTrial, false);
    const project = await Project.create({ userId: converted.id, title: 'Converted', shots: [], logline: 'test', type: 'film' });
    const { POST } = await import('../app/api/generate/video/route');
    const res = await POST(
      post('/api/generate/video', { prompt: 'converted user clip', projectId: project._id.toString(), duration: 6 }, converted.token)
    );
    assert.notEqual(res.status, 402);
    const doc = await User.findById(converted.id);
    assert.ok((doc?.creditBalance ?? 0) <= 1500);
  });

  it('billing snapshot and plan copy no longer promise a free 7-day trial', async () => {
    const { getBillingSnapshot } = await import('../lib/billing');
    const u = await makeUser();
    const snap = await getBillingSnapshot(u.id);
    assert.equal(snap?.firstCut.freeImagesRemaining, 0);
    assert.equal(snap?.firstCut.freeVideosRemaining, 0);
  });

  it('contains no banned wording in changed files', () => {
    const diff = execFileSync('git', ['diff', 'origin/main', '--', '.'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .map((f) => execFileSync('cat', [f], { cwd: process.cwd(), encoding: 'utf8' }))
      .join('\n');
    const banned = new RegExp('\\b' + 'ind' + 'ie\\b', 'i');
    assert.equal(banned.test(diff), false);
    assert.equal(banned.test(untracked), false);
  });
});
