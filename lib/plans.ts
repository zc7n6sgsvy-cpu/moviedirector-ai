/**
 * MovieDirector.ai — plan catalog (episode-honest).
 *
 * User goal: 15-min sitcom episodes. Physics: xAI video ≈ $0.05/sec.
 *   15 min pure final ≈ $45 API   |  25 min pure ≈ $75 API
 *   $39 fee cannot buy 25 min continuous Grok video without losing money.
 *
 * What we promise instead (see lib/episode-economy.ts):
 *   Creator $39  — short episode / cold open cycle: ~8–12 min finished video,
 *                  hybrid assemble can feel like 12–15 min with stills + VO.
 *   Pro $99      — one 15-min episode with retake buffer.
 *   Studio $299  — 2–3× 15-min episodes.
 *
 * Credits meter usage; the fee is the real budget. We size credits so maxing
 * final video ≈ break-even on COGS for that tier (thin margin, high retention).
 */

import {
  episodePromiseForPrice,
  pureFinalSecondsAtBreakEven,
} from '@/lib/episode-economy';

export type PlanId = 'free' | 'creator' | 'pro' | 'studio';

export type PaidPlanId = Exclude<PlanId, 'free'>;

/**
 * $9 / 10-day paid mini-trial (approved by Ryan on 2026-12-23).
 *
 * Day 0: $9 charged upfront in Stripe Checkout. Day 10: the selected recurring
 * plan starts unless canceled. Break-even at list COGS:
 *   90s video x $0.08/s          = $7.20
 *   15 stills x $0.02            = $0.30
 *   3,000 TTS chars x $0.015/1K  = $0.045
 *   Stripe 2.9% + $0.30          = $0.561
 *   total                        = $8.106 <= $9.00
 * Caps are enforced per unit (seconds / stills / chars), never as a generic
 * credit pool that could be spent past $9.
 */
export const PAID_TRIAL_FEE_USD = 9;
export const PAID_TRIAL_FEE_CENTS = 900;
export const PAID_TRIAL_DAYS = 10;
export const PAID_TRIAL_MAX_VIDEO_SECONDS = 90;
export const PAID_TRIAL_MAX_STILLS = 15;
export const PAID_TRIAL_MAX_TTS_CHARS = 3000;
export const PAID_TRIAL_DEFAULT_PLAN: PaidPlanId = 'creator';

/** List COGS used for the paid mini-trial break-even check. */
export const PAID_TRIAL_COGS = {
  videoUsdPerSecond: 0.08,
  imageUsd: 0.02,
  ttsUsdPer1kChars: 0.015,
  stripePercent: 0.029,
  stripeFixedUsd: 0.3,
} as const;

export function paidTrialBreakEven() {
  const videoUsd = PAID_TRIAL_MAX_VIDEO_SECONDS * PAID_TRIAL_COGS.videoUsdPerSecond;
  const stillsUsd = PAID_TRIAL_MAX_STILLS * PAID_TRIAL_COGS.imageUsd;
  const ttsUsd = (PAID_TRIAL_MAX_TTS_CHARS / 1000) * PAID_TRIAL_COGS.ttsUsdPer1kChars;
  const stripeFeeUsd =
    PAID_TRIAL_FEE_USD * PAID_TRIAL_COGS.stripePercent + PAID_TRIAL_COGS.stripeFixedUsd;
  const totalUsd = videoUsd + stillsUsd + ttsUsd + stripeFeeUsd;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    videoUsd: round(videoUsd),
    stillsUsd: round(stillsUsd),
    ttsUsd: round(ttsUsd),
    stripeFeeUsd: round(stripeFeeUsd),
    totalUsd: round(totalUsd),
    feeUsd: PAID_TRIAL_FEE_USD,
    withinFee: totalUsd <= PAID_TRIAL_FEE_USD + 1e-9,
  };
}

/** Credit-equivalent of the paid mini-trial caps, aligned with CREDIT_COSTS (reference only). */
export function paidTrialCreditEquivalent(): number {
  return (
    PAID_TRIAL_MAX_VIDEO_SECONDS * CREDIT_COSTS.videoPerSecond +
    PAID_TRIAL_MAX_STILLS * CREDIT_COSTS.image +
    (PAID_TRIAL_MAX_TTS_CHARS / 1000) * CREDIT_COSTS.speech
  );
}

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'creator' || value === 'pro' || value === 'studio';
}

export const PAID_TRIAL_COPY = {
  name: '$9 / 10-day mini-trial',
  allowance: 'Up to 90s of video, 15 stills, and 3,000 voice characters',
  after:
    'Then your selected plan starts on day 10 unless you cancel. The $0 pre-rendered sample stays free to preview.',
} as const;

export type CreditPackId =
  | 'pack_200'
  | 'pack_1000'
  | 'pack_5000'
  | 'pack_showrunner_1k'
  | 'pack_studio_2k'
  | 'pack_network_5k'
  | 'pack_executive_10k';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthlyUsd: number;
  monthlyCredits: number;
  signupCredits: number;
  maxProjects: number;
  features: string[];
  highlighted?: boolean;
  stripePriceEnv: string | null;
  genVideoPerHour: number;
  genImagePerHour: number;
  genBatchPerHour: number;
  /** Honest product promise for billing UI */
  episodePromise?: string;
}

