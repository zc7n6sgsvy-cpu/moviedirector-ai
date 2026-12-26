import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { verifyProjectAccess } from '@/lib/project-auth';
import { persistBufferAsset } from '@/lib/storage';
import { isHttpsUrl } from '@/lib/safe-url';
import { writeFile } from 'fs/promises';
import { normalizeSoundtrackPlan } from '@/lib/soundtrack';
import { commercialToneDescription, exportMusicVideoFile } from '@/lib/music-export';
import { parseMusicDescription } from '@/lib/custom-music';
import { composeInstrumental } from '@/lib/custom-music-render';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

async function downloadHttps(url: string, dest: string) {
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    if (comma < 0) throw new Error('Invalid inline media');
    const meta = url.slice(0, comma);
    const data = url.slice(comma + 1);
    await writeFile(dest, meta.includes(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)));
    return;
  }
  if (!isHttpsUrl(url)) throw new Error('Export refused a non-https media URL');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

async function storeMp4(projectId: string, kind: string, buffer: Buffer): Promise<string> {
  try {
    const stored = await persistBufferAsset(buffer, `exports/${projectId}/${kind}-${Date.now()}.mp4`, 'video/mp4');
    return stored.url;
  } catch {
    return `data:video/mp4;base64,${buffer.toString('base64')}`;
  }
}

/**
 * POST /api/soundtrack/export
 * Export a music video or commercial ad as one MP4 (picture + generated instrumental).
 * Body: { projectId, kind: 'music-video' | 'commercial', videoUrl?, sponsorMention? }
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId : '';
  const kind = body.kind === 'commercial' ? 'commercial' : body.kind === 'music-video' ? 'music-video' : '';
  if (!kind) return NextResponse.json({ error: 'kind must be music-video or commercial' }, { status: 400 });

  await dbConnect();
  const access = await verifyProjectAccess(auth.userId, projectId);
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

  const plan = normalizeSoundtrackPlan(access.project.get('soundtrack'));
  const videoUrl =
    (typeof body.videoUrl === 'string' && body.videoUrl) ||
    (kind === 'music-video' ? plan.musicVideo?.videoUrl : plan.commercialMusic?.videoUrl) ||
    '';
  if (!videoUrl) return NextResponse.json({ error: 'videoUrl required to export picture with music' }, { status: 400 });

  const sponsorMention =
    (typeof body.sponsorMention === 'string' && body.sponsorMention.trim()) ||
    (kind === 'music-video' ? plan.musicVideo?.sponsorMention : plan.commercialMusic?.sponsorMention);

  let audioUrl = kind === 'music-video' ? plan.musicVideo?.audioUrl : plan.commercialMusic?.audioUrl;
  if (!audioUrl) {
    const description =
      kind === 'commercial'
        ? commercialToneDescription(plan.commercialMusic?.tone || 'upbeat', plan.commercialMusic?.description || '')
        : plan.musicVideo?.description || 'music video theme';
    const brief = parseMusicDescription(description, kind === 'commercial' ? 'commercial' : 'music-video');
    const wav = composeInstrumental(brief);
    audioUrl = `data:audio/wav;base64,${wav.toString('base64')}`;
  }

  const buffer = await exportMusicVideoFile({
    videoUrl,
    audioUrl,
    sponsorMention,
    fetchMedia: downloadHttps,
  });
  const exportUrl = await storeMp4(projectId, kind, buffer);
  const next = normalizeSoundtrackPlan({
    ...plan,
    ...(kind === 'music-video'
      ? { musicVideo: { ...(plan.musicVideo || {}), videoUrl, audioUrl, exportUrl, sponsorMention } }
      : { commercialMusic: { ...(plan.commercialMusic || {}), videoUrl, audioUrl, exportUrl, sponsorMention } }),
  });
  access.project.set('soundtrack', next);
  access.project.markModified('soundtrack');
  await access.project.save();

  return NextResponse.json({
    ok: true,
    kind,
    exportUrl,
    vocals: false,
    soundtrack: next,
    message: 'Exported picture with a local instrumental. Sung vocals are not produced.',
  });
}
