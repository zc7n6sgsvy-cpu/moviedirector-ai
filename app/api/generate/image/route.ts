import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { generateImage, editImage } from '@/lib/xai';
import { persistRemoteAsset } from '@/lib/storage';
import {
  chargeGeneration,
  refundCredits,
  estimateImageCharge,
  isShotRetake,
  type GenQuality,
  InsufficientCreditsError,
  FreeSampleExhaustedError,
} from '@/lib/billing';
import { getPlan } from '@/lib/plans';
import Project from '@/models/Project';
import { sanitizeHttpsUrlList } from '@/lib/safe-url';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import { hasPaidGenerationAccess } from '@/lib/trial-tokens';
import {
  TrialBudgetError,
  TrialStillsCapError,
  chargeTrialStills,
  ensureTrialStillsGrant,
  refundDailyTrialBudget,
  refundTrialStills,
  reserveDailyTrialBudget,
  trialStillUsd,
} from '@/lib/trial-ledger';
import {
  VENDOR_FREE_SAMPLE_UNIT_USD,
  isLiveFreeSampleEnabled,
  refundVendorFreeSampleUsd,
  reserveVendorFreeSampleUsd,
} from '@/lib/vendor-credit-gate';
import {
  consumePaidTrialUnits,
  getPaidTrialRemaining,
  paidTrialCapMessage,
  refundPaidTrialUnits,
  userOnActivePaidTrial,
} from '@/lib/paid-trial';
import { projectAspectRatio } from '@/lib/aspect-ratio';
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

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select(
    'plan planStatus creditBalance trialStillsRemaining trialStillsGranted'
  );
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `gen-image:${auth.userId}:${clientIp(req)}`,
    plan.genImagePerHour,
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
      { status: 429 }
    );
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured on server' }, { status: 503 });
  }

  const body = await req.json();
  const { aspectRatio, projectId, shotId } = body;
  let prompt = typeof body.prompt === 'string' ? body.prompt : '';
  const quality: GenQuality = body.quality === 'draft' ? 'draft' : 'final';
  /** Public image URLs for edit / multi-image continuity (bridge frames) */
  let referenceImageUrls: string[] = sanitizeHttpsUrlList(body.referenceImageUrls, 3);
  const modeHint = String(body.mode || 'generate');

  if (!prompt || typeof prompt !== 'string') return NextResponse.json({ error: 'prompt required' }, { status: 400 });
  if (prompt.length > 8000) return NextResponse.json({ error: 'prompt is too long' }, { status: 400 });
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const projectDoc = await Project.findById(projectId).select('shots generationSettings isFirstCut brandFusion type').lean();
  const fusionRefs = mergeBrandFusionReferenceUrls(
    referenceImageUrls,
    (projectDoc as { brandFusion?: unknown } | null)?.brandFusion,
    3
  );
  if (fusionRefs.length) {
    referenceImageUrls = fusionRefs;
  }
  prompt = appendBrandFusionDirective(prompt, (projectDoc as { brandFusion?: unknown } | null)?.brandFusion);
  const imageShots = (projectDoc as { shots?: Array<{ id?: string; directorControls?: unknown; number?: number }> } | null)?.shots;
  const imageShot = Array.isArray(imageShots) ? imageShots.find((row) => row.id === shotId) : undefined;
  prompt = applyShotDirectorControls(prompt, imageShot, 'frame');
  if (prompt.length > 8000) prompt = prompt.slice(0, 8000);
  const imageTraining = directorTrainingPayload({
    shotId: typeof shotId === 'string' ? shotId : undefined,
    shotNumber: imageShot?.number,
    controls: findShotDirectorControls(imageShots, shotId),
    target: 'frame',
  });
  if (imageTraining) {
    void logTrainingEvent({
      userId: auth.userId,
      projectId,
      surface: 'director_controls',
      eventType: 'generation',
      mode: 'frame',
      promptVersion: DIRECTOR_CONTROLS_PROMPT_VERSION,
      input: imageTraining,
      output: { directive: imageTraining.directive },
    });
  }

  /** Continuity / bridge: never cold text invent when plates exist */
  const forceEdit =
    modeHint === 'edit' ||
    modeHint === 'bridge' ||
    modeHint === 'continuity' ||
    referenceImageUrls.length > 0;
  const editStrategy =
    modeHint === 'continuity' || modeHint === 'edit'
      ? 'continuity'
      : modeHint === 'bridge'
        ? 'multi'
        : referenceImageUrls.length
          ? 'continuity'
          : 'auto';
  if (forceEdit && !referenceImageUrls.length) {
    return NextResponse.json(
      {
        error:
          'Continuity lock requires a set/cast plate or prior frame. Discover & lock, or generate one seed frame first.',
        code: 'CONTINUITY_PLATE_REQUIRED',
      },
      { status: 400 }
    );
  }
  const isRetake = isShotRetake(projectDoc as { shots?: Array<{ id?: string; imageUrl?: string }> }, shotId, 'image');
  const credits = estimateImageCharge(quality, isRetake);
  const resolvedAspect =
    (typeof aspectRatio === 'string' && (aspectRatio === '9:16' || aspectRatio === '16:9')
      ? aspectRatio
      : projectAspectRatio((projectDoc || {}) as { generationSettings?: { aspectRatio?: string } }));
  const paidAccess = hasPaidGenerationAccess(user || {});
  if (!paidAccess) {
    await ensureTrialStillsGrant(auth.userId);
  }
  const refreshedTrialUser = await User.findById(auth.userId).select('trialStillsRemaining');
  const trialStillEligible =
    !paidAccess &&
    !(projectDoc as { isFirstCut?: boolean } | null)?.isFirstCut &&
    (refreshedTrialUser?.trialStillsRemaining ?? 0) > 0;
  let chargedAmount = 0;
  let chargedTrialStill = false;
  let reservedTrialUsd = 0;
  let wasFree = false;
  let chargedPaidTrialStill = false;
  let reservedVendorUsd = 0;
  const stillUsd = trialStillUsd();
  const onPaidTrial = await userOnActivePaidTrial(auth.userId);

  try {
    if (onPaidTrial) {
      chargedPaidTrialStill = await consumePaidTrialUnits(auth.userId, 'still', 1, {
        projectId,
        shotId,
        description: 'Paid mini-trial still frame',
      });
    }
    if (chargedPaidTrialStill) {
      // paid from the mini-trial stills cap
    } else if (trialStillEligible && !onPaidTrial) {
      // Legacy trial stills are live free samples: only while vendor credits remain.
      const vendorUsd = VENDOR_FREE_SAMPLE_UNIT_USD.image;
      if (!(await isLiveFreeSampleEnabled()) || !(await reserveVendorFreeSampleUsd(vendorUsd))) {
        throw new TrialStillsCapError(
          0,
          'Live free trial stills are not available. Start the $9 / 10-day mini-trial to keep generating.'
        );
      }
      reservedVendorUsd = vendorUsd;
      await reserveDailyTrialBudget(stillUsd);
      reservedTrialUsd = stillUsd;
      await chargeTrialStills(auth.userId, { projectId, shotId, usd: stillUsd });
      chargedTrialStill = true;
      wasFree = true;
    } else {
      const charge = await chargeGeneration(auth.userId, 'image', credits, {
        projectId,
        shotId,
        metadata: {
          quality,
          isRetake,
          mode: forceEdit ? modeHint || 'edit' : 'generate',
          refs: referenceImageUrls.length,
          editStrategy,
        },
        description: `Image ${quality}${forceEdit ? ` ${modeHint || 'edit'}` : ''}${isRetake ? ' retake' : ''} (${credits} credits)`,
      });
      chargedAmount = charge.creditsCharged;
      wasFree = charge.free;
    }

    let result: { url: string };
    let usedEdit = false;
    let editMode: string | undefined;
    if (forceEdit && referenceImageUrls.length) {
      // Hard-fail if edit fails — NEVER invent a new scene via text-only
      const edited = await editImage(prompt, referenceImageUrls, {
        aspectRatio: resolvedAspect,
        strategy: editStrategy as 'continuity' | 'multi' | 'auto',
      });
      result = { url: edited.url };
      usedEdit = true;
      editMode = edited.mode;
    } else {
      result = await generateImage(prompt, resolvedAspect);
    }

    const stored = await persistRemoteAsset(
      result.url,
      `frames/${projectId}/${shotId || Date.now()}.jpg`
    );

    await recordAuthorshipEvents(projectId, { userId: auth.userId, username: auth.username }, [
      {
        type: forceEdit ? 'shot_reinsert' : 'image_generation',
        summary: forceEdit
          ? `Surgical continuity edit · shot ${shotId || 'unassigned'}`
          : `Frame generation · shot ${shotId || 'unassigned'}`,
        payload: {
          shotId: shotId || null,
          prompt,
          mode: forceEdit ? modeHint || 'edit' : 'generate',
          quality,
          referenceSlots: referenceImageUrls.map((url, idx) => ({ slot: `IMAGE_${idx}`, url })),
          imageUrl: stored.url,
        },
      },
    ]);

    const refreshed = await User.findById(auth.userId).select(
      'creditBalance firstCutFreeImagesRemaining firstCutFreeVideosRemaining firstCutStatus trialStillsRemaining'
    );
    return NextResponse.json({
      imageUrl: stored.url,
      persisted: stored.persisted,
      creditsCharged: chargedAmount,
      trialStill: chargedTrialStill,
      paidTrial: chargedPaidTrialStill,
      trialStillsRemaining: refreshed?.trialStillsRemaining ?? 0,
      aspectRatio: resolvedAspect,
      freeSample: wasFree,
      quality,
      isRetake,
      usedEdit,
      editMode,
      creditBalance: refreshed?.creditBalance ?? null,
      firstCut: {
        freeImagesRemaining: refreshed?.firstCutFreeImagesRemaining,
        freeVideosRemaining: refreshed?.firstCutFreeVideosRemaining,
        status: refreshed?.firstCutStatus,
      },
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: image generation failed',
        projectId,
        shotId,
      }).catch(() => {});
    }
    if (chargedTrialStill) {
      await refundTrialStills(auth.userId, 1).catch(() => {});
    }
    if (reservedTrialUsd > 0) {
      await refundDailyTrialBudget(reservedTrialUsd).catch(() => {});
    }
    if (chargedPaidTrialStill) {
      await refundPaidTrialUnits(auth.userId, 'still', 1).catch(() => {});
    }
    if (reservedVendorUsd > 0) {
      await refundVendorFreeSampleUsd(reservedVendorUsd).catch(() => {});
    }

    if (err instanceof TrialStillsCapError || err instanceof TrialBudgetError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 402 });
    }

    if (onPaidTrial && err instanceof InsufficientCreditsError) {
      const remaining = await getPaidTrialRemaining(auth.userId, 'still').catch(() => 0);
      if (remaining <= 0) {
        return NextResponse.json(
          {
            error: paidTrialCapMessage('still', 0),
            code: 'PAID_TRIAL_CAP',
            kind: 'still',
            remaining: 0,
            nextStep: 'buy_credits',
          },
          { status: 402 }
        );
      }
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

    console.error('Image generation failed', err);
    return NextResponse.json({ error: 'Image generation failed' }, { status: 500 });
  }
}