export interface CreditPackDefinition {
  id: CreditPackId;
  name: string;
  credits: number;
  priceUsd: number;
  stripePriceEnv: string;
  bestValue?: boolean;
  tier?: 'standard' | 'high_ticket';
  prerequisite?: string;
  includes?: string[];
  disclaimer?: string;
}

/**
 * Credit costs — keep final video low enough that included minutes match fee.
 * 2 cr/s final → 1 min final = 120 cr. Creator 1500 cr ≈ 12.5 min pure final.
 */
export const CREDIT_COSTS = {
  image: 2,
  imageDraft: 1,
  videoPerSecond: 2,
  videoDraftPerSecond: 1,
  retakeMultiplier: 0.5,
  speech: 1,
} as const;

/** Credits to cover ~break-even pure final seconds at current video rate. */
function creditsForBreakEvenFinal(planUsd: number, buffer = 1.05): number {
  const secs = pureFinalSecondsAtBreakEven(planUsd);
  return Math.round(secs * CREDIT_COSTS.videoPerSecond * buffer);
}

const creatorPromise = episodePromiseForPrice(39);
const proPromise = episodePromiseForPrice(99);
const studioPromise = episodePromiseForPrice(299);

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free Director',
    tagline: 'Plan free. Preview the $0 pre-rendered sample.',
    priceMonthlyUsd: 0,
    monthlyCredits: 0,
    signupCredits: 0,
    maxProjects: 5,
    features: [
      'First Cut: plan your sample and preview the $0 pre-rendered sample',
      'Unlimited free Lab — plan the whole episode before you spend',
      'Draft mode · half-price retakes · cast memory',
      'Publish sample to the feed',
      'Then the $9 / 10-day mini-trial for real episode volume',
    ],
    episodePromise: 'Sample only — then trial for volume',
    stripePriceEnv: null,
    genVideoPerHour: 4,
    genImagePerHour: 12,
    genBatchPerHour: 1,
  },
  creator: {
    id: 'creator',
    name: 'Creator',
    tagline: 'Ship a short episode every month.',
    priceMonthlyUsd: 39,
    /**
     * ~12.5 min pure final at 2 cr/s, or ~8–9 min with heavy editing waste.
     * Hybrid sitcom assemble (stills + VO + bridges) can feel like 12–15 min.
     * NOT 25 min continuous Grok video — that alone is ~$75 API.
     */
    monthlyCredits: Math.max(1500, creditsForBreakEvenFinal(39, 1.0)),
    signupCredits: 0,
    maxProjects: 25,
    features: [
      '$9 / 10-day mini-trial: up to 90s video, 15 stills, 3K voice chars',
      `${Math.max(1500, creditsForBreakEvenFinal(39, 1.0)).toLocaleString()} credits / month (use it or lose it)`,
      'Membership fee separate from allotment — credits do not roll over',
      creatorPromise.headline,
      'Plan free. Attach external Grok Imagine clips at no credit cost. Credits power in-app Grok and voice.',
      'Cast memory + continuity bridges + Marketing Studio',
    ],
    episodePromise: creatorPromise.headline,
    highlighted: true,
    stripePriceEnv: 'STRIPE_PRICE_CREATOR',
    genVideoPerHour: 40,
    genImagePerHour: 100,
    genBatchPerHour: 10,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'One full 15-minute episode each month.',
    priceMonthlyUsd: 99,
    /** 15 min pure ≈ $45; with 1.5× waste ≈ $67.50 — fits $99 with margin */
    monthlyCredits: Math.max(4000, creditsForBreakEvenFinal(99, 1.15)),
    signupCredits: 0,
    maxProjects: 100,
    features: [
      `${Math.max(4000, creditsForBreakEvenFinal(99, 1.15)).toLocaleString()} credits / month`,
      proPromise.headline,
      'Retake buffer for a real 15-min cut',
      'Best top-up rate · hard batch gen',
      '100 projects · weekly drop pace',
    ],
    episodePromise: proPromise.headline,
    stripePriceEnv: 'STRIPE_PRICE_PRO',
    genVideoPerHour: 80,
    genImagePerHour: 200,
    genBatchPerHour: 20,
  },
  studio: {
    id: 'studio',
    name: 'Studio',
    tagline: '2–3 full episodes. Series volume.',
    priceMonthlyUsd: 299,
    monthlyCredits: Math.max(12000, creditsForBreakEvenFinal(299, 1.1)),
    signupCredits: 0,
    maxProjects: 500,
    features: [
      `${Math.max(12000, creditsForBreakEvenFinal(299, 1.1)).toLocaleString()} credits / month`,
      studioPromise.headline,
      'Series / channel production volume',
      'Highest throughput for series production',
      'Custom / annual invoicing (contact)',
    ],
    episodePromise: studioPromise.headline,
    stripePriceEnv: 'STRIPE_PRICE_STUDIO',
    genVideoPerHour: 150,
    genImagePerHour: 400,
    genBatchPerHour: 40,
  },
};

