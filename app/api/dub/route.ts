import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { chargeCredits, refundCredits, InsufficientCreditsError } from '@/lib/billing';
import { getPlan, speechCredits } from '@/lib/plans';
import { persistVoiceAudio, synthesizeSpeech, NON_SPEAKING_MESSAGE } from '@/lib/voice-tts';
import { loadLibraryVoices } from '@/lib/voice-library';
import {
  MAX_TTS_CHARS,
  attachVoiceTrack,
  estimateTtsCostUsd,
  isNonSpeakingCharacter,
  resolveCharacterVoice,
  ttsCharCount,
  type VoiceLockCharacter,
} from '@/lib/voice-lock';
import type { Shot, ShotVoiceTrack } from '@/lib/types';

export const maxDuration = 60;

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * POST /api/dub — voice-over or lip-sync dub line for one shot / character.
 * Body: { projectId, shotId, characterId?, lineId?, text, voice?, voiceProfileId?, styleHint?,
 *         mode?: 'vo' | 'dub', preserveOtherAudio?: boolean, startSec?, endSec? }
 * Resolves the character's locked voice when `voice` is omitted and returns an update
 * payload for that shot only. Visuals, other shots and other characters' tracks are preserved.
 * Charged exactly like /api/generate/speech.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const user = await User.findById(auth.userId).select('plan creditBalance');
  const plan = getPlan(user?.plan);

  const limited = await rateLimit(
    `gen-dub:${auth.userId}:${clientIp(req)}`,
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
  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  const shotId = typeof body.shotId === 'string' ? body.shotId : '';
  const characterId = typeof body.characterId === 'string' ? body.characterId : undefined;
  const lineId = typeof body.lineId === 'string' ? body.lineId.slice(0, 80) : undefined;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const requestedVoice = typeof body.voice === 'string' ? body.voice : undefined;
  const voiceProfileId = typeof body.voiceProfileId === 'string' ? body.voiceProfileId : undefined;
  const mode: 'vo' | 'dub' = body.mode === 'dub' ? 'dub' : 'vo';
  const preserveOtherAudio = body.preserveOtherAudio !== false;
  const startSec = num(body.startSec);
  const endSec = num(body.endSec);

  if (!text) return NextResponse.json({ error: 'text required' }, { status: 400 });
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });
  if (!shotId) return NextResponse.json({ error: 'shotId required' }, { status: 400 });
  if (startSec !== undefined && endSec !== undefined && endSec <= startSec) {
    return NextResponse.json({ error: 'endSec must be greater than startSec' }, { status: 400 });
  }

  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const project = access.project as { shots?: Shot[]; characters?: VoiceLockCharacter[] };
  const shots = (project.shots || []) as Shot[];
  const shot = shots.find((s) => s.id === shotId);
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 });

  const cast = (project.characters || []) as VoiceLockCharacter[];
  let character: VoiceLockCharacter | null = null;
  if (characterId) {
    character = cast.find((c) => c.id === characterId) || null;
    if (!character) return NextResponse.json({ error: 'Character not found in project' }, { status: 404 });
  } else {
    const tagged = (shot.characterIds || []).map((id) => cast.find((c) => c.id === id)).filter(Boolean) as VoiceLockCharacter[];
    character = tagged.find((c) => !isNonSpeakingCharacter(c)) || tagged[0] || null;
  }

  if (isNonSpeakingCharacter(character)) {
    return NextResponse.json(
      { error: NON_SPEAKING_MESSAGE, code: 'NON_SPEAKING_CHARACTER', characterId: character?.id },
      { status: 400 }
    );
  }

  const library = await loadLibraryVoices(auth.userId);
  const resolved = resolveCharacterVoice({
    character,
    shotOverride: requestedVoice || voiceProfileId || shot.voiceOverrideId,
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
      description: `${mode === 'dub' ? 'Dub' : 'Voice-over'} line (${credits} credits)`,
      metadata: { kind: 'dub', mode, voice, characterId: character?.id, charCount, estimatedCostUsd },
    });
    chargedAmount = credits;

    const { buffer, contentType } = await synthesizeSpeech({ text: spoken, voice, styleHint });
    const { audioUrl, persisted } = await persistVoiceAudio(
      buffer,
      contentType,
      `voice/${projectId}/${shotId}-${character?.id || 'line'}-${Date.now()}.mp3`
    );

    const track: ShotVoiceTrack = {
      id: lineId || `vt-${character?.id || 'line'}-${Date.now()}`,
      characterId: character?.id,
      text: spoken,
      audioUrl,
      voiceId: voice,
      voiceProfileId: resolved.voiceProfileId,
      mode,
      startSec,
      endSec,
      updatedAt: new Date().toISOString(),
    };
    const [updatedShot] = attachVoiceTrack([shot], shotId, track);
    const previousTracks = shot.voiceTracks || [];
    const preservedTracks = (updatedShot.voiceTracks || []).filter((t) => t.id !== track.id);

    // Persist only this shot's voice fields server-side; visuals and all other shots stay untouched.
    const projectUpdate = await Project.updateOne(
      { _id: projectId, userId: auth.userId, 'shots.id': shotId },
      {
        $set: {
          'shots.$.voiceAudioUrl': updatedShot.voiceAudioUrl,
          'shots.$.voiceTracks': updatedShot.voiceTracks,
        },
      }
    );
    const projectSaved = projectUpdate.matchedCount > 0;

    const refreshed = await User.findById(auth.userId).select('creditBalance');
    return NextResponse.json({
      audioUrl,
      persisted,
      projectSaved,
      mode,
      voice,
      voiceSource: resolved.source,
      characterId: character?.id,
      charCount,
      estimatedCostUsd,
      costBasis: '$15 per 1M characters (xAI TTS)',
      creditsCharged: chargedAmount,
      creditBalance: refreshed?.creditBalance ?? null,
      /** Apply to this shot only; nothing else in the project changes. */
      shotUpdate: {
        shotId,
        voiceAudioUrl: updatedShot.voiceAudioUrl,
        voiceTracks: updatedShot.voiceTracks,
      },
      preserved: {
        visuals: true,
        otherShots: true,
        otherCharacterTracks: preservedTracks.length,
        replacedTracks: previousTracks.length - preservedTracks.length,
        otherAudio: preserveOtherAudio,
      },
      mix: {
        mode,
        preserveOtherAudio,
        startSec,
        endSec,
        note:
          mode === 'dub' && !preserveOtherAudio
            ? 'Replace the shot audio inside the line window; keep audio outside it.'
            : 'Mix this line over the shot audio; existing audio and picture stay.',
      },
    });
  } catch (err) {
    if (chargedAmount > 0) {
      await refundCredits(auth.userId, chargedAmount, {
        description: 'Refund: dub generation failed',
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
    return NextResponse.json({ error: 'Dub generation failed' }, { status: 500 });
  }
}
