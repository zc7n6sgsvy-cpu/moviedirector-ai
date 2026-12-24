import mongoose from 'mongoose';
import User, { type IUser, type IPaidTrial } from '@/models/User';
import UsageEvent from '@/models/UsageEvent';
import {
  PAID_TRIAL_DAYS,
  PAID_TRIAL_FEE_CENTS,
  PAID_TRIAL_MAX_STILLS,
  PAID_TRIAL_MAX_TTS_CHARS,
  PAID_TRIAL_MAX_VIDEO_SECONDS,
  type PaidPlanId,
} from '@/lib/plans';
import { RETURN_AFTER } from '@/lib/mongo-options';

/**
 * $9 / 10-day paid mini-trial: grant (webhook, only after payment) and strict
 * per-unit caps — 90 video seconds, 15 stills, 3,000 TTS characters.
 *
 * While the paid mini-trial is active, generation draws from these caps first.
 * Once a cap is used up (or the 10 days end), generation falls back to the
 * normal credit wallet, so paid subscribers and credit-pack buyers are never
 * blocked by trial caps.
 */

export type PaidTrialCapKind = 'video' | 'still' | 'tts';

export class PaidTrialCapError extends Error {
  code = 'PAID_TRIAL_CAP' as const;
  kind: PaidTrialCapKind;
  remaining: number;
  nextStep: 'buy_credits' | 'upgrade' = 'buy_credits';
  constructor(kind: PaidTrialCapKind, remaining: number, message: string) {
    super(message);
    this.kind = kind;
    this.remaining = remaining;
  }
}

type TrialUserLike = {
  paidTrial?: Partial<IPaidTrial> | null;
  planStatus?: string | null;
} | null | undefined;

const DAY_MS = 24 * 60 * 60 * 1000;

export function paidTrialExpiresAt(start = new Date()): Date {
  return new Date(start.getTime() + PAID_TRIAL_DAYS * DAY_MS);
}

/** Active = granted, not converted/canceled, and inside the 10-day window. */
export function isPaidTrialActive(user: TrialUserLike, now = Date.now()): boolean {
  const t = user?.paidTrial;
  if (!t || t.status !== 'active' || !t.expiresAt) return false;
  if (user?.planStatus === 'canceled') return false;
  return new Date(t.expiresAt).getTime() > now;
}

export interface GrantPaidTrialInput {
  userId: string;
  plan: PaidPlanId;
  checkoutSessionId: string;
  subscriptionId?: string | null;
  customerId?: string | null;
  startedAt?: Date;
  /** Stripe subscription trial_end, when known. */
  trialEnd?: Date | null;
}

export interface GrantPaidTrialResult {
  granted: boolean;
  reason?: 'already_granted' | 'user_not_found';
  expiresAt?: Date;
}

/**
 * Idempotent grant keyed on the Checkout session id. A webhook retry, or a
 * second event for the same session, never grants twice.
 */
