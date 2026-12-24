import mongoose from 'mongoose';
import User from '@/models/User';
import UsageEvent from '@/models/UsageEvent';
import TrialSpend from '@/models/TrialSpend';
import {
  dailyTrialBudgetUsd,
  estimateTrialLiteUsd,
  trialStillUsd,
  trialStillsGrant,
  trialTokenGrant,
  utcDayKey,
} from '@/lib/trial-tokens';
import { RETURN_AFTER } from '@/lib/mongo-options';
import {
  VENDOR_FUNDED_TRIAL_STILLS_GRANT,
  VENDOR_FUNDED_TRIAL_TOKEN_GRANT,
  isLiveFreeSampleEnabled,
} from '@/lib/vendor-credit-gate';

export class TrialCapError extends Error {
  code = 'TRIAL_CAP' as const;
  remaining: number;
  constructor(remaining: number, message?: string) {
    super(message || `Trial tokens exhausted. ${remaining} seconds remaining.`);
    this.remaining = remaining;
  }
}

export class TrialStillsCapError extends Error {
  code = 'TRIAL_STILLS_CAP' as const;
  remaining: number;
  constructor(remaining: number, message?: string) {
    super(message || `Trial stills exhausted. ${remaining} frames remaining.`);
    this.remaining = remaining;
  }
}

export class TrialBudgetError extends Error {
  code = 'TRIAL_BUDGET' as const;
  constructor() {
    super('Daily trial generation budget is reached. Try again tomorrow or upgrade for paid engines.');
  }
}

/**
 * Signup trial grants are live free samples. They stay 0 unless vendor/partner
 * credits remain in the gate. When funded, an explicit TRIAL_TOKEN_GRANT /
 * TRIAL_STILLS_GRANT env wins; otherwise the sponsored defaults apply.
 */
export async function vendorFundedTrialGrants(): Promise<{ tokens: number; stills: number }> {
  if (!(await isLiveFreeSampleEnabled())) return { tokens: 0, stills: 0 };
  const tokens = process.env.TRIAL_TOKEN_GRANT ? trialTokenGrant() : VENDOR_FUNDED_TRIAL_TOKEN_GRANT;
  const stills = process.env.TRIAL_STILLS_GRANT ? trialStillsGrant() : VENDOR_FUNDED_TRIAL_STILLS_GRANT;
  return { tokens, stills };
}

export async function grantSignupTrialTokens(userId: string): Promise<number> {
  const { tokens: grant, stills } = await vendorFundedTrialGrants();
  if (grant <= 0 && stills <= 0) return 0;
  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        trialTokensRemaining: grant,
        trialTokensGranted: grant,
        trialTokensUsed: 0,
        trialStillsRemaining: stills,
        trialStillsGranted: stills,
        trialStillsUsed: 0,
      },
    },
    RETURN_AFTER
  );
  if (!user) return 0;
  await UsageEvent.create({
    userId: user._id,
    type: 'signup_grant',
    credits: 0,
    balanceAfter: user.creditBalance ?? 0,
    description: `Starter trial grant — ${stills} stills + ${grant} lite video seconds`,
    metadata: { trialTokens: grant, trialStills: stills, kind: 'trial_tokens' },
  });
  return grant;
}

export async function ensureTrialStillsGrant(userId: string): Promise<number> {
  const { stills: grant } = await vendorFundedTrialGrants();
  if (grant <= 0) return 0;
  const user = await User.findOneAndUpdate(
    { _id: userId, $or: [{ trialStillsGranted: { $exists: false } }, { trialStillsGranted: 0 }] },
    {
      $set: {
        trialStillsRemaining: grant,
        trialStillsGranted: grant,
        trialStillsUsed: 0,
      },
    },
    RETURN_AFTER
  );
  return user?.trialStillsRemaining ?? 0;
}

export async function reserveDailyTrialBudget(usd: number): Promise<void> {
  const day = utcDayKey();
  const budget = dailyTrialBudgetUsd();
  if (usd > budget) throw new TrialBudgetError();

  const updated = await TrialSpend.findOneAndUpdate(
    { day, spentUsd: { $lte: Math.max(0, budget - usd) } },
    { $inc: { spentUsd: usd, generationCount: 1 } },
    RETURN_AFTER
  );
  if (updated) return;

  try {
    await TrialSpend.create({ day, spentUsd: usd, generationCount: 1 });
  } catch {
    const retry = await TrialSpend.findOneAndUpdate(
      { day, spentUsd: { $lte: Math.max(0, budget - usd) } },
      { $inc: { spentUsd: usd, generationCount: 1 } },
      RETURN_AFTER
    );
    if (!retry) throw new TrialBudgetError();
  }
}

