import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { resolveVideoModel, isSeedanceModel, engineSpec } from '@/lib/video';
import {
  durationForEngine,
  generateWithEngineRouter,
  resolveEngine,
  validateEngineRequest,
  EngineUnavailableError,
} from '@/lib/video/router';
import { EngineConstraintError, ProviderError } from '@/lib/video/types';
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
import {
  VENDOR_FREE_SAMPLE_UNIT_USD,
  isLiveFreeSampleEnabled,
  refundVendorFreeSampleUsd,
  reserveVendorFreeSampleUsd,
} from '@/lib/vendor-credit-gate';
import {
  consumePaidTrialUnits,
  paidTrialCapMessage,
  planPaidTrialVideo,
  refundPaidTrialUnits,
} from '@/lib/paid-trial';
import { SeedanceConstraintError } from '@/lib/video/seedance-payload';
import { sanitizeHttpsUrl, sanitizeHttpsUrlList } from '@/lib/safe-url';
import type { VideoMode } from '@/lib/xai';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import { projectAspectRatio } from '@/lib/aspect-ratio';
import { planGrok15References } from '@/lib/reference-planner';
import CharacterBank from '@/models/CharacterBank';
import LocationBank from '@/models/LocationBank';
import PropBank from '@/models/PropBank';
import type { Project as ProjectShape, Shot } from '@/lib/types';
import {
  appendBrandFusionDirective,
  mergeBrandFusionReferenceUrls,
} from '@/lib/brand-fusion';
import {
  DIRECTOR_CONTROLS_PROMPT_VERSION,
  applyShotDirectorControls,
  directorTrainingPayload,
  findShotDirectorControls,
} from '@/lib/director-controls';
import { logTrainingEvent } from '@/lib/training-data';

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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const imageUrl = body.imageUrl ? sanitizeHttpsUrl(body.imageUrl, 2000) : undefined;
  const videoUrl = body.videoUrl ? sanitizeHttpsUrl(body.videoUrl, 2000) : undefined;
  const lastFrameUrl = body.lastFrameUrl ? sanitizeHttpsUrl(body.lastFrameUrl, 2000) : undefined;
  const referenceImageUrls = sanitizeHttpsUrlList(body.referenceImageUrls, 14);
  const referenceVoiceIds = Array.isArray(body.referenceVoiceIds)
    ? body.referenceVoiceIds.filter((v): v is string => typeof v === 'string').slice(0, 3)
    : undefined;
  const keyframes = Array.isArray(body.keyframes)
    ? body.keyframes
        .map((frame) => {
          const row = frame as { imageUrl?: unknown; timestampSec?: unknown };
          const url = sanitizeHttpsUrl(row?.imageUrl, 2000);
          const timestampSec = Number(row?.timestampSec);
          if (!url || !Number.isFinite(timestampSec)) return null;
          return { imageUrl: url, timestampSec };
        })
        .filter((frame): frame is { imageUrl: string; timestampSec: number } => Boolean(frame))
        .slice(0, 4)
    : undefined;
  let duration = typeof body.duration === 'number' ? body.duration : Number(body.duration);
  const mode = (
    body.mode === 'text-to-video' ||
    body.mode === 'image-to-video' ||
    body.mode === 'reference-to-video' ||
    body.mode === 'extend-video'
      ? body.mode
      : undefined
  ) as VideoMode | undefined;
  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  const shotId = typeof body.shotId === 'string' ? body.shotId : undefined;
  const resolution = typeof body.resolution === 'string' ? body.resolution : undefined;
  const aspectRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio : undefined;
  const model = body.model;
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
  if (prompt.length > 8000) return NextResponse.json({ error: 'prompt is too long' }, { status: 400 });
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });
  if (body.imageUrl && !imageUrl) {
    return NextResponse.json({ error: 'imageUrl must be a public https URL' }, { status: 400 });
  }
  if (body.videoUrl && !videoUrl) {
    return NextResponse.json({ error: 'videoUrl must be a public https URL' }, { status: 400 });
  }
  if (body.lastFrameUrl && !lastFrameUrl) {
    return NextResponse.json({ error: 'lastFrameUrl must be a public https URL' }, { status: 400 });
  }

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const requestedEngine = requestedModel || routedModel;
  const engineChoice = resolveEngine(requestedEngine, {
    trialEligible: false,
    paidAccess,
  });
  if (engineChoice.legacyDisabled) {
    return NextResponse.json(
      { error: 'Seedance is coming soon.', code: 'SEEDANCE_DISABLED' },
      { status: 503 }
    );
  }
  routedModel = engineChoice.used;

  try {
    validateEngineRequest(engineChoice.fallback ? requestedEngine : routedModel, {
      prompt,
      imageUrl,
      lastFrameUrl,
      referenceImageUrls: Array.isArray(referenceImageUrls) ? referenceImageUrls : undefined,
    });
  } catch (err) {
    if (err instanceof SeedanceConstraintError || err instanceof EngineConstraintError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    throw err;
  }

  if (engineSpec(routedModel)?.provider === 'xai' && !process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'Video generation is not configured on the server.' }, { status: 503 });
  }

  const projectDoc = await Project.findById(projectId)
    .select('shots isFirstCut generationSettings characters environments props defaultEnvironmentId assetRig style brandFusion type')
    .lean();
  const isRetake = isShotRetake(projectDoc as { shots?: Array<{ id?: string; videoUrl?: string }> }, shotId, 'video');
  const requestedSpec = engineSpec(requestedEngine);
  const seedance = isSeedanceModel(requestedEngine) || isSeedanceModel(routedModel);
  const requestedPro =
    isProVideoModel(requestedModel) ||
    seedance ||
    requestedSpec?.tier === 'pro';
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

  const routedChoice = resolveEngine(requestedEngine, { trialEligible, paidAccess });
  if (routedChoice.legacyDisabled) {
    return NextResponse.json(
      { error: 'Seedance is coming soon.', code: 'SEEDANCE_DISABLED' },
      { status: 503 }
    );
  }
  routedModel = routedChoice.used;
  if (trialEligible) {
    routedModel = 'grok-imagine-video-1.5-lite';
  } else if (!paidAccess && isProVideoModel(routedModel)) {
    routedModel = 'grok-imagine-video-1.5-lite';
  }

  // $9 paid mini-trial: clamp this request to the remaining trial video seconds
  // so a single call can never burn past the 90s cap.
  const paidTrialPlan = await planPaidTrialVideo(auth.userId, Number.isFinite(duration) && duration > 0 ? duration : 8);
  let paidTrialVideoCap = paidTrialPlan.useTrialCap;
  let paidTrialClamped = paidTrialPlan.clamped;
  if (paidTrialVideoCap) {
    duration = paidTrialPlan.duration;
  }

  const billedSeedance = isSeedanceModel(routedModel);
  const effectiveDuration = durationForEngine(routedModel, duration, {
    trialEligible,
    quality,
    seedance: billedSeedance,
    fallbackDuration: effectiveVideoDuration(duration || 8, quality),
  });
  const credits = estimateVideoCharge(duration || 8, quality, isRetake);

  // Some engines enforce a minimum clip length (e.g. 4s). If that minimum is
  // longer than the remaining mini-trial seconds, do not generate past the cap.
  if (paidTrialVideoCap && effectiveDuration > paidTrialPlan.remaining) {
    const wallet = await User.findById(auth.userId).select('creditBalance');
    if ((wallet?.creditBalance ?? 0) >= credits) {
      paidTrialVideoCap = false;
      paidTrialClamped = false;
    } else {
      return NextResponse.json(
        {
          error:
            'This engine needs at least ' + effectiveDuration + 's, but only ' + paidTrialPlan.remaining + 's remain on your $9 mini-trial video allowance. Buy credits or upgrade to keep generating.',
          code: 'PAID_TRIAL_CAP',
          kind: 'video',
          remaining: paidTrialPlan.remaining,
          nextStep: 'buy_credits',
        },
        { status: 402 }
      );
    }
  }
  const trialUsd = estimateTrialLiteUsd(effectiveDuration);
  let chargedAmount = 0;
  let chargedTrialSeconds = 0;
  let reservedTrialUsd = 0;
  let wasFree = false;
  let usedTrialTokens = false;
  let chargedPaidTrialSeconds = 0;
  let reservedVendorUsd = 0;

  try {
    if (paidTrialVideoCap) {
      const consumed = await consumePaidTrialUnits(auth.userId, 'video', effectiveDuration, {
        projectId,
        shotId,
        description: 'Paid mini-trial video ' + effectiveDuration + 's',
      });
      if (consumed) {
        chargedPaidTrialSeconds = Math.max(1, Math.ceil(effectiveDuration));
      } else {
        // Lost a race for the last trial seconds: fall back to the wallet.
        paidTrialVideoCap = false;
        paidTrialClamped = false;
      }
    }
    if (chargedPaidTrialSeconds > 0) {
      // paid from the mini-trial video-seconds cap
    } else if (trialEligible) {
      // Legacy trial tokens are live free samples: only while vendor credits remain.
      const vendorUsd = VENDOR_FREE_SAMPLE_UNIT_USD.liteVideoPerSecond * Math.max(1, effectiveDuration);
      if (!(await isLiveFreeSampleEnabled()) || !(await reserveVendorFreeSampleUsd(vendorUsd))) {
        throw new TrialCapError(
          0,
          'Live free trial clips are not available. Start the $9 / 10-day mini-trial to keep generating.'
        );
      }
      reservedVendorUsd = vendorUsd;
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

    const resolvedAspect =
      aspectRatio === '9:16' || aspectRatio === '16:9'
        ? aspectRatio
        : projectAspectRatio((projectDoc || {}) as { generationSettings?: { aspectRatio?: string } });

    let plannedPrompt = appendBrandFusionDirective(
      prompt,
      (projectDoc as { brandFusion?: unknown } | null)?.brandFusion
    );
    let plannedRefs = mergeBrandFusionReferenceUrls(
      Array.isArray(referenceImageUrls) ? referenceImageUrls : [],
      (projectDoc as { brandFusion?: unknown } | null)?.brandFusion,
      14
    );
    let plannedMedia: Array<{ url?: string; fileId?: string }> = plannedRefs.map((url) => ({ url }));
    if (!trialEligible && shotId && projectDoc) {
      const shot = ((projectDoc as { shots?: Shot[] }).shots || []).find((row) => row.id === shotId);
      if (shot) {
        const [characterBanks, locationBanks, propBanks] = await Promise.all([
          CharacterBank.find({ userId: auth.userId }).lean(),
          LocationBank.find({ userId: auth.userId }).lean(),
          PropBank.find({ userId: auth.userId }).lean(),
        ]);
        const plan = planGrok15References({
          project: projectDoc as unknown as ProjectShape,
          shot,
          prompt,
          characterBanks: characterBanks.map((row) => ({
            id: String(row._id),
            name: row.name,
            plates: (row.plates || []) as never,
            wardrobeStates: (row.wardrobeStates || []) as never,
            doNotChange: row.doNotChange || [],
            voicePreset: row.voicePreset,
            fileId: row.fileId,
          })),
          locationBanks: locationBanks.map((row) => ({
            id: String(row._id),
            name: row.name,
            establishingUrl: row.establishingUrl,
            establishingFileId: row.establishingFileId,
            anglePlates: (row.anglePlates || []) as never,
            doNotChange: row.doNotChange || [],
          })),
          propBanks: propBanks.map((row) => ({
            id: String(row._id),
            name: row.name,
            plateUrl: row.plateUrl,
            fileId: row.fileId,
            doNotChange: row.doNotChange || [],
          })),
        });
        plannedPrompt = appendBrandFusionDirective(
          plan.prompt,
          (projectDoc as { brandFusion?: unknown }).brandFusion
        ).slice(0, 8000);
        if (!plannedRefs.length) {
          plannedMedia = plan.refs.map((ref) => ({ url: ref.url, fileId: ref.fileId }));
          plannedRefs = plan.refs.map((ref) => ref.url).filter((url): url is string => Boolean(url));
        }
        plannedRefs = mergeBrandFusionReferenceUrls(
          plannedRefs,
          (projectDoc as { brandFusion?: unknown }).brandFusion,
          14
        );
        plannedMedia = plannedRefs.map((url) => ({ url }));
      }
    }

    const videoShots = (projectDoc as { shots?: Array<{ id?: string; directorControls?: unknown; number?: number }> } | null)?.shots;
    const videoShot = Array.isArray(videoShots) ? videoShots.find((row) => row.id === shotId) : undefined;
    plannedPrompt = applyShotDirectorControls(plannedPrompt, videoShot, 'video').slice(0, 8000);
    const videoTraining = directorTrainingPayload({
      shotId,
      shotNumber: videoShot?.number,
      controls: findShotDirectorControls(videoShots, shotId),
      target: 'video',
    });
    if (videoTraining) {
      void logTrainingEvent({
        userId: auth.userId,
        projectId,
        surface: 'director_controls',
        eventType: 'generation',
        mode: 'video',
        model: routedModel,
        promptVersion: DIRECTOR_CONTROLS_PROMPT_VERSION,
        input: videoTraining,
        output: { directive: videoTraining.directive },
      });
    }

    const routed = await generateWithEngineRouter(
      {
        prompt: plannedPrompt,
        imageUrl,
        videoUrl,
        referenceImageUrls: plannedRefs.length ? plannedRefs : undefined,
        referenceImages: plannedMedia.length ? plannedMedia : undefined,
        referenceVoiceIds: Array.isArray(referenceVoiceIds) ? referenceVoiceIds : undefined,
        lastFrameUrl,
        keyframes,
        duration: effectiveDuration,
        mode,
        quality: trialEligible ? 'draft' : quality,
        model: routedModel,
        resolution: trialEligible ? '480p' : resolution || '720p',
        aspectRatio: resolvedAspect,
      },
      { ...routedChoice, used: routedModel }
    );
    const result = routed;
    routedModel = routed.used;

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
          engine: engineSpec(result.model || routedModel)?.provider || (isSeedanceModel(routedModel) ? 'seedance' : 'xai'),
          requestedEngine: requestedEngine,
          fallbackReason: routed.fallback?.reason || routedChoice.fallback?.reason || null,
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
      engine: {
        requested: requestedEngine,
        used: routedModel,
        fallback: routed.fallback || routedChoice.fallback || null,
      },
      creditsCharged: chargedAmount,
      trialTokensCharged: chargedTrialSeconds,
      trialUsd: usedTrialTokens ? trialUsd : 0,
      freeSample: wasFree,
      trial: usedTrialTokens,
      paidTrial: chargedPaidTrialSeconds > 0,
      paidTrialSecondsCharged: chargedPaidTrialSeconds,
      paidTrialClamped,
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
    if (chargedPaidTrialSeconds > 0) {
      await refundPaidTrialUnits(auth.userId, 'video', chargedPaidTrialSeconds).catch(() => {});
    }
    if (reservedVendorUsd > 0) {
      await refundVendorFreeSampleUsd(reservedVendorUsd).catch(() => {});
    }

    if (
      paidTrialPlan.onTrial &&
      paidTrialPlan.remaining <= 0 &&
      err instanceof InsufficientCreditsError
    ) {
      return NextResponse.json(
        {
          error: paidTrialCapMessage('video', 0),
          code: 'PAID_TRIAL_CAP',
          kind: 'video',
          remaining: 0,
          nextStep: 'buy_credits',
        },
        { status: 402 }
      );
    }

    if (err instanceof TrialCapError || err instanceof TrialBudgetError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 402 });
    }

    if (err instanceof SeedanceConstraintError || err instanceof EngineConstraintError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }

    if (err instanceof EngineUnavailableError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 503 });
    }

    if (err instanceof ProviderError && err.status === 400) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    if (err instanceof FreeSampleExhaustedError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          nextStep: err.nextStep,
          upgradeHint: 'Start the $9 / 10-day mini-trial to keep generating.',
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
          upgradeHint: 'Start the $9 / 10-day mini-trial or upgrade in Billing.',
        },
        { status: 402 }
      );
    }

    console.error('Video generation failed', err);
    return NextResponse.json({ error: 'Video generation failed' }, { status: 500 });
  }
}
