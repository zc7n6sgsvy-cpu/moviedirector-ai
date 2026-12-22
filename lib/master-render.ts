import { spawn } from 'child_process';
import { mkdtemp, writeFile, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Project, Shot } from '@/lib/types';
import { canvasSize, projectAspectRatio } from '@/lib/aspect-ratio';
import { shotsForEpisode } from '@/lib/episode-hierarchy';
import { buildWatchPlaylist, type CommercialSpot } from '@/lib/commercials';
import { isHttpsUrl } from '@/lib/safe-url';
import {
  buildBrandWatermarkFfmpegArgs,
  normalizeBrandWatermark,
  shouldApplyBrandWatermark,
  watermarkSnapshot,
  type BrandWatermarkOverride,
  type BrandWatermarkSettings,
  type BrandWatermarkSnapshot,
} from '@/lib/brand-watermark';

export type MasterSegment = {
  id: string;
  kind: 'opener' | 'program' | 'commercial' | 'credits' | 'still';
  title: string;
  videoUrl?: string;
  imageUrl?: string;
  audioUrl?: string;
  durationSec: number;
};

export type MasterEpisodePlan = {
  episodeId?: string;
  title: string;
  aspectRatio: '16:9' | '9:16';
  width: number;
  height: number;
  segments: MasterSegment[];
  loudness: { i: number; tp: number; lra: number };
};

export function buildMasterEpisodePlan(opts: {
  project: Project;
  episodeId?: string | null;
  commercials?: CommercialSpot[];
  includeOpener?: boolean;
  includeCredits?: boolean;
  crew?: Array<{ name: string; role: string }>;
}): MasterEpisodePlan {
  const aspectRatio = projectAspectRatio(opts.project);
  const { width, height } = canvasSize(aspectRatio);
  const episode = (opts.project.episodes || []).find((row) => row.id === opts.episodeId);
  const shots = (opts.episodeId ? shotsForEpisode(opts.project, opts.episodeId) : opts.project.shots || [])
    .slice()
    .sort((a, b) => (a.number || 0) - (b.number || 0));

  const playlist = buildWatchPlaylist({
    title: episode?.title || opts.project.title,
    shots: shots.map((shot) => ({
      id: shot.id,
      number: shot.number,
      description: shot.description,
      duration: shot.duration,
      videoUrl: shot.videoUrl,
      imageUrl: shot.imageUrl,
      sceneId: shot.sceneId,
    })),
    breaks: opts.project.commercialBreaks,
    commercials: opts.commercials || [],
  });

  const segments: MasterSegment[] = [];
  if (opts.includeOpener !== false) {
    segments.push({
      id: 'opener',
      kind: 'opener',
      title: episode?.title || opts.project.title,
      durationSec: 3,
    });
  }

  for (const clip of playlist) {
    const shot = shots.find((row) => row.id === clip.shotId);
    segments.push({
      id: clip.id,
      kind: clip.kind === 'commercial' ? 'commercial' : clip.videoUrl ? 'program' : 'still',
      title: clip.title,
      videoUrl: clip.videoUrl,
      imageUrl: clip.imageUrl,
      audioUrl: shot?.voiceAudioUrl,
      durationSec: clip.durationSec || shot?.duration || 5,
    });
  }

  if (opts.includeCredits) {
    const crewLine = (opts.crew || [])
      .map((row) => `${row.role}: ${row.name}`)
      .join('  ·  ');
    segments.push({
      id: 'credits',
      kind: 'credits',
      title: crewLine || `Directed with MovieDirector.ai · ${opts.project.title}`,
      durationSec: 5,
    });
  }

  return {
    episodeId: opts.episodeId || undefined,
    title: episode?.title || opts.project.title,
    aspectRatio,
    width,
    height,
    segments: segments.filter((segment) =>
      segment.kind === 'opener' ||
      segment.kind === 'credits' ||
      Boolean(segment.videoUrl || segment.imageUrl)
    ),
    loudness: { i: -16, tp: -1.5, lra: 11 },
  };
}