export async function refundDailyTrialBudget(usd: number): Promise<void> {
  if (usd <= 0) return;
  await TrialSpend.findOneAndUpdate(
    { day: utcDayKey() },
    { $inc: { spentUsd: -usd, generationCount: -1 } }
  );
}

export async function chargeTrialTokens(
  userId: string,
  seconds: number,
  meta: { projectId?: string; shotId?: string; model?: string; usd: number }
) {
  const need = Math.max(1, Math.round(seconds));
  const user = await User.findOneAndUpdate(
    { _id: userId, trialTokensRemaining: { $gte: need } },
    { $inc: { trialTokensRemaining: -need, trialTokensUsed: need } },
    RETURN_AFTER
  );
  if (!user) {
    const current = await User.findById(userId).select('trialTokensRemaining');
    throw new TrialCapError(current?.trialTokensRemaining ?? 0);
  }
  await UsageEvent.create({
    userId: user._id,
    type: 'video_charge',
    credits: 0,
    balanceAfter: user.creditBalance ?? 0,
    description: `Trial lite clip ${need}s (${meta.model || 'grok-imagine-video-1.5-lite'} 480p)`,
    projectId: meta.projectId && mongoose.isValidObjectId(meta.projectId)
      ? new mongoose.Types.ObjectId(meta.projectId)
      : undefined,
    shotId: meta.shotId,
    metadata: {
      trial: true,
      trialTokens: need,
      usd: meta.usd,
      model: meta.model,
      resolution: '480p',
    },
  });
  return user;
}

export async function chargeTrialStills(
  userId: string,
  meta: { projectId?: string; shotId?: string; usd: number }
) {
  const user = await User.findOneAndUpdate(
    { _id: userId, trialStillsRemaining: { $gte: 1 } },
    { $inc: { trialStillsRemaining: -1, trialStillsUsed: 1 } },
    RETURN_AFTER
  );
  if (!user) {
    const current = await User.findById(userId).select('trialStillsRemaining');
    throw new TrialStillsCapError(current?.trialStillsRemaining ?? 0);
  }
  await UsageEvent.create({
    userId: user._id,
    type: 'image_charge',
    credits: 0,
    balanceAfter: user.creditBalance ?? 0,
    description: 'Trial still frame',
    projectId: meta.projectId && mongoose.isValidObjectId(meta.projectId)
      ? new mongoose.Types.ObjectId(meta.projectId)
      : undefined,
    shotId: meta.shotId,
    metadata: {
      trial: true,
      trialStills: 1,
      usd: meta.usd,
    },
  });
  return user;
}

export async function refundTrialStills(userId: string, count = 1) {
  const give = Math.max(0, Math.round(count));
  if (!give) return;
  const user = await User.findByIdAndUpdate(
    userId,
    { $inc: { trialStillsRemaining: give, trialStillsUsed: -give } },
    RETURN_AFTER
  );
  if (!user) return;
  const granted = user.trialStillsGranted ?? 0;
  const remaining = user.trialStillsRemaining ?? 0;
  const used = user.trialStillsUsed ?? 0;
  if ((granted > 0 && remaining > granted) || used < 0) {
    if (granted > 0) user.trialStillsRemaining = Math.min(remaining, granted);
    user.trialStillsUsed = Math.max(0, used);
    await user.save();
  }
}

export async function refundTrialTokens(userId: string, seconds: number) {
  const give = Math.max(0, Math.round(seconds));
  if (!give) return;
  const user = await User.findByIdAndUpdate(
    userId,
    { $inc: { trialTokensRemaining: give, trialTokensUsed: -give } },
    RETURN_AFTER
  );
  if (!user) return;
  const granted = user.trialTokensGranted ?? 0;
  const remaining = user.trialTokensRemaining ?? 0;
  const used = user.trialTokensUsed ?? 0;
  if ((granted > 0 && remaining > granted) || used < 0) {
    if (granted > 0) user.trialTokensRemaining = Math.min(remaining, granted);
    user.trialTokensUsed = Math.max(0, used);
    await user.save();
  }
}

export { estimateTrialLiteUsd, trialStillUsd };
