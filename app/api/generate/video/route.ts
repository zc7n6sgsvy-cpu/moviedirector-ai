import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { generateVideo } from '@/lib/xai';
import { resolveVideoModel, isSeedanceModel, replicateConfigured } from '@/lib/video';
import { persistRemoteAsset } from '@/lib/storage';
import {
  chargeGeneration,
  refundCredits,
  estimateVideoCharge,
  effectiveVideoDuration,
  isShotRetake,
  type GenQuality,
  InsufficientCreditsError,
  FreeSampleExhaustedError,
} from '@/lib/billing';
import { getPlan } from '@/lib/plans';
import Project from '@/models/Project';
import { hasPaidGenerationAccess, isProVideoModel } from '@/lib/trial-tokens';
import {
  TrialBudgetError,
  TrialCapError,
  chargeTrialTokens,
  estimateTrialLiteUsd,
  refundDailyTrialBudget,
  refundTrialTokens,
  reserveDailyTrialBudget,
} from '@/lib/trial-ledger';
import { SeedanceConstraintError, validateSeedanceRequest } from '@/lib/video/seedance-payload';
import { recordAuthorshipEvents } from '@/lib/authorship-record';

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select('plan planStatus creditBalance trialTokensRemaining');
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `gen-video:${auth.userId}:${clientIp(req)}`,
    plan.genVideoPerHour,
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
      { status: 429 }
    );
  }

  const body = await req.json();
  const {
    prompt,
    imageUrl,
    videoUrl,
    referenceImageUrls,
    referenceVoiceIds,
    lastFrameUrl,
    keyframes,
    duration,
    mode,
    projectId,
    shotId,
    resolution,
    aspectRatio,
    model,
  } = body;
  const quality: GenQuality = body.quality === 'draft' ? 'draft' : 'final';
  const paidAccess = hasPaidGenerationAccess(user || {});
  const requestedModel = typeof model === 'string' ? model : undefined;
  let routedModel = resolveVideoModel({
    prompt: prompt || '',
    quality,
    model: requestedModel,
    referenceImageUrls: Array.isArray(referenceImageUrls) ? referenceImageUrls : undefined,
    referenceVoiceIds: Array.isArray(referenceVoiceIds) ? referenceVoiceIds : undefined,
    lastFrameUrl,
    keyframes: Array.isArray(keyframes) ? keyframes : undefined,
  });

  if (!prompt) return NextResponse.json({ error: 'prompt required' }, { status: 400 });
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  if (isSeedanceModel(routedModel)) {
    if (!replicateConfigured()) {
      return NextResponse.json(
        { error: 'Connect REPLICATE_API_TOKEN to enable Seedance.', code: 'SEEDANCE_DISABLED' },
        { status: 503 }
      );
    }
    try {
      validateSeedanceRequest({
        prompt,
        imageUrl,
        lastFrameUrl,
        referenceImageUrls: Array.isArray(referenceImageUrls) ? referenceImageUrls : undefined,
      });
    } catch (err) {
      if (err instanceof SeedanceConstraintError) {
        return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
      }
      throw err;
    }
  } else if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured on server' }, { status: 503 });
  }

  const projectDoc = await Project.findById(projectId).select('shots isFirstCut').lean();
  const isRetake = isShotRetake(projectDoc as { shots?: Array<{ id?: string; videoUrl?: string }> }, shotId, 'video');
  const seedance = isSeedanceModel(routedModel);
  const requestedPro = isProVideoModel(requestedModel) || seedance;
  if (!paidAccess && requestedPro) {
    return NextResponse.json(
      {
        error: 'Grok Imagine Video 1.5 Continuity Lock and Seedance require paid or Pro credits.',
        code: 'PRO_ENGINE_REQUIRED',
        nextStep: 'upgrade',
      },
      { status: 402 }
    );
  }

  const firstCutProject = Boolean((projectDoc as { isFirstCut?: boolean } | null)?.isFirstCut);
  const trialEligible =
    !paidAccess &&
    !firstCutProject &&
    !requestedPro &&
    (user?.trialTokensRemaining ?? 0) > 0;

  if (trialEligible) {
    routedModel = 'grok-imagine-video-1.5-lite';
  } else if (!paidAccess && isProVideoModel(routedModel)) {
    routedModel = 'grok-imagine-video-1.5-lite';
  }

  const effectiveDuration = seedance
    ? Math.min(30, Math.max(4, Math.round(duration || 8)))
    : trialEligible
      ? Math.min(5, Math.max(1, Math.round(duration || 5)))
      : effectiveVideoDuration(duration || 8, quality);
  const credits = estimateVideoCharge(duration || 8, quality, isRetake);
  const trialUsd = estimateTrialLiteUsd(effectiveDuration);
  let chargedAmount = 0;
  let chargedTrialSeconds = 0;
  let reservedTrialUsd = 0;
  let wasFree = false;
  let usedTrialTokens = false;

  try {
    if (trialEligible) {
      await reserveDailyTrialBudget(trialUsd);
      reservedTrialUsd = trialUsd;
      await chargeTrialTokens(auth.userId, effectiveDuration, {
        projectId,
        shotId,
        model: routedModel,
        usd: trialUsd,
      });
      chargedTrialSeconds = effectiveDuration;
      usedTrialTokens = true;
    } else {
      const charge = await chargeGeneration(auth.userId, 'video', credits, {
        projectId,
        shotId,
        metadata: {
          duration: effectiveDuration,
          mode,
          quality,
          isRetake,
          refs: Array.isArray(referenceImageUrls) ? referenceImageUrls.length : 0,
          voices: Array.isArray(referenceVoiceIds) ? referenceVoiceIds.length : 0,
          model: routedModel,
        },
        description: `Video ${quality}${isRetake ? ' retake' : ''} ${effectiveDuration}s ${routedModel} (${credits} credits)`,
      });
      chargedAmount = charge.creditsCharged;
      wasFree = charge.free;
    }

    const result = await generateVideo({
      prompt,
      imageUrl,
      videoUrl,
      referenceImageUrls: Array.isArray(referenceImageUrls) ? referenceImageUrls : undefined,
      referenceVoiceIds: Array.isArray(referenceVoiceIds) ? referenceVoiceIds : undefined,
      lastFrameUrl: typeof lastFrameUrl === 'string' ? lastFrameUrl : undefined,
      keyframes: Array.isArray(keyframes) ? keyframes : undefined,
      duration: effectiveDuration,
      mode,
      quality: trialEligible ? 'draft' : quality,
      model: routedModel,
      resolution: trialEligible ? '480p' : resolution || '720p',
      aspectRatio: aspectRatio || '16:9',
    });

    const stored = await persistRemoteAsset(
      result.url,
      `clips/${projectId}/${shotId || Date.now()}.mp4`
    );

    const refs = Array.isArray(referenceImageUrls) ? referenceImageUrls : [];
    const pins = Array.isArray(keyframes) ? keyframes : [];
    await recordAuthorshipEvents(projectId, { userId: auth.userId, username: auth.username }, [
      {
        type: 'video_generation',
        summary: `Video generation run · ${result.model || routedModel}`,
        payload: {
          shotId: shotId || null,
          model: result.model || routedModel,
          engine: seedance ? 'seedance' : 'xai',
          prompt,
          mode: mode || null,
          duration: result.duration || effectiveDuration,
          quality: trialEligible ? 'draft' : quality,
          resolution: trialEligible ? '480p' : resolution || '720p',
          referenceSlots: refs.map((url: string, idx: number) => ({ slot: `IMAGE_${idx}`, url })),
          lastFrameUrl: typeof lastFrameUrl === 'string' ? lastFrameUrl : null,
          keyframes: pins,
          videoUrl: stored.url,
        },
      },
      ...(typeof lastFrameUrl === 'string' || pins.length
        ? [
            {
              type: 'frame_pin' as const,
              summary: 'Frame pins used for this video run',
              payload: { shotId: shotId || null, lastFrameUrl: lastFrameUrl || null, keyframes: pins },
            },
          ]
        : []),
    ]);

    const refreshed = await User.findById(auth.userId).select(
      'creditBalance firstCutFreeImagesRemaining firstCutFreeVideosRemaining firstCutStatus trialTokensRemaining'
    );
    return NextResponse.json({
      videoUrl: stored.url,
      persisted: stored.persisted,
      duration: result.duration,
      model: result.model || routedModel,
      creditsCharged: chargedAmount,
      trialTokensCharged: chargedTrialSeconds,
      trialUsd: usedTrialTokens ? trialUsd : 0,
      freeSample: wasFree,
      trial: usedTrialTokens,
      quality: trialEligible ? 'draft' : quality,
      isRetake,
      effectiveDuration,
      creditBalance: refreshed?.creditBalance ?? null,
      trialTokensRemaining: refreshed?.trialTokensRemaining ?? 0,
      firstCut: {
        freeImagesRemaining: refreshed?.firstCutFreeImagesRemaining,
        freeVideosRemaining: refreshed?.firstCutFreeVideosRemaining,
        status: refreshed?.firstCutStatus,
      },
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: video generation failed',
        projectId,
        shotId,
      }).catch(() => {});
    }
    if (chargedTrialSeconds > 0) {
      await refundTrialTokens(auth.userId, chargedTrialSeconds).catch(() => {});
    }
    if (reservedTrialUsd > 0) {
      await refundDailyTrialBudget(reservedTrialUsd).catch(() => {});
    }

    if (err instanceof TrialCapError || err instanceof TrialBudgetError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 402 });
    }

    if (err instanceof FreeSampleExhaustedError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          nextStep: err.nextStep,
          upgradeHint: 'Start your 7-day free Creator trial to keep generating.',
        },
        { status: 402 }
      );
    }

    if (err instanceof InsufficientCreditsError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          required: err.required,
          balance: err.balance,
          nextStep: err.nextStep,
          upgradeHint: 'Start free trial or upgrade in Billing.',
        },
        { status: 402 }
      );
    }

    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Video generation failed' },
      { status: 500 }
    );
  }
}
