import mongoose from 'mongoose';
import User, { type IUser, type PlanId } from '@/models/User';
import Project from '@/models/Project';
import UsageEvent, { type UsageEventType } from '@/models/UsageEvent';
import { getPlan, type PlanId as CatalogPlanId } from '@/lib/plans';
import {
  FIRST_CUT_FREE_IMAGES,
  FIRST_CUT_FREE_VIDEOS,
  TRIAL_DAYS,
  TRIAL_PLAN,
  TRIAL_CREDITS,
} from '@/lib/first-cut';
import {
  imageCreditsFor,
  videoCreditsFor,
  effectiveVideoDuration,
  type GenQuality,
} from '@/lib/gen-economy';
import { RETURN_AFTER } from '@/lib/mongo-options';

export type { GenQuality };

export class InsufficientCreditsError extends Error {
  code = 'INSUFFICIENT_CREDITS' as const;
  required: number;
  balance: number;
  /** Suggested next step for the UI funnel */
  nextStep?: 'first_cut' | 'start_trial' | 'upgrade' | 'buy_credits';

  constructor(
    required: number,
    balance: number,
    nextStep?: 'first_cut' | 'start_trial' | 'upgrade' | 'buy_credits',
    message?: string
  ) {
    super(message || `Not enough credits. Need ${required}, have ${balance}.`);
    this.required = required;
    this.balance = balance;
    this.nextStep = nextStep;
  }
}

export class ProjectLimitError extends Error {
  code = 'PROJECT_LIMIT' as const;
  max: number;

  constructor(max: number) {
    super(`Project limit reached for your plan (${max}). Upgrade to create more.`);
    this.max = max;
  }
}

export class FreeSampleExhaustedError extends Error {
  code = 'FREE_SAMPLE_EXHAUSTED' as const;
  nextStep: 'start_trial' | 'upgrade' | 'buy_credits' = 'start_trial';

  constructor(kind: 'image' | 'video') {
    super(
      kind === 'image'
        ? 'Your free First Cut frames are used up. Start a 7-day free trial to keep generating.'
        : 'Your free First Cut video clips are used up. Start a 7-day free trial to keep generating.'
    );
  }
}

