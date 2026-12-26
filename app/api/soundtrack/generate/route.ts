import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { verifyProjectAccess } from '@/lib/project-auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  briefFromUnknown,
  isMusicRole,
  parseMusicDescription,
  type MusicRole,
} from '@/lib/custom-music';
import { composeInstrumental } from '@/lib/custom-music-render';
import {
  makeSlotCue,
  normalizeSoundtrackPlan,
  type SoundtrackCue,
  type SoundtrackPlan,
} from '@/lib/soundtrack';
import { hydrateSoundtrackPlan, storeSoundtrackBuffer } from '@/lib/soundtrack-assets';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function keepCueSettings(existing: SoundtrackCue | undefined, cue: SoundtrackCue): SoundtrackCue {
  if (!existing) return cue;
  return {
    ...cue,
    id: existing.id || cue.id,
    enabled: existing.enabled,
    intensity: existing.intensity,
    duckUnderDialogue: existing.duckUnderDialogue,
    presetId: existing.presetId || cue.presetId,
    sponsorMention: existing.sponsorMention || cue.sponsorMention,
    volume: existing.volume,
    fadeInSec: existing.fadeInSec,
    fadeOutSec: existing.fadeOutSec,
  };
}

function applyGeneratedCue(plan: SoundtrackPlan, role: MusicRole, cue: SoundtrackCue, shotId?: string): SoundtrackPlan {
  if (role === 'opening') return { ...plan, opening: keepCueSettings(plan.opening, cue) };
  if (role === 'closing') return { ...plan, closing: keepCueSettings(plan.closing, { ...cue, slot: 'closing' }) };
  if (role === 'trailer') return { ...plan, trailer: keepCueSettings(plan.trailer, cue) };
  if (role === 'ending') return { ...plan, ending: keepCueSettings(plan.ending, cue) };
  if (role === 'music-video') {
    return {
      ...plan,
      musicVideo: {
        ...(plan.musicVideo || {}),
        audioUrl: cue.audioUrl,
        description: cue.description,
        brief: cue.brief,
        durationSec: cue.durationSec,
      },
    };
  }
  if (role === 'commercial') {
    return {
      ...plan,
      commercialMusic: {
        ...(plan.commercialMusic || {}),
        audioUrl: cue.audioUrl,
        description: cue.description,
        brief: cue.brief,
        durationSec: cue.durationSec,
      },
    };
  }
  const mid = [...(plan.mid || [])];
  if (shotId) {
    const index = mid.findIndex((row) => row.shotId === shotId);
    if (index >= 0) mid[index] = { ...keepCueSettings(mid[index], cue), id: mid[index].id, shotId, slot: 'mid' };
    else mid.push({ ...cue, shotId, slot: 'mid' });
    return { ...plan, mid };
  }
  if (!mid.length) {
    mid.push({ ...cue, slot: 'mid', startShotNumber: 1, loop: true });
    return { ...plan, mid };
  }
  return {
    ...plan,
    mid: mid.map((row) => ({
      ...row,
      audioUrl: cue.audioUrl,
      description: cue.description,
      brief: cue.brief,
      source: 'custom',
      generatedAt: cue.generatedAt,
      vocals: false,
      enabled: row.enabled,
    })),
  };
}

/**
 * POST /api/soundtrack/generate
 * Compose a local instrumental for opening, trailer, episode, or ending music.
 * No paid music vendor. Output is instrumental; sung vocals are not produced.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`soundtrack-generate:${auth.userId}:${clientIp(req)}`, 20, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  if (!isMusicRole(body.role)) {
    return NextResponse.json({ error: 'role must be opening, closing, trailer, mid, ending, music-video, or commercial' }, { status: 400 });
  }
  const role = body.role;
  const tone = body.tone === 'emotional' || body.tone === 'premium' || body.tone === 'upbeat' ? body.tone : undefined;
  const description =
    role === 'commercial' && tone
      ? `${tone} commercial music. ${typeof body.description === 'string' ? body.description : ''}`.trim()
      : body.description;
  const brief = parseMusicDescription(description, role, briefFromUnknown({ ...body, description }, role));

  await dbConnect();
  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const wav = composeInstrumental(brief);
  const audioUrl = await storeSoundtrackBuffer({
    userId: auth.userId,
    projectId,
    kind: 'audio',
    buffer: wav,
    filename: `soundtracks/${projectId}/${role}-${Date.now()}.wav`,
    contentType: 'audio/wav',
  });
  const plan = normalizeSoundtrackPlan(access.project.get('soundtrack'));
  const slotRole = role === 'music-video' || role === 'commercial' ? 'opening' : role;
  const base =
    role === 'mid'
      ? {
          id: typeof body.shotId === 'string' && body.shotId.trim() ? `mid-${body.shotId.trim()}` : 'mid-theme',
          slot: 'mid' as const,
          enabled: true,
          presetId: 'emotional-slice-of-life' as const,
          intensity: brief.energy,
          duckUnderDialogue: true,
        }
      : makeSlotCue(slotRole === 'trailer' ? 'trailer' : slotRole === 'ending' ? 'ending' : slotRole === 'closing' ? 'closing' : 'opening');

  const cue: SoundtrackCue = {
    ...base,
    enabled: true,
    audioUrl,
    description: brief.description,
    brief,
    source: 'custom',
    generatedAt: new Date().toISOString(),
    vocals: false,
    durationSec: brief.durationSec,
    intensity: brief.energy,
  };

  const next = applyGeneratedCue(plan, role, cue, typeof body.shotId === 'string' ? body.shotId : undefined);
  access.project.set('soundtrack', next);
  access.project.markModified('soundtrack');
  await access.project.save();
  const hydrated = await hydrateSoundtrackPlan(next);

  return NextResponse.json({
    ok: true,
    role,
    cue: { ...cue, audioUrl: hydrated.opening?.audioUrl && role === 'opening' ? hydrated.opening.audioUrl : cue.audioUrl },
    soundtrack: hydrated,
    audioUrl: role === 'opening'
      ? hydrated.opening?.audioUrl
      : role === 'closing'
        ? hydrated.closing?.audioUrl
        : role === 'trailer'
          ? hydrated.trailer?.audioUrl
          : role === 'ending'
            ? hydrated.ending?.audioUrl
            : role === 'music-video'
              ? hydrated.musicVideo?.audioUrl
              : role === 'commercial'
                ? hydrated.commercialMusic?.audioUrl
                : hydrated.mid.find((row) => row.audioUrl)?.audioUrl || cue.audioUrl,
    vocals: false,
    instrumental: true,
    message: 'Custom instrumental generated locally. This theme has no sung vocal.',
  });
}
