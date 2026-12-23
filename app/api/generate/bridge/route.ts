import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { editImage, generateVideo } from '@/lib/xai';
import { persistRemoteAsset } from '@/lib/storage';
import {
  chargeGeneration,
  refundCredits,
  estimateImageCharge,
  estimateVideoCharge,
  type GenQuality,
  InsufficientCreditsError,
  FreeSampleExhaustedError,
} from '@/lib/billing';
import { getPlan } from '@/lib/plans';
import {
  type BridgeScanBrief,
  applyBridgeChoicesToShot,
  bridgeChoiceMetadata,
  bridgeReferenceUrlsForChoices,
  promptFromBridgeScanWithChoices,
  resolveBridgeChoices,
} from '@/lib/bridge-scanner';
import { isTransitionShot } from '@/lib/transitions';
import type { Project as ProjectData, Shot } from '@/lib/types';
import { recordAuthorshipEvents } from '@/lib/authorship-record';

export const maxDuration = 300;

/**
 * POST /api/generate/bridge
 * Body:
 *  - projectId, brief: BridgeScanBrief
 *  - stage: 'still' | 'motion'
 *  - quality?: draft | final
 *  - seedImageUrl?: string (for motion)
 *  - optionId?: string (selected bridge transition option)
 *  - customScript?: string (director's edited bridge script — sanitized)
 *  - characterIds?: string[] (explicit cast lock toggles; [] = no cast lock;
 *    omitted = legacy auto cast from the scan)
 *
 * Scanner brief is required — we never invent a bridge without a scan.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select('plan creditBalance');
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `gen-bridge:${auth.userId}:${clientIp(req)}`,
    plan.genImagePerHour,
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured' }, { status: 503 });
  }

  const body = await req.json();
  const projectId = body.projectId as string;
  const stage = (body.stage || 'still') as 'still' | 'motion';
  const quality: GenQuality = body.quality === 'final' ? 'final' : 'draft';
  const brief = body.brief as BridgeScanBrief | undefined;
  const seedImageUrl = body.seedImageUrl as string | undefined;
  const shotId = body.shotId as string | undefined;

  if (!projectId || !brief) {
    return NextResponse.json({ error: 'projectId and brief (from scanner) required' }, { status: 400 });
  }
  if (typeof brief !== 'object' || !brief.from || !brief.to) {
    return NextResponse.json({ error: 'brief is malformed — run the scanner again' }, { status: 400 });
  }

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  if (stage === 'still' && !brief.canGenerateStill) {
    return NextResponse.json(
      {
        error: brief.stillBlocker || 'Scan incomplete — generate neighbor frames first',
        code: 'BRIDGE_SCAN_INCOMPLETE',
      },
      { status: 400 }
    );
  }

  // Director choices (transition option, custom script, cast lock toggles).
  // Cast ids are validated against the project's own roster, never client names.
  const projectData = access.project as unknown as ProjectData;
  const choiceResult = resolveBridgeChoices(projectData, brief, {
    optionId: body.optionId,
    customScript: body.customScript,
    characterIds: body.characterIds,
  });
  if (!choiceResult.ok) {
    return NextResponse.json({ error: choiceResult.error, code: choiceResult.code }, { status: 400 });
  }
  const choices = choiceResult.resolved;
  const choiceMeta = bridgeChoiceMetadata(choices);
  const effectiveCastNames = choices.explicitCast
    ? choices.lockedCharacters.map((c) => c.name)
    : brief.castNames;

  const { sanitizeHttpsUrlList } = await import('@/lib/safe-url');
  const refs = sanitizeHttpsUrlList(
    choices.explicitCast
      ? bridgeReferenceUrlsForChoices(projectData, brief, choices)
      : brief.referenceImageUrls || [],
    3
  );
  if (stage === 'still' && refs.length === 0) {
    return NextResponse.json(
      {
        error: 'Scanner found no frame URLs to edit from. Generate frames on both shots first.',
        code: 'BRIDGE_NO_REFS',
      },
      { status: 400 }
    );
  }

  const credits =
    stage === 'still'
      ? estimateImageCharge(quality, false)
      : estimateVideoCharge(brief.durationSec || 4, quality, false);

  let chargedAmount = 0;
  try {
    const charge = await chargeGeneration(auth.userId, stage === 'still' ? 'image' : 'video', credits, {
      projectId,
      shotId,
      metadata: {
        bridge: true,
        stage,
        quality,
        cast: effectiveCastNames,
        env: brief.environmentName,
        ...(choices.hasChoices ? { bridgeChoices: choiceMeta } : {}),
      },
      description: `Bridge ${stage} ${quality} (${credits} cr) · scan-locked`,
    });
    chargedAmount = charge.creditsCharged;

    const prompt = promptFromBridgeScanWithChoices(brief, stage === 'still' ? 'frame' : 'video', choices);

    // Persist choices on the bridge shot (server-side metadata) when it exists.
    const storeChoicesOnShot = async (asset: { imageUrl?: string; videoUrl?: string }) => {
      if (!choices.hasChoices || !shotId) return;
      try {
        const doc = access.project as unknown as {
          shots?: Shot[];
        };
        const shots = Array.isArray(doc.shots) ? doc.shots : [];
        const idx = shots.findIndex(
          (s) =>
            s &&
            s.id === shotId &&
            isTransitionShot(s) &&
            (!s.bridgeFromShotId || s.bridgeFromShotId === brief.from.shotId) &&
            (!s.bridgeToShotId || s.bridgeToShotId === brief.to.shotId)
        );
        if (idx < 0) return;
        const plain = JSON.parse(JSON.stringify(shots[idx])) as Shot;
        shots[idx] = { ...applyBridgeChoicesToShot(plain, brief, choices), ...asset };
        // Atomic positional update: charging/authorship may bump the doc
        // version, so a plain doc.save() can fail with a version conflict.
        await Project.updateOne(
          { _id: projectId, userId: auth.userId },
          { $set: { 'shots.$[bridge]': shots[idx] } },
          { arrayFilters: [{ 'bridge.id': shotId }] }
        );
      } catch {
        // Metadata persistence is best-effort; the client also stores it.
      }
    };

    if (stage === 'still') {
      // NEVER fall back to text-to-image — that invents unrelated scenes
      const result = await editImage(prompt, refs, '16:9');
      const stored = await persistRemoteAsset(
        result.url,
        `bridges/${projectId}/${shotId || Date.now()}-still.jpg`
      );
      await recordAuthorshipEvents(projectId, { userId: auth.userId, username: auth.username }, [
        {
          type: 'shot_reinsert',
          summary: `Bridge still re-inserted · shot ${shotId || 'unassigned'}`,
          payload: {
            shotId: shotId || null,
            stage: 'still',
            refs,
            imageUrl: stored.url,
            prompt,
            ...(choices.hasChoices ? { bridgeChoices: choiceMeta } : {}),
          },
        },
      ]);
      await storeChoicesOnShot({ imageUrl: stored.url });
      const refreshed = await User.findById(auth.userId).select('creditBalance');
      return NextResponse.json({
        stage: 'still',
        ...(choices.hasChoices
          ? { bridgeChoices: choiceMeta, bridgeShotPatch: bridgeShotPatch(brief, choices) }
          : {}),
        imageUrl: stored.url,
        usedEdit: true,
        editMode: result.mode,
        creditsCharged: chargedAmount,
        creditBalance: refreshed?.creditBalance ?? null,
        freeSample: charge.free,
        briefSummary: {
          cast: effectiveCastNames,
          environment: brief.environmentName,
          refs: refs.length,
          refUrls: refs.map((u) => u.slice(0, 60)),
        },
      });
    }

    // motion
    const { sanitizeHttpsUrl } = await import('@/lib/safe-url');
    const seed = sanitizeHttpsUrl(seedImageUrl, 2000) || refs[0];
    if (!seed) {
      throw new Error('Bridge motion needs a seed still from the scanner still stage');
    }
    const result = await generateVideo({
      prompt,
      mode: 'image-to-video',
      imageUrl: seed,
      referenceImageUrls: refs,
      duration: Math.min(5, Math.max(2, brief.durationSec || 4)),
    });
    const stored = await persistRemoteAsset(
      result.url,
      `bridges/${projectId}/${shotId || Date.now()}-motion.mp4`
    );
    await recordAuthorshipEvents(projectId, { userId: auth.userId, username: auth.username }, [
      {
        type: 'shot_reinsert',
        summary: `Bridge motion re-inserted · shot ${shotId || 'unassigned'}`,
          payload: {
            shotId: shotId || null,
            stage: 'motion',
            refs,
            videoUrl: stored.url,
            prompt,
            ...(choices.hasChoices ? { bridgeChoices: choiceMeta } : {}),
          },
      },
    ]);
    await storeChoicesOnShot({ videoUrl: stored.url });
    const refreshed = await User.findById(auth.userId).select('creditBalance');
    return NextResponse.json({
      stage: 'motion',
      ...(choices.hasChoices
        ? { bridgeChoices: choiceMeta, bridgeShotPatch: bridgeShotPatch(brief, choices) }
        : {}),
      videoUrl: stored.url,
      creditsCharged: chargedAmount,
      creditBalance: refreshed?.creditBalance ?? null,
      freeSample: charge.free,
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: bridge generation failed',
        projectId,
        shotId,
      }).catch(() => {});
    }
    if (err instanceof FreeSampleExhaustedError || err instanceof InsufficientCreditsError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          ...(err instanceof InsufficientCreditsError
            ? { required: err.required, balance: err.balance, nextStep: err.nextStep }
            : { nextStep: err.nextStep }),
        },
        { status: 402 }
      );
    }
    return NextResponse.json(
      { error: 'Bridge generation failed' },
      { status: 500 }
    );
  }
}

/** Shot fields the client should store for the generated bridge. */
function bridgeShotPatch(brief: BridgeScanBrief, choices: Parameters<typeof applyBridgeChoicesToShot>[2]) {
  const applied = applyBridgeChoicesToShot({} as Shot, brief, choices);
  const { id: _id, number: _n, ...rest } = applied;
  void _id;
  void _n;
  return rest;
}