export async function grantPaidTrial(input: GrantPaidTrialInput): Promise<GrantPaidTrialResult> {
  const startedAt = input.startedAt ?? new Date();
  const expiresAt =
    input.trialEnd && input.trialEnd.getTime() > startedAt.getTime()
      ? input.trialEnd
      : paidTrialExpiresAt(startedAt);

  const set: Record<string, unknown> = {
    plan: input.plan,
    planStatus: 'trialing',
    trialEndsAt: expiresAt,
    hasUsedTrial: true,
    paidTrial: {
      status: 'active',
      plan: input.plan,
      feeCents: PAID_TRIAL_FEE_CENTS,
      checkoutSessionId: input.checkoutSessionId,
      subscriptionId: input.subscriptionId || undefined,
      startedAt,
      expiresAt,
      videoSecondsGranted: PAID_TRIAL_MAX_VIDEO_SECONDS,
      videoSecondsRemaining: PAID_TRIAL_MAX_VIDEO_SECONDS,
      stillsGranted: PAID_TRIAL_MAX_STILLS,
      stillsRemaining: PAID_TRIAL_MAX_STILLS,
      ttsCharsGranted: PAID_TRIAL_MAX_TTS_CHARS,
      ttsCharsRemaining: PAID_TRIAL_MAX_TTS_CHARS,
    },
  };
  if (input.subscriptionId) set.stripeSubscriptionId = input.subscriptionId;
  if (input.customerId) set.stripeCustomerId = input.customerId;

  const updated = await User.findOneAndUpdate(
    {
      _id: input.userId,
      'paidTrial.checkoutSessionId': { $ne: input.checkoutSessionId },
    },
    { $set: set },
    RETURN_AFTER
  );

  if (!updated) {
    const exists = await User.exists({ _id: input.userId });
    return { granted: false, reason: exists ? 'already_granted' : 'user_not_found' };
  }

  await UsageEvent.create({
    userId: updated._id,
    type: 'plan_grant',
    credits: 0,
    balanceAfter: updated.creditBalance ?? 0,
    description: '$9 / 10-day paid mini-trial — up to ' + PAID_TRIAL_MAX_VIDEO_SECONDS + 's video, ' + PAID_TRIAL_MAX_STILLS + ' stills, ' + PAID_TRIAL_MAX_TTS_CHARS + ' voice characters',
    metadata: {
      paidTrial: true,
      checkoutSessionId: input.checkoutSessionId,
      plan: input.plan,
      feeCents: PAID_TRIAL_FEE_CENTS,
      expiresAt,
      videoSeconds: PAID_TRIAL_MAX_VIDEO_SECONDS,
      stills: PAID_TRIAL_MAX_STILLS,
      ttsChars: PAID_TRIAL_MAX_TTS_CHARS,
    },
  });

  return { granted: true, expiresAt };
}

/** Mark the paid mini-trial finished (converted on day 10, or canceled). */
export async function closePaidTrial(
  filter: Record<string, unknown>,
  status: 'converted' | 'canceled'
): Promise<void> {
  await User.updateOne(
    { ...filter, 'paidTrial.status': 'active' },
    { $set: { 'paidTrial.status': status } }
  );
}

const FIELD: Record<PaidTrialCapKind, string> = {
  video: 'paidTrial.videoSecondsRemaining',
  still: 'paidTrial.stillsRemaining',
  tts: 'paidTrial.ttsCharsRemaining',
};

function activeFilter(userId: string) {
  return {
    _id: userId,
    'paidTrial.status': 'active' as const,
    'paidTrial.expiresAt': { $gt: new Date() },
    planStatus: { $ne: 'canceled' as const },
  };
}

export async function getPaidTrialRemaining(
  userId: string,
  kind: PaidTrialCapKind
): Promise<number> {
  const user = await User.findOne(activeFilter(userId)).select('paidTrial').lean();
  const t = (user as { paidTrial?: IPaidTrial } | null)?.paidTrial;
  if (!t) return 0;
  if (kind === 'video') return t.videoSecondsRemaining ?? 0;
  if (kind === 'still') return t.stillsRemaining ?? 0;
  return t.ttsCharsRemaining ?? 0;
}

/** True when the user is on an active paid mini-trial (regardless of remaining caps). */
export async function userOnActivePaidTrial(userId: string): Promise<boolean> {
  return Boolean(await User.exists(activeFilter(userId)));
}

async function recordCapUsage(
  user: IUser,
  kind: PaidTrialCapKind,
  amount: number,
  meta: { projectId?: string; shotId?: string; description?: string }
) {
  await UsageEvent.create({
    userId: user._id,
    type: kind === 'video' ? 'video_charge' : 'image_charge',
    credits: 0,
    balanceAfter: user.creditBalance ?? 0,
    description: meta.description || 'Paid mini-trial ' + kind + ' usage',
    projectId:
      meta.projectId && mongoose.isValidObjectId(meta.projectId)
        ? new mongoose.Types.ObjectId(meta.projectId)
        : undefined,
    shotId: meta.shotId,
    metadata: { paidTrial: true, kind, amount },
  });
}

