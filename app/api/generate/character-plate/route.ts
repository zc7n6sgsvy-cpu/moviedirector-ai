import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { editImage } from '@/lib/xai';
import { persistRemoteAsset } from '@/lib/storage';
import {
  chargeGeneration,
  refundCredits,
  estimateImageCharge,
  type GenQuality,
  InsufficientCreditsError,
  FreeSampleExhaustedError,
} from '@/lib/billing';
import { getPlan } from '@/lib/plans';
import { buildSoloPlateExtractPrompt } from '@/lib/character-capture';
import { buildSealedInvarianceBlock, buildTurnaroundSheetPrompt, TURNAROUND_PANELS } from '@/lib/turnaround-consistency';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { readJsonObject } from '@/lib/request-json';
import { isValidObjectId } from '@/lib/ids';

export const maxDuration = 120;

/**
 * POST /api/generate/character-plate
 * Extract a SOLO reusable character plate from a multi-person source still.
 * This is the durable reference used when reinserting cast on later shots.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);
  const projectId = str(parsed.data.projectId);
  const sourceImageUrl = str(parsed.data.sourceImageUrl);
  const characterId = str(parsed.data.characterId);
  const name = str(parsed.data.name);
  const role = str(parsed.data.role);
  const faceNotes = str(parsed.data.faceNotes);
  const wardrobe = str(parsed.data.wardrobe);
  const subjectHint = str(parsed.data.subjectHint);
  const description = str(parsed.data.description);
  const visibility = str(parsed.data.visibility);
  const aspectRatio = str(parsed.data.aspectRatio);
  const mode = str(parsed.data.mode) === 'turnaround_sheet' ? 'turnaround_sheet' : 'solo';
  const medium = str(parsed.data.medium);
  const palette = str(parsed.data.palette);
  const signatureProp = str(parsed.data.signatureProp);
  const doNotChange = str(parsed.data.doNotChange);

  if (!projectId || !sourceImageUrl || !name) {
    return NextResponse.json(
      { error: 'projectId, sourceImageUrl, and name required' },
      { status: 400 }
    );
  }
  if (!isValidObjectId(projectId)) {
    return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
  }
  const safeSource = sanitizeHttpsUrl(sourceImageUrl, 2000);
  if (!safeSource) {
    return NextResponse.json({ error: 'sourceImageUrl must be a public https URL' }, { status: 400 });
  }

  await dbConnect();
  const user = await User.findById(auth.userId).select('plan creditBalance');
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `char-plate:${auth.userId}:${clientIp(req)}`,
    Math.max(20, plan.genImagePerHour),
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured on server' }, { status: 503 });
  }

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  // Draft-class cost — capture is intentional production spend
  const quality: GenQuality = 'draft';
  const credits = estimateImageCharge(quality, false);
  let chargedAmount = 0;

  const sealedInvarianceBlock = buildSealedInvarianceBlock({
    name,
    role,
    medium,
    description,
    faceNotes,
    wardrobe,
    palette,
    signatureProp,
    doNotChange,
  });

  const prompt =
    mode === 'turnaround_sheet'
      ? buildTurnaroundSheetPrompt({
          name,
          role,
          medium,
          description,
          faceNotes,
          wardrobe,
          palette,
          signatureProp,
          doNotChange,
        })
      : buildSoloPlateExtractPrompt({
          name,
          role,
          faceNotes,
          wardrobe,
          subjectHint,
          description,
          visibility,
        });

  try {
    const charge = await chargeGeneration(auth.userId, 'image', credits, {
      projectId,
      shotId: characterId ? `char-plate-${characterId}` : `char-plate-${Date.now()}`,
      metadata: { kind: mode === 'turnaround_sheet' ? 'character-turnaround-sheet' : 'character-plate', name, quality },
      description: `Solo character plate: ${name} (${credits} cr)`,
    });
    chargedAmount = charge.creditsCharged;

    const edited = await editImage(prompt, [safeSource], {
      aspectRatio: aspectRatio || (mode === 'turnaround_sheet' ? '16:9' : '3:4'),
      strategy: 'continuity',
    });

    const stored = await persistRemoteAsset(
      edited.url,
      `characters/${projectId}/${(name || 'char').replace(/\s+/g, '-').toLowerCase()}${mode === 'turnaround_sheet' ? '-turnaround' : ''}-${Date.now()}.jpg`
    );

    const refreshed = await User.findById(auth.userId).select('creditBalance');
    return NextResponse.json({
      imageUrl: stored.url,
      persisted: stored.persisted,
      creditsCharged: chargedAmount,
      freeSample: charge.free,
      editMode: edited.mode,
      creditBalance: refreshed?.creditBalance ?? null,
      characterId: characterId || null,
      name,
      mode,
      panels: mode === 'turnaround_sheet' ? TURNAROUND_PANELS : undefined,
      sealedInvarianceBlock,
      promptUsed: prompt,
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: character plate failed',
        projectId,
      }).catch(() => {});
    }
    if (err instanceof FreeSampleExhaustedError) {
      return NextResponse.json(
        { error: err.message, code: err.code, nextStep: err.nextStep },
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
        },
        { status: 402 }
      );
    }
    return NextResponse.json(
      { error: 'Character plate failed' },
      { status: 500 }
    );
  }
}