type ChargeMeta = {
  description?: string;
  projectId?: string;
  jobId?: string;
  shotId?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Atomically debit credits if balance is sufficient.
 * Returns the updated user document.
 */
export async function chargeCredits(
  userId: string,
  amount: number,
  type: UsageEventType,
  meta: ChargeMeta = {}
): Promise<IUser> {
  if (amount <= 0) {
    const user = await User.findById(userId);
    if (!user) throw new Error('User not found');
    return user;
  }

  // $expr + $ifNull so legacy users without creditBalance still work
  const user = await User.findOneAndUpdate(
    {
      _id: userId,
      $expr: { $gte: [{ $ifNull: ['$creditBalance', 0] }, amount] },
    },
    {
      $inc: {
        creditBalance: -amount,
        lifetimeCreditsUsed: amount,
      },
    },
    RETURN_AFTER
  );

  if (!user) {
    const current = await User.findById(userId).select('creditBalance');
    throw new InsufficientCreditsError(amount, current?.creditBalance ?? 0);
  }

  // Normalize if field was missing before $inc
  if (user.creditBalance == null) {
    user.creditBalance = 0;
    await user.save();
  }

  await UsageEvent.create({
    userId: user._id,
    type,
    credits: -amount,
    balanceAfter: user.creditBalance,
    description: meta.description,
    projectId: meta.projectId ? new mongoose.Types.ObjectId(meta.projectId) : undefined,
    jobId: meta.jobId ? new mongoose.Types.ObjectId(meta.jobId) : undefined,
    shotId: meta.shotId,
    metadata: meta.metadata,
  });

  return user;
}

/** Credit refund (failed generation, etc.). */
export async function refundCredits(
  userId: string,
  amount: number,
  meta: ChargeMeta = {}
): Promise<IUser | null> {
  if (amount <= 0) return User.findById(userId);

  const user = await User.findByIdAndUpdate(
    userId,
    {
      $inc: {
        creditBalance: amount,
        lifetimeCreditsUsed: -amount,
      },
    },
    RETURN_AFTER
  );

  if (!user) return null;

  // Keep lifetime used non-negative
  if (user.lifetimeCreditsUsed < 0) {
    user.lifetimeCreditsUsed = 0;
    await user.save();
  }

  await UsageEvent.create({
    userId: user._id,
    type: 'refund',
    credits: amount,
    balanceAfter: user.creditBalance,
    description: meta.description || 'Refund for failed generation',
    projectId: meta.projectId ? new mongoose.Types.ObjectId(meta.projectId) : undefined,
    jobId: meta.jobId ? new mongoose.Types.ObjectId(meta.jobId) : undefined,
    shotId: meta.shotId,
    metadata: meta.metadata,
  });

  return user;
}

/**
 * Grant credits.
 * - plan_grant / signup: SET monthly allotment (no rollover) — Claude/Grok style.
 * - pack_purchase / admin: ADD to balance (paid top-ups).
 *
 * Membership fee buys access + a fresh monthly allotment. Unused included
 * credits expire at period boundary so the app stays a habit, not a bank.
 */
export async function grantCredits(
  userId: string,
  amount: number,
  type: UsageEventType,
  meta: ChargeMeta & { stripeEventId?: string } = {}
): Promise<IUser | null> {
  if (amount <= 0) return User.findById(userId);

  // Idempotency for Stripe events
  if (meta.stripeEventId) {
    const existing = await UsageEvent.findOne({ stripeEventId: meta.stripeEventId });
    if (existing) return User.findById(userId);
  }

  const noRollover = type === 'plan_grant' || type === 'signup_grant';

  let user: IUser | null;
  if (noRollover) {
    // Use-it-or-lose-it: replace period balance with this month's allotment
    user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          creditBalance: amount,
          creditsResetAt: new Date(),
        },
        $inc: {
          // lifetime "purchased" only for real money packs — still track allotment grants as 0 inc
          lifetimeCreditsPurchased: type === 'signup_grant' ? amount : 0,
        },
      },
      RETURN_AFTER
    );
    // Track allotment grants without inflating "purchased"
    if (user && type === 'plan_grant') {
      // no-op on lifetime purchased
    }
  } else {
    user = await User.findByIdAndUpdate(
      userId,
      {
        $inc: {
          creditBalance: amount,
          lifetimeCreditsPurchased: amount,
        },
      },
      RETURN_AFTER
    );
  }

  if (!user) return null;

  await UsageEvent.create({
    userId: user._id,
    type,
    credits: amount,
    balanceAfter: user.creditBalance,
    description:
      meta.description ||
      (noRollover
        ? `Monthly allotment set to ${amount} (unused prior credits do not roll over)`
        : undefined),
    stripeEventId: meta.stripeEventId,
    metadata: { ...meta.metadata, noRollover },
  });

  return user;
}

/** Explicit period reset (membership renew) — same as plan_grant SET. */
export async function resetMonthlyAllotment(
  userId: string,
  monthlyCredits: number,
  meta: ChargeMeta & { stripeEventId?: string } = {}
): Promise<IUser | null> {
  return grantCredits(userId, monthlyCredits, 'plan_grant', {
    ...meta,
    description:
      meta.description ||
      `Period reset: ${monthlyCredits} credits (membership allotment — does not roll over)`,
  });
}

export function estimateImageCharge(
  quality: GenQuality = 'final',
  isRetake = false
): number {
  return imageCreditsFor(quality, isRetake);
}

export function estimateVideoCharge(
  durationSec: number,
  quality: GenQuality = 'final',
  isRetake = false
): number {
  return videoCreditsFor(durationSec, quality, isRetake);
}

export function estimateBatchVideoCharge(
  shots: { duration?: number; videoUrl?: string }[],
  quality: GenQuality = 'final'
): number {
  return shots
    .filter((s) => !s.videoUrl)
    .reduce((sum, s) => sum + videoCreditsFor(s.duration || 8, quality, false), 0);
}

export { effectiveVideoDuration };