/**
 * Atomically consume paid mini-trial units.
 * Returns true when consumed from the trial caps, false when the user is not on
 * an active paid mini-trial or does not have enough remaining (caller then uses
 * the normal wallet / free-sample path).
 */
export async function consumePaidTrialUnits(
  userId: string,
  kind: PaidTrialCapKind,
  amount: number,
  meta: { projectId?: string; shotId?: string; description?: string } = {}
): Promise<boolean> {
  const need = Math.max(1, Math.ceil(amount));
  const field = FIELD[kind];
  const user = await User.findOneAndUpdate(
    { ...activeFilter(userId), [field]: { $gte: need } },
    { $inc: { [field]: -need } },
    RETURN_AFTER
  );
  if (!user) return false;
  await recordCapUsage(user as unknown as IUser, kind, need, meta);
  return true;
}

/** Refund trial units after a failed generation (never above the granted cap). */
export async function refundPaidTrialUnits(
  userId: string,
  kind: PaidTrialCapKind,
  amount: number
): Promise<void> {
  const give = Math.max(0, Math.ceil(amount));
  if (!give) return;
  const field = FIELD[kind];
  const grantedField = field.replace('Remaining', 'Granted');
  await User.updateOne({ _id: userId, 'paidTrial.status': 'active' }, { $inc: { [field]: give } });
  const user = await User.findById(userId).select('paidTrial').lean();
  const t = (user as { paidTrial?: Record<string, number> } | null)?.paidTrial;
  if (!t) return;
  const remaining = t[field.split('.')[1]] ?? 0;
  const granted = t[grantedField.split('.')[1]] ?? 0;
  if (granted > 0 && remaining > granted) {
    await User.updateOne({ _id: userId }, { $set: { [field]: granted } });
  }
}

export interface PaidTrialVideoPlan {
  /** User is on an active paid mini-trial. */
  onTrial: boolean;
  /** Seconds still available on the trial cap. */
  remaining: number;
  /** Duration to generate (clamped to remaining when the trial cap pays). */
  duration: number;
  /** True when this request should be paid from the trial video cap. */
  useTrialCap: boolean;
  clamped: boolean;
}

/**
 * Decide how a video request is billed for paid mini-trial users and clamp the
 * requested duration to the remaining trial seconds, so one call can never
 * burn past the 90s cap.
 */
export async function planPaidTrialVideo(
  userId: string,
  requestedSeconds: number
): Promise<PaidTrialVideoPlan> {
  const seconds = Math.max(1, Math.round(requestedSeconds || 1));
  const onTrial = await userOnActivePaidTrial(userId);
  if (!onTrial) {
    return { onTrial: false, remaining: 0, duration: seconds, useTrialCap: false, clamped: false };
  }
  const remaining = await getPaidTrialRemaining(userId, 'video');
  if (remaining <= 0) {
    return { onTrial: true, remaining: 0, duration: seconds, useTrialCap: false, clamped: false };
  }
  const duration = Math.min(seconds, remaining);
  return { onTrial: true, remaining, duration, useTrialCap: true, clamped: duration < seconds };
}

export function paidTrialCapMessage(kind: PaidTrialCapKind, remaining: number): string {
  if (kind === 'video') {
    return 'Your $9 mini-trial video allowance is used up (' + remaining + 's left). Buy credits or upgrade to keep generating.';
  }
  if (kind === 'still') {
    return 'Your $9 mini-trial still allowance (' + PAID_TRIAL_MAX_STILLS + ' stills) is used up. Buy credits or upgrade to keep generating.';
  }
  return 'Your $9 mini-trial voice allowance (' + PAID_TRIAL_MAX_TTS_CHARS.toLocaleString('en-US') + ' characters) has ' + remaining + ' characters left, which is not enough for this line. Buy credits or upgrade to keep generating.';
}
