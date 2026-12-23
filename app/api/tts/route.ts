import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { chargeCredits, refundCredits, InsufficientCreditsError } from '@/lib/billing';
import { getPlan, speechCredits } from '@/lib/plans';
import { persistVoiceAudio, synthesizeSpeech, NON_SPEAKING_MESSAGE } from '@/lib/voice-tts';
import {
  MAX_TTS_CHARS,
  estimateTtsCostUsd,
  isNonSpeakingCharacter,
  resolveCharacterVoice,
  ttsCharCount,
  type VoiceLockCharacter,
} from '@/lib/voice-lock';
import { loadLibraryVoices } from '@/lib/voice-library';

export const maxDuration = 60;

/**
 * POST /api/tts — generate spoken audio for a line with the existing XAI_API_KEY.
 * Body: { text, voice?, voiceProfileId?, styleHint?, projectId, shotId?, characterId?, character? }
 * Charged exactly like /api/generate/speech (same speechCredits()).
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select('plan creditBalance');
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `gen-tts:${auth.userId}:${clientIp(req)}`,
    Math.max(20, plan.genImagePerHour),
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured on server' }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  const shotId = typeof body.shotId === 'string' ? body.shotId : undefined;
  const characterId = typeof body.characterId === 'string' ? body.characterId : undefined;
  const requestedVoice = typeof body.voice === 'string' ? body.voice : undefined;
  const voiceProfileId = typeof body.voiceProfileId === 'string' ? body.voiceProfileId : undefined;

  if (!text) return NextResponse.json({ error: 'text required' }, { status: 400 });
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const cast = ((access.project as { characters?: VoiceLockCharacter[] }).characters || []) as VoiceLockCharacter[];
  let character: VoiceLockCharacter | null =
    (characterId && cast.find((c) => c.id === characterId)) || null;
  if (!character && body.character && typeof body.character === 'object') {
    character = body.character as VoiceLockCharacter;
  }
  if (isNonSpeakingCharacter(character)) {
    return NextResponse.json({ error: NON_SPEAKING_MESSAGE, code: 'NON_SPEAKING_CHARACTER' }, { status: 400 });
  }

  const library = await loadLibraryVoices(auth.userId);
  const resolved = resolveCharacterVoice({
    character,
    shotOverride: requestedVoice || voiceProfileId,
    library,
  });
  const voice = resolved.voiceId || 'ara';
  const styleHint =
    (typeof body.styleHint === 'string' && body.styleHint.trim().slice(0, 300)) || resolved.styleHint || undefined;

  const spoken = text.slice(0, MAX_TTS_CHARS);
  const charCount = ttsCharCount(spoken, styleHint);
  const estimatedCostUsd = estimateTtsCostUsd(charCount);

  const credits = speechCredits();
  let chargedAmount = 0;
  try {
    await chargeCredits(auth.userId, credits, 'image_charge', {
      projectId,
      shotId,
      description: `TTS voice line (${credits} credits)`,
      metadata: { kind: 'tts', voice, charCount, estimatedCostUsd },
    });
    chargedAmount = credits;

    const { buffer, contentType } = await synthesizeSpeech({ text: spoken, voice, styleHint });
    const { audioUrl, persisted } = await persistVoiceAudio(
      buffer,
      contentType,
      `voice/${projectId}/${shotId || 'preview'}-${Date.now()}.mp3`
    );

    const refreshed = await User.findById(auth.userId).select('creditBalance');
    return NextResponse.json({
      audioUrl,
      persisted,
      voice,
      voiceSource: resolved.source,
      voiceProfileId: resolved.voiceProfileId,
      styleHint,
      charCount,
      estimatedCostUsd,
      costBasis: '$15 per 1M characters (xAI TTS)',
      creditsCharged: chargedAmount,
      creditBalance: refreshed?.creditBalance ?? null,
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: TTS generation failed',
        projectId,
        shotId,
      }).catch(() => {});
    }
    if (err instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: err.message, code: err.code, required: err.required, balance: err.balance, nextStep: err.nextStep },
        { status: 402 }
      );
    }
    return NextResponse.json({ error: 'Speech generation failed' }, { status: 500 });
  }
}
