import { NextResponse } from 'next/server';
import { isStripeConfigured } from '@/lib/stripe';
import { ENGINE_SPECS, engineConfigured } from '@/lib/video/engines';

/**
 * Launch readiness probe — safe to call publicly.
 * Does not expose secrets; only boolean capability flags.
 */
export async function GET() {
  const checks = {
    mongodb: Boolean(process.env.MONGODB_URI),
    jwt: Boolean(process.env.JWT_SECRET),
    xai: Boolean(process.env.XAI_API_KEY),
    replicate: Boolean(process.env.REPLICATE_API_TOKEN),
    blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    stripe: isStripeConfigured(),
    stripeWebhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET),
    stripePrices: {
      creator: Boolean(process.env.STRIPE_PRICE_CREATOR),
      pro: Boolean(process.env.STRIPE_PRICE_PRO),
      studio: Boolean(process.env.STRIPE_PRICE_STUDIO),
      pack200: Boolean(process.env.STRIPE_PRICE_PACK_200),
      pack1000: Boolean(process.env.STRIPE_PRICE_PACK_1000),
      pack5000: Boolean(process.env.STRIPE_PRICE_PACK_5000),
    },
    upstash: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
    sendgrid: Boolean(process.env.SENDGRID_API_KEY),
    beehiiv: Boolean(process.env.BEEHIIV_API_KEY && process.env.BEEHIIV_PUBLICATION_ID),
    renderWorker: Boolean(process.env.RENDER_WORKER_URL),
    appUrl: Boolean(process.env.NEXT_PUBLIC_APP_URL),
  };

  const requiredForLaunch = ['mongodb', 'jwt', 'xai', 'blob'] as const;
  const requiredForPayments = ['stripe', 'stripeWebhook'] as const;

  const coreReady = requiredForLaunch.every((k) => checks[k]);
  const paymentsReady =
    checks.stripe &&
    checks.stripeWebhook &&
    Object.values(checks.stripePrices).every(Boolean);

  const status = coreReady ? (paymentsReady ? 'ready' : 'core_ready') : 'not_ready';

  const videoEngines = {
    xai: Boolean(process.env.XAI_API_KEY),
    replicate: Boolean(process.env.REPLICATE_API_TOKEN),
    runway: Boolean(process.env.RUNWAYML_API_SECRET),
    minimax: Boolean(process.env.MINIMAX_API_KEY),
    ltx: Boolean(process.env.LTX_API_KEY),
    pixverse: Boolean(process.env.PIXVERSE_API_KEY),
    dashscope: Boolean(process.env.DASHSCOPE_API_KEY),
    muse: Boolean(process.env.META_MUSE_API_KEY || process.env.MODEL_API_KEY),
    enabled: ENGINE_SPECS.filter((spec) => engineConfigured(spec)).map((spec) => spec.id),
  };

  return NextResponse.json({
    ok: coreReady,
    status,
    service: 'moviedirector',
    checks,
    videoEngines,
    messages: {
      core: coreReady
        ? 'Auth + DB + Grok + Blob configured — generation can run.'
        : 'Missing one of: MONGODB_URI, JWT_SECRET, XAI_API_KEY, BLOB_READ_WRITE_TOKEN',
      payments: paymentsReady
        ? 'Stripe membership + credit packs ready to collect revenue.'
        : 'Set STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and STRIPE_PRICE_* env vars to unlock checkout.',
      massOnboarding: coreReady
        ? 'Users can sign up, create projects, preview the $0 pre-rendered sample (free signups receive 0 credits), publish to feed.'
        : 'Complete core env vars before inviting users.',
    },
    timestamp: new Date().toISOString(),
  });
}
