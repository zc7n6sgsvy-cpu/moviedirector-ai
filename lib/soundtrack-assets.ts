/**
 * Compact soundtrack media storage.
 * Blob URLs stay on the project. When Blob is unavailable, WAV/MP4 bytes live in
 * SoundtrackAsset so the project document cannot exceed MongoDB's 16MB limit.
 */

import { persistBufferAsset } from '@/lib/storage';
import { isValidObjectId } from '@/lib/ids';
import SoundtrackAsset from '@/models/SoundtrackAsset';
import type { SoundtrackPlan } from '@/lib/soundtrack';

export const SOUNDTRACK_ASSET_PREFIX = 'soundtrack-asset:';

export function isSoundtrackAssetUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(SOUNDTRACK_ASSET_PREFIX) && isValidObjectId(url.slice(SOUNDTRACK_ASSET_PREFIX.length));
}

export function soundtrackAssetId(url: string): string {
  return url.slice(SOUNDTRACK_ASSET_PREFIX.length);
}

export async function storeSoundtrackBuffer(opts: {
  userId: string;
  projectId: string;
  kind: 'audio' | 'video';
  buffer: Buffer;
  filename: string;
  contentType: string;
}): Promise<string> {
  try {
    const stored = await persistBufferAsset(opts.buffer, opts.filename, opts.contentType);
    return stored.url;
  } catch {
    const asset = await SoundtrackAsset.create({
      userId: opts.userId,
      projectId: opts.projectId,
      kind: opts.kind,
      contentType: opts.contentType,
      data: opts.buffer,
    });
    return `${SOUNDTRACK_ASSET_PREFIX}${asset._id.toString()}`;
  }
}

export async function readSoundtrackAsset(url: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!isSoundtrackAssetUrl(url)) return null;
  const asset = await SoundtrackAsset.findById(soundtrackAssetId(url));
  if (!asset?.data) return null;
  return { buffer: Buffer.from(asset.data), contentType: asset.contentType };
}

export async function soundtrackAssetToDataUrl(url: string): Promise<string> {
  const asset = await readSoundtrackAsset(url);
  if (!asset) return url;
  return `data:${asset.contentType};base64,${asset.buffer.toString('base64')}`;
}

async function compactMediaUrl(
  url: string | undefined,
  opts: { userId: string; projectId: string; kind: 'audio' | 'video' }
): Promise<string | undefined> {
  if (!url) return undefined;
  if (!url.startsWith('data:')) return url;
  const comma = url.indexOf(',');
  if (comma < 0) return undefined;
  const meta = url.slice(0, comma);
  const payload = url.slice(comma + 1);
  const buffer = meta.includes(';base64') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
  const contentType = opts.kind === 'audio' ? 'audio/wav' : 'video/mp4';
  return storeSoundtrackBuffer({
    userId: opts.userId,
    projectId: opts.projectId,
    kind: opts.kind,
    buffer,
    filename: `soundtracks/${opts.projectId}/saved-${Date.now()}.${opts.kind === 'audio' ? 'wav' : 'mp4'}`,
    contentType,
  });
}

export async function compactSoundtrackPlan(
  plan: SoundtrackPlan,
  opts: { userId: string; projectId: string }
): Promise<SoundtrackPlan> {
  const compactCue = async <T extends { audioUrl?: string }>(cue: T | undefined): Promise<T | undefined> => {
    if (!cue) return cue;
    return { ...cue, audioUrl: await compactMediaUrl(cue.audioUrl, { ...opts, kind: 'audio' }) };
  };
  return {
    ...plan,
    opening: await compactCue(plan.opening),
    closing: await compactCue(plan.closing),
    trailer: await compactCue(plan.trailer),
    ending: await compactCue(plan.ending),
    mid: await Promise.all((plan.mid || []).map(async (cue) => (await compactCue(cue))!)),
    musicVideo: plan.musicVideo
      ? {
          ...plan.musicVideo,
          audioUrl: await compactMediaUrl(plan.musicVideo.audioUrl, { ...opts, kind: 'audio' }),
          exportUrl: await compactMediaUrl(plan.musicVideo.exportUrl, { ...opts, kind: 'video' }),
        }
      : undefined,
    commercialMusic: plan.commercialMusic
      ? {
          ...plan.commercialMusic,
          audioUrl: await compactMediaUrl(plan.commercialMusic.audioUrl, { ...opts, kind: 'audio' }),
          exportUrl: await compactMediaUrl(plan.commercialMusic.exportUrl, { ...opts, kind: 'video' }),
        }
      : undefined,
  };
}

async function hydrateUrl(url: string | undefined): Promise<string | undefined> {
  if (!url || !isSoundtrackAssetUrl(url)) return url;
  return soundtrackAssetToDataUrl(url);
}

export async function hydrateSoundtrackPlan(plan: SoundtrackPlan): Promise<SoundtrackPlan> {
  const hydrateCue = async <T extends { audioUrl?: string }>(cue: T | undefined): Promise<T | undefined> => {
    if (!cue) return cue;
    return { ...cue, audioUrl: await hydrateUrl(cue.audioUrl) };
  };
  return {
    ...plan,
    opening: await hydrateCue(plan.opening),
    closing: await hydrateCue(plan.closing),
    trailer: await hydrateCue(plan.trailer),
    ending: await hydrateCue(plan.ending),
    mid: await Promise.all((plan.mid || []).map(async (cue) => (await hydrateCue(cue))!)),
    musicVideo: plan.musicVideo
      ? {
          ...plan.musicVideo,
          audioUrl: await hydrateUrl(plan.musicVideo.audioUrl),
          exportUrl: await hydrateUrl(plan.musicVideo.exportUrl),
        }
      : undefined,
    commercialMusic: plan.commercialMusic
      ? {
          ...plan.commercialMusic,
          audioUrl: await hydrateUrl(plan.commercialMusic.audioUrl),
          exportUrl: await hydrateUrl(plan.commercialMusic.exportUrl),
        }
      : undefined,
  };
}