export const CREDIT_PACKS: CreditPackDefinition[] = [
  {
    id: 'pack_200',
    name: 'Starter Pack',
    /** ~3+ min final top-up */
    credits: 500,
    priceUsd: 19,
    stripePriceEnv: 'STRIPE_PRICE_PACK_200',
  },
  {
    id: 'pack_1000',
    name: 'Episode Pack',
    /** Roughly another short episode of final */
    credits: 2500,
    priceUsd: 79,
    stripePriceEnv: 'STRIPE_PRICE_PACK_1000',
    bestValue: true,
  },
  {
    id: 'pack_5000',
    name: 'Series Pack',
    credits: 12000,
    priceUsd: 299,
    stripePriceEnv: 'STRIPE_PRICE_PACK_5000',
  },
  {
    id: 'pack_showrunner_1k',
    name: 'Showrunner Pack',
    credits: 40000,
    priceUsd: 1000,
    stripePriceEnv: 'STRIPE_PRICE_PACK_SHOWRUNNER_1K',
    tier: 'high_ticket',
    prerequisite: '3-min Show Bible check (1 lead character + 1 set + premise) + 15-min Fluency Gate',
    includes: [
      '40,000 studio credits',
      'All 3 Spend Modes (Reserve / Unhinged / Full Throttle)',
      'Guided First-Scene Fluency walkthrough ($0 dry-run + test scene)',
    ],
    disclaimer: 'Credits meter generation usage and do not guarantee a specific number of finished episodes.',
  },
  {
    id: 'pack_studio_2k',
    name: 'Production Studio Pack',
    credits: 85000,
    priceUsd: 2000,
    stripePriceEnv: 'STRIPE_PRICE_PACK_STUDIO_2K',
    tier: 'high_ticket',
    prerequisite: 'Approved Show Bible + uploaded reference pack + 15-min Fluency Gate',
    includes: [
      '85,000 studio credits',
      'White-glove Universe pre-seeding (cast, towns/sets, props, Style DNA)',
      'Multi-seat Universe sharing for your team',
    ],
    disclaimer: 'Credits meter generation usage and do not guarantee a specific number of finished episodes.',
  },
  {
    id: 'pack_network_5k',
    name: 'Network Season Pack',
    credits: 225000,
    priceUsd: 5000,
    stripePriceEnv: 'STRIPE_PRICE_PACK_NETWORK_5K',
    bestValue: true,
    tier: 'high_ticket',
    prerequisite: 'Season Bible + reference pack + 15-min Fluency Gate + kickoff call',
    includes: [
      '225,000 studio credits',
      'Full multi-episode Season Universe build-out (cast, locations, props, Style DNA)',
      'Brand Watermark & commercial-break setup + priority pilot onboarding',
    ],
    disclaimer: 'Credits meter generation usage and do not guarantee a specific number of finished episodes.',
  },
  {
    id: 'pack_executive_10k',
    name: 'Executive Slate',
    credits: 480000,
    priceUsd: 10000,
    stripePriceEnv: 'STRIPE_PRICE_PACK_EXECUTIVE_10K',
    tier: 'high_ticket',
    prerequisite: 'Kickoff brief + multi-show slate goals + 15-min Fluency Gate',
    includes: [
      '480,000 studio credits',
      'Dedicated white-glove multi-show Universe & Bible onboarding',
      'Custom Brand Watermark / commercial breaks + hands-on support through first episode export',
    ],
    disclaimer: 'Credits meter generation usage and do not guarantee a specific number of finished episodes.',
  },
];

export function speechCredits(): number {
  return CREDIT_COSTS.speech;
}

export function videoCreditsForDuration(durationSec: number): number {
  const sec = Math.min(15, Math.max(1, Math.round(durationSec || 8)));
  return sec * CREDIT_COSTS.videoPerSecond;
}

export function imageCredits(): number {
  return CREDIT_COSTS.image;
}

export function getPlan(planId?: string | null): PlanDefinition {
  if (planId && planId in PLANS) return PLANS[planId as PlanId];
  return PLANS.free;
}

export function planList(): PlanDefinition[] {
  return [PLANS.free, PLANS.creator, PLANS.pro, PLANS.studio];
}

export function resolveStripePriceId(envKey: string | null | undefined): string | null {
  if (!envKey) return null;
  const val = process.env[envKey];
  return val && val.length > 0 ? val : null;
}

export function planVolumeCopy(planId: PlanId): string {
  const p = getPlan(planId);
  if (p.monthlyCredits <= 0) return 'Plan free forever · First Cut sponsored';
  const finalMin = Math.round((p.monthlyCredits / CREDIT_COSTS.videoPerSecond / 60) * 10) / 10;
  return p.episodePromise || `≈ ${finalMin} min pure final video / mo if spent only on clips`;
}