export function planHasProgramMedia(plan: MasterEpisodePlan): boolean {
  return plan.segments.some((segment) => segment.kind === 'program' || segment.kind === 'still');
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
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

async function downloadHttps(url: string, dest: string) {
  if (!isHttpsUrl(url)) throw new Error('Master render refused a non-https media URL');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

function escapeDrawtext(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

async function renderTitleCard(
  workDir: string,
  index: number,
  plan: MasterEpisodePlan,
  title: string,
  durationSec: number
): Promise<string> {
  const out = path.join(workDir, `card_${index}.mp4`);
  await runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=black:s=${plan.width}x${plan.height}:d=${durationSec}:r=24`,
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=48000:cl=stereo:d=${durationSec}`,
    '-vf',
    `drawtext=text='${escapeDrawtext(title).slice(0, 80)}':fontcolor=white:fontsize=42:x=(w-text_w)/2:y=(h-text_h)/2`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    out,
  ]);
  return out;
}

async function normalizeClip(
  workDir: string,
  index: number,
  plan: MasterEpisodePlan,
  segment: MasterSegment
): Promise<string> {
  const out = path.join(workDir, `norm_${index}.mp4`);
  const scale = `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease,pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2,fps=24,format=yuv420p`;
  if (segment.videoUrl) {
    const src = path.join(workDir, `src_${index}.mp4`);
    await downloadHttps(segment.videoUrl, src);
    const audioFilter = `loudnorm=I=${plan.loudness.i}:TP=${plan.loudness.tp}:LRA=${plan.loudness.lra}`;
    await runFfmpeg([
      '-y',
      '-i',
      src,
      '-vf',
      scale,
      '-af',
      audioFilter,
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-ar',
      '48000',
      '-ac',
      '2',
      out,
    ]);
    return out;
  }
  if (segment.imageUrl) {
    const src = path.join(workDir, `still_${index}.jpg`);
    await downloadHttps(segment.imageUrl, src);
    await runFfmpeg([
      '-y',
      '-loop',
      '1',
      '-i',
      src,
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=48000:cl=stereo:d=${segment.durationSec}`,
      '-vf',
      scale,
      '-t',
      String(segment.durationSec),
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-shortest',
      out,
    ]);
    return out;
  }
  return renderTitleCard(workDir, index, plan, segment.title, segment.durationSec);
}

export type MasterRenderResult = {
  buffer: Buffer;
  watermark: BrandWatermarkSnapshot;
};

export async function applyBrandWatermarkToFile(opts: {
  workDir: string;
  inputPath: string;
  plan: MasterEpisodePlan;
  settings?: BrandWatermarkSettings | null;
  override?: BrandWatermarkOverride;
}): Promise<{ outputPath: string; snapshot: BrandWatermarkSnapshot }> {
  const settings = normalizeBrandWatermark(opts.settings);
  const skipped = { outputPath: opts.inputPath, snapshot: watermarkSnapshot(settings, false) };
  if (!shouldApplyBrandWatermark(settings, opts.override) || !settings.imageUrl) {
    return skipped;
  }

  const watermarkPath = path.join(opts.workDir, 'brand-watermark');
  const markedPath = path.join(opts.workDir, 'master-watermarked.mp4');
  try {
    await downloadHttps(settings.imageUrl, watermarkPath);
    const args = buildBrandWatermarkFfmpegArgs({
      inputPath: opts.inputPath,
      watermarkPath,
      outputPath: markedPath,
      videoWidth: opts.plan.width,
      videoHeight: opts.plan.height,
      settings,
      override: opts.override,
    });
    if (!args) return skipped;
    await runFfmpeg(args);
    return { outputPath: markedPath, snapshot: watermarkSnapshot(settings, true) };
  } catch (err) {
    console.warn(
      'Brand watermark overlay skipped; finishing the episode render without the mark.',
      err instanceof Error ? err.message : err
    );
    return skipped;
  }
}

export async function renderMasterEpisodeFile(
  plan: MasterEpisodePlan,
  watermark?: { settings?: BrandWatermarkSettings | null; override?: BrandWatermarkOverride }
): Promise<MasterRenderResult> {
  if (!planHasProgramMedia(plan)) {
    throw new Error('Need at least one episode shot with a frame or clip before rendering.');
  }
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'md-master-'));
  try {
    const parts: string[] = [];
    for (let i = 0; i < plan.segments.length; i++) {
      const segment = plan.segments[i];
      if (segment.kind === 'opener' || segment.kind === 'credits') {
        parts.push(await renderTitleCard(workDir, i, plan, segment.title, segment.durationSec));
      } else {
        parts.push(await normalizeClip(workDir, i, plan, segment));
      }
    }
    const listPath = path.join(workDir, 'concat.txt');
    await writeFile(listPath, parts.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n'));
    const outputPath = path.join(workDir, 'master.mp4');
    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath]);
    const marked = await applyBrandWatermarkToFile({
      workDir,
      inputPath: outputPath,
      plan,
      settings: watermark?.settings,
      override: watermark?.override,
    });
    return { buffer: await readFile(/*turbopackIgnore: true*/ marked.outputPath), watermark: marked.snapshot };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function ffmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

export function masterUrlForEpisode(project: Project, episodeId?: string | null): string | undefined {
  const rows = project.masterRenders || [];
  const match = episodeId
    ? rows.find((row) => row.episodeId === episodeId)
    : rows.find((row) => !row.episodeId) || rows[0];
  return match?.url;
}

export function upsertMasterRender(
  project: Project,
  entry: {
    episodeId?: string;
    url: string;
    renderedAt: string;
    aspectRatio: string;
    watermarkApplied?: boolean;
    watermarkPosition?: string;
    watermarkImageUrl?: string;
  }
): Project {
  const rest = (project.masterRenders || []).filter((row) => (row.episodeId || '') !== (entry.episodeId || ''));
  return { ...project, masterRenders: [...rest, entry] };
}