/** Detect retake from stored project shot assets (server-side, not client trust). */
export function isShotRetake(
  project: { shots?: Array<{ id?: string; imageUrl?: string; videoUrl?: string }> } | null | undefined,
  shotId: string | undefined,
  kind: 'image' | 'video'
): boolean {
  if (!shotId || !project?.shots?.length) return false;
  const shot = project.shots.find((s) => s.id === shotId);
  if (!shot) return false;
  return kind === 'image' ? !!shot.imageUrl : !!shot.videoUrl;
}

export async function assertCanCreateProject(userId: string, currentCount: number): Promise<void> {
  await expireTrialIfNeeded(userId);
  const user = await User.findById(userId).select('plan');
  const plan = getPlan(user?.plan as CatalogPlanId);
  if (currentCount >= plan.maxProjects) {
    throw new ProjectLimitError(plan.maxProjects);
  }
}

/** If platform trial expired, drop user back to free. */
export async function expireTrialIfNeeded(userId: string): Promise<IUser | null> {
  const user = await User.findById(userId);
  if (!user) return null;
  if (
    user.planStatus === 'trialing' &&
    user.trialEndsAt &&
    user.trialEndsAt.getTime() < Date.now() &&
    !user.stripeSubscriptionId
  ) {
    user.plan = 'free';
    user.planStatus = 'active';
    user.trialEndsAt = undefined;
    await user.save();
  }
  return user;
}

/**
 * Charge for generation: First Cut free allowance first, then wallet credits.
 * Returns { free: true } when sponsored by First Cut sample budget.
 */
export async function chargeGeneration(
  userId: string,
  kind: 'image' | 'video',
  creditsNeeded: number,
  meta: ChargeMeta & { projectId: string }
): Promise<{ user: IUser; free: boolean; creditsCharged: number }> {
  await expireTrialIfNeeded(userId);

  const project = await Project.findById(meta.projectId);
  if (!project) throw new Error('Project not found');

  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');

  const isFirstCut =
    !!project.isFirstCut &&
    project.userId.toString() === userId &&
    (user.firstCutStatus === 'in_progress' || user.firstCutStatus === 'completed');

  if (isFirstCut) {
    const field =
      kind === 'image' ? 'firstCutFreeImagesRemaining' : 'firstCutFreeVideosRemaining';
    const remaining = (user as unknown as Record<string, number>)[field] ?? 0;

    if (remaining > 0) {
      const updated = await User.findOneAndUpdate(
        { _id: userId, [field]: { $gt: 0 } },
        { $inc: { [field]: -1 } },
        RETURN_AFTER
      );
      if (updated) {
        await UsageEvent.create({
          userId: updated._id,
          type: kind === 'image' ? 'image_charge' : 'video_charge',
          credits: 0,
          balanceAfter: updated.creditBalance ?? 0,
          description: `First Cut free ${kind} (sample allowance)`,
          projectId: new mongoose.Types.ObjectId(meta.projectId),
          shotId: meta.shotId,
          metadata: { freeSample: true, kind, ...meta.metadata },
        });
        return { user: updated, free: true, creditsCharged: 0 };
      }
    }

    // First Cut free gens exhausted — try wallet, else funnel to trial
    if ((user.creditBalance ?? 0) < creditsNeeded) {
      throw new FreeSampleExhaustedError(kind);
    }
  }

  try {
    const charged = await chargeCredits(
      userId,
      creditsNeeded,
      kind === 'image' ? 'image_charge' : 'video_charge',
      {
        ...meta,
        description:
          meta.description ||
          `${kind === 'image' ? 'Image' : 'Video'} generation (${creditsNeeded} credits)`,
      }
    );
    return { user: charged, free: false, creditsCharged: creditsNeeded };
  } catch (err) {
    if (err instanceof InsufficientCreditsError) {
      const next =
        user.firstCutStatus === 'not_started'
          ? 'first_cut'
          : user.hasUsedTrial
            ? 'upgrade'
            : 'start_trial';
      throw new InsufficientCreditsError(
        err.required,
        err.balance,
        next,
        next === 'first_cut'
          ? 'Start your free First Cut walkthrough to generate a sample — no card needed.'
          : next === 'start_trial'
            ? 'Out of credits. Start your 7-day free Creator trial to keep generating.'
            : err.message
      );
    }
    throw err;
  }
}

