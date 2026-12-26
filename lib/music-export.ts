/**
 * Pair generated instrumental music with picture and export one MP4.
 * Used for music videos, commercial ads, and sponsor-mention overlays.
 */

import { spawn } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { ffmpegBinary, ffmpegSupportsDrawtext } from '@/lib/editor/ffmpeg-runtime';
import { composeInstrumental } from '@/lib/custom-music-render';
import { parseMusicDescription, type CustomMusicBrief, type MusicRole } from '@/lib/custom-music';

export type MusicExportLoader = (url: string, dest: string) => Promise<void>;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ ffmpegBinary(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (chunk) => {
      err += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.slice(-800) || `ffmpeg exited ${code}`));
    });
  });
}

async function loadAsset(url: string, dest: string, fetchMedia?: MusicExportLoader) {
  if (url.startsWith('soundtrack-asset:')) {
    const { readSoundtrackAsset } = await import('@/lib/soundtrack-assets');
    const asset = await readSoundtrackAsset(url);
    if (!asset) throw new Error('Soundtrack asset is missing');
    await writeFile(dest, asset.buffer);
    return;
  }
  if (url.startsWith('data:audio/') || url.startsWith('data:video/')) {
    const comma = url.indexOf(',');
    if (comma < 0) throw new Error('Invalid inline media');
    const meta = url.slice(0, comma);
    const data = url.slice(comma + 1);
    await writeFile(dest, meta.includes(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)));
    return;
  }
  if (!fetchMedia) throw new Error('Media loader required');
  await fetchMedia(url, dest);
}

function escapeDrawtext(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export async function muxMusicOntoVideo(opts: {
  videoPath: string;
  audioPath: string;
  outputPath: string;
  durationSec?: number;
  sponsorMention?: string;
}): Promise<void> {
  const mention = opts.sponsorMention?.trim();
  const useDrawtext = mention ? await ffmpegSupportsDrawtext() : false;
  const vf = mention && useDrawtext
    ? `drawtext=text='${escapeDrawtext(mention).slice(0, 80)}':fontcolor=white:fontsize=28:x=(w-text_w)/2:y=h-text_h-48:box=1:boxcolor=black@0.45`
    : undefined;
  const args = ['-y', '-i', opts.videoPath, '-i', opts.audioPath];
  if (vf) args.push('-vf', vf);
  args.push(
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-shortest'
  );
  if (opts.durationSec && opts.durationSec > 0) args.push('-t', String(opts.durationSec));
  args.push(opts.outputPath);
  await runFfmpeg(args);
}

export async function applySponsorMentionsToFile(opts: {
  inputPath: string;
  outputPath: string;
  mentions: Array<{ text: string; start: number; end: number }>;
}): Promise<string> {
  const mentions = opts.mentions.filter((row) => row.text.trim() && row.end > row.start);
  if (!mentions.length) return opts.inputPath;
  if (!(await ffmpegSupportsDrawtext())) return opts.inputPath;
  const filters = mentions
    .map((row) => {
      const text = escapeDrawtext(row.text).slice(0, 80);
      return `drawtext=text='${text}':fontcolor=white:fontsize=26:x=(w-text_w)/2:y=h-text_h-42:box=1:boxcolor=black@0.5:enable='between(t,${row.start.toFixed(2)},${row.end.toFixed(2)})'`;
    })
    .join(',');
  await runFfmpeg([
    '-y',
    '-i',
    opts.inputPath,
    '-vf',
    filters,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    opts.outputPath,
  ]);
  return opts.outputPath;
}

export async function exportMusicVideoFile(opts: {
  videoUrl: string;
  audioUrl?: string;
  brief?: CustomMusicBrief;
  description?: string;
  durationSec?: number;
  sponsorMention?: string;
  fetchMedia: MusicExportLoader;
}): Promise<Buffer> {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'md-mv-'));
  try {
    const videoPath = path.join(workDir, 'picture.mp4');
    const audioPath = path.join(workDir, 'theme.wav');
    const outputPath = path.join(workDir, 'music-video.mp4');
    await loadAsset(opts.videoUrl, videoPath, opts.fetchMedia);
    if (opts.audioUrl) {
      await loadAsset(opts.audioUrl, audioPath, opts.fetchMedia);
    } else {
      const brief = opts.brief || parseMusicDescription(opts.description || 'music video theme', 'music-video', { durationSec: opts.durationSec });
      await writeFile(audioPath, composeInstrumental(brief));
    }
    await muxMusicOntoVideo({
      videoPath,
      audioPath,
      outputPath,
      durationSec: opts.durationSec,
      sponsorMention: opts.sponsorMention,
    });
    return await readFile(outputPath);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function commercialToneDescription(tone: 'upbeat' | 'emotional' | 'premium', extra = ''): string {
  if (tone === 'emotional') return `emotional commercial underscore, heartfelt piano. ${extra}`.trim();
  if (tone === 'premium') return `premium elegant commercial music, polished piano. ${extra}`.trim();
  return `upbeat commercial music, bright pulse. ${extra}`.trim();
}

export function briefForRole(role: MusicRole, description: string, durationSec?: number): CustomMusicBrief {
  return parseMusicDescription(description, role, durationSec ? { durationSec } : undefined);
}