/** Start platform 7-day Creator trial (used when Stripe trial checkout is not chosen / unavailable). */
export async function startPlatformTrial(userId: string): Promise<IUser> {
  await expireTrialIfNeeded(userId);
  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');

  if (user.planStatus === 'trialing' && user.trialEndsAt && user.trialEndsAt > new Date()) {
    return user; // already on trial
  }
  if (user.plan !== 'free' && user.planStatus === 'active' && user.plan !== 'creator') {
    // already on paid higher plan
    return user;
  }

  const ends = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  const claimed = await User.findOneAndUpdate(
    {
      _id: userId,
      hasUsedTrial: { $ne: true },
      planStatus: { $ne: 'trialing' },
    },
    {
      $set: {
        plan: TRIAL_PLAN,
        planStatus: 'trialing',
        trialEndsAt: ends,
        hasUsedTrial: true,
      },
    },
    RETURN_AFTER
  );

  if (!claimed) {
    const current = await User.findById(userId);
    if (current?.planStatus === 'trialing' && current.trialEndsAt && current.trialEndsAt > new Date()) {
      return current;
    }
    throw new Error('Free trial already used. Choose a paid plan or buy credits.');
  }

  await grantCredits(userId, TRIAL_CREDITS, 'plan_grant', {
    description: `${TRIAL_DAYS}-day Creator free trial — ${TRIAL_CREDITS} credits`,
    metadata: { trial: true, days: TRIAL_DAYS },
  });

  return (await User.findById(userId))!;
}

export async function getBillingSnapshot(userId: string) {
  await expireTrialIfNeeded(userId);
  const user = await User.findById(userId).select(
    'plan planStatus creditBalance lifetimeCreditsUsed lifetimeCreditsPurchased creditsResetAt stripeCustomerId stripeSubscriptionId currentPeriodEnd username email firstCutStatus firstCutProjectId firstCutPath firstCutFreeImagesRemaining firstCutFreeVideosRemaining firstCutCompletedAt trialEndsAt hasUsedTrial trialTokensRemaining trialTokensGranted trialTokensUsed trialStillsRemaining trialStillsGranted trialStillsUsed'
  );
  if (!user) return null;

  const plan = getPlan(user.plan as CatalogPlanId);
  const recent = await UsageEvent.find({ userId })
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();

  const trialActive =
    user.planStatus === 'trialing' &&
    !!user.trialEndsAt &&
    user.trialEndsAt.getTime() > Date.now();

  return {
    plan: plan.id,
    planName: plan.name,
    planStatus: user.planStatus || 'active',
    priceMonthlyUsd: plan.priceMonthlyUsd,
    monthlyCredits: plan.monthlyCredits,
    creditBalance: user.creditBalance ?? 0,
    lifetimeCreditsUsed: user.lifetimeCreditsUsed ?? 0,
    lifetimeCreditsPurchased: user.lifetimeCreditsPurchased ?? 0,
    currentPeriodEnd: user.currentPeriodEnd || null,
    hasStripeCustomer: !!user.stripeCustomerId,
    hasSubscription: !!user.stripeSubscriptionId,
    firstCut: {
      status: user.firstCutStatus || 'not_started',
      projectId: user.firstCutProjectId?.toString() || null,
      path: user.firstCutPath || null,
      freeImagesRemaining: user.firstCutFreeImagesRemaining ?? FIRST_CUT_FREE_IMAGES,
      freeVideosRemaining: user.firstCutFreeVideosRemaining ?? FIRST_CUT_FREE_VIDEOS,
      completedAt: user.firstCutCompletedAt || null,
    },
    trial: {
      active: trialActive,
      endsAt: user.trialEndsAt || null,
      hasUsedTrial: !!user.hasUsedTrial,
      days: TRIAL_DAYS,
      credits: TRIAL_CREDITS,
      plan: TRIAL_PLAN,
    },
    trialTokens: {
      remaining: user.trialTokensRemaining ?? 0,
      granted: user.trialTokensGranted ?? 0,
      used: user.trialTokensUsed ?? 0,
    },
    trialStills: {
      remaining: user.trialStillsRemaining ?? 0,
      granted: user.trialStillsGranted ?? 0,
      used: user.trialStillsUsed ?? 0,
    },
    funnel: {
      recommend:
        user.firstCutStatus === 'not_started' || user.firstCutStatus === 'skipped'
          ? 'first_cut'
          : trialActive
            ? 'create'
            : user.hasUsedTrial
              ? 'upgrade'
              : 'start_trial',
    },
    costs: {
      imageCredits: imageCreditsFor('final', false),
      imageDraft: imageCreditsFor('draft', false),
      imageRetake: imageCreditsFor('final', true),
      videoCreditsPerSecond: videoCreditsFor(1, 'final', false),
      videoDraftPerSecond: videoCreditsFor(1, 'draft', false),
      video8s: videoCreditsFor(8, 'final', false),
      video8sRetake: videoCreditsFor(8, 'final', true),
      video5sDraft: videoCreditsFor(5, 'draft', false),
      video5sDraftRetake: videoCreditsFor(5, 'draft', true),
      retakeNote: 'Regenerating a shot that already has a frame/clip costs 50%.',
      freePlanning: true,
      creditsRollOver: false,
      allotmentPolicy:
        'Membership fee = access to the studio. Credits = monthly allotment (use it or lose it — same idea as Claude/Grok). Unused included credits do not roll over so MD stays part of your week, not a vault.',
      newcomerHint:
        'Stay on DRAFT while exploring. Final is for hero shots. External Grok Imagine gens can attach free; MD credits power in-app Grok, TTS, and platform features.',
      episodeNote:
        'xAI video ≈ $0.05/s. Pure 15 min ≈ $45 API; pure 25 min ≈ $75. Creator $39 targets ~8–12 min finished (+ hybrid cut). Pro $99 ≈ one 15-min episode class. Studio ≈ 2–3.',
      final8s: videoCreditsFor(8, 'final', false),
      draft5s: videoCreditsFor(5, 'draft', false),
      pureFinalMinutesCreator: Math.round((getPlan('creator').monthlyCredits / 2 / 60) * 10) / 10,
      mdCreditsBuy: [
        'In-app Grok frames & video (platform key)',
        'Studio TTS voice lines',
        'Future: assemble worker, consistency tools',
      ],
      freeWithoutMdCredits: [
        'Full Lab / script / cast / continuity planning',
        'External Grok Imagine: copy prompt → paste URL into shot',
        'Shot list, bridges, marketing beats, assemble EDL planning',
      ],
    },
    creditsResetAt: user.creditsResetAt || null,
    recentUsage: recent.map((e) => ({
      id: e._id.toString(),
      type: e.type,
      credits: e.credits,
      balanceAfter: e.balanceAfter,
      description: e.description,
      createdAt: e.createdAt,
    })),
  };
}

export async function setUserPlan(
  userId: string,
  planId: PlanId,
  opts: {
    stripeSubscriptionId?: string | null;
    stripeCustomerId?: string | null;
    planStatus?: string;
    currentPeriodEnd?: Date | null;
    grantMonthlyCredits?: boolean;
    stripeEventId?: string;
  } = {}
) {
  const plan = getPlan(planId);
  const updates: Record<string, unknown> = {
    plan: plan.id,
    planStatus: opts.planStatus || 'active',
  };
  if (opts.stripeSubscriptionId !== undefined) updates.stripeSubscriptionId = opts.stripeSubscriptionId;
  if (opts.stripeCustomerId !== undefined) updates.stripeCustomerId = opts.stripeCustomerId;
  if (opts.currentPeriodEnd !== undefined) updates.currentPeriodEnd = opts.currentPeriodEnd;

  await User.findByIdAndUpdate(userId, { $set: updates });

  if (opts.grantMonthlyCredits && plan.monthlyCredits > 0) {
    // SET allotment — unused credits do not roll over (same pattern as Claude / Grok)
    await resetMonthlyAllotment(userId, plan.monthlyCredits, {
      description: `${plan.name} monthly allotment (${plan.monthlyCredits} cr) — fee is membership; credits reset each period`,
      stripeEventId: opts.stripeEventId,
      metadata: { planId: plan.id, noRollover: true },
    });
  }
}
