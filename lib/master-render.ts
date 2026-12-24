import { spawn } from 'child_process';
import { mkdtemp, writeFile, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Project, Shot } from '@/lib/types';
import { canvasSize, projectAspectRatio } from '@/lib/aspect-ratio';
import { scenesForEpisode, shotsForEpisode } from '@/lib/episode-hierarchy';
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
import type { SoundtrackPlan } from '@/lib/soundtrack';
import {
  buildTimeline,
  mixSoundtrackIntoMaster,
  placeSoundtrackCues,
  probeDurationSec,
} from '@/lib/soundtrack-mix';

export type MasterSegment = {
  id: string;
  kind: 'opener' | 'program' | 'commercial' | 'credits' | 'still';
  title: string;
  videoUrl?: string;
  imageUrl?: string;
  audioUrl?: string;
  durationSec: number;
  /** Source shot id (program / still segments) for soundtrack cue targeting. */
  shotId?: string;
  /** Episode-order shot number (1-based) for soundtrack cue targeting. */
  shotNumber?: number;
  /** True when the segment carries dialogue / a voice line (music ducks here). */
  hasDialogue?: boolean;
};

export type MasterEpisodePlan = {
  /** Optional soundtrack (opening / mid-episode / ending credits). Absent = unchanged render. */
  soundtrack?: SoundtrackPlan;
  episodeId?: string;
  title: string;
  aspectRatio: '16:9' | '9:16';
  width: number;
  height: number;
  segments: MasterSegment[];
  loudness: { i: number; tp: number; lra: number };
};

export type MasterMediaLoader = (url: string, dest: string) => Promise<void>;

export type MasterRenderOptions = {
  /** Test-only local resolver. Production downloads still require https URLs. */
  fetchMedia?: MasterMediaLoader;
};

const UNIFORM_VIDEO_ARGS = [
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-r',
  '24',
  '-video_track_timescale',
  '24000',
];

const UNIFORM_AUDIO_ARGS = ['-c:a', 'aac', '-ar', '48000', '-ac', '2'];

export function orderedEpisodeShots(project: Project, episodeId?: string | null): Shot[] {
  const shots = (episodeId ? shotsForEpisode(project, episodeId) : project.shots || []).slice();
  const scenes = (episodeId ? scenesForEpisode(project, episodeId) : project.scenes || [])
    .slice()
    .sort((a, b) => (a.number || 0) - (b.number || 0));
  const sceneRank = new Map(scenes.map((scene, index) => [scene.id, index]));
  return shots.sort((a, b) => {
    const rankA = a.sceneId && sceneRank.has(a.sceneId) ? sceneRank.get(a.sceneId)! : scenes.length;
    const rankB = b.sceneId && sceneRank.has(b.sceneId) ? sceneRank.get(b.sceneId)! : scenes.length;
    if (rankA !== rankB) return rankA - rankB;
    return (a.number || 0) - (b.number || 0);
  });
}

export function buildMasterEpisodePlan(opts: {
  project: Project;
  episodeId?: string | null;
  commercials?: CommercialSpot[];
  includeOpener?: boolean;
  includeCredits?: boolean;
  creditsDurationSec?: number;
  crew?: Array<{ name: string; role: string }>;
  /** Override the project's saved soundtrack for this render. */
  soundtrack?: SoundtrackPlan;
}): MasterEpisodePlan {
  const aspectRatio = projectAspectRatio(opts.project);
  const { width, height } = canvasSize(aspectRatio);
  const episode = (opts.project.episodes || []).find((row) => row.id === opts.episodeId);
  const shots = orderedEpisodeShots(opts.project, opts.episodeId);

  const playlist = buildWatchPlaylist({
    title: episode?.title || opts.project.title,
    shots: shots.map((shot, index) => ({
      id: shot.id,
      number: index + 1,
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

  const shotOrder = new Map(shots.map((shot, index) => [shot.id, index + 1]));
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
      shotId: shot?.id,
      shotNumber: shot ? shotOrder.get(shot.id) : undefined,
      hasDialogue: Boolean(
        shot &&
          (shot.voiceAudioUrl ||
            (shot.voiceTracks || []).some((track) => track.audioUrl) ||
            (shot.dialogue && shot.dialogue.trim()) ||
            (shot.voiceoverScript && shot.voiceoverScript.trim()))
      ),
    });
  }

  if (opts.includeCredits) {
    const crewLine = (opts.crew || [])
      .map((row) => `${row.role}: ${row.name}`)
      .join('  ·  ');
    const creditsDuration = Number(opts.creditsDurationSec);
    segments.push({
      id: 'credits',
      kind: 'credits',
      title: crewLine || `Directed with MovieDirector.ai · ${opts.project.title}`,
      durationSec: Number.isFinite(creditsDuration) && creditsDuration > 0 ? creditsDuration : 5,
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
    soundtrack: opts.soundtrack ?? opts.project.soundtrack,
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

function runFfprobe(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => {
      out += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      err += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(err.slice(-400) || `ffprobe exited ${code}`));
    });
  });
}

export async function mediaHasAudioStream(filePath: string): Promise<boolean> {
  try {
    const out = await runFfprobe([
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      filePath,
    ]);
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

async function downloadHttps(url: string, dest: string) {
  if (!isHttpsUrl(url)) throw new Error('Master render refused a non-https media URL');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

function resolveMediaLoader(fetchMedia?: MasterMediaLoader): MasterMediaLoader {
  return fetchMedia || downloadHttps;
}

function escapeDrawtext(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function canvasScaleFilter(plan: MasterEpisodePlan): string {
  return `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease,pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2,fps=24,format=yuv420p`;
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
    `drawtext=text='${escapeDrawtext(title).slice(0, 80)}':fontcolor=white:fontsize=42:x=(w-text_w)/2:y=(h-text_h)/2,fps=24,format=yuv420p`,
    ...UNIFORM_VIDEO_ARGS,
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    out,
  ]);
  return out;
}

async function normalizeClip(
  workDir: string,
  index: number,
  plan: MasterEpisodePlan,
  segment: MasterSegment,
  fetchMedia: MasterMediaLoader
): Promise<string> {
  const out = path.join(workDir, `norm_${index}.mp4`);
  const scale = canvasScaleFilter(plan);
  if (segment.videoUrl) {
    const src = path.join(workDir, `src_${index}.mp4`);
    await fetchMedia(segment.videoUrl, src);
    const hasAudio = await mediaHasAudioStream(src);
    if (hasAudio) {
      const audioFilter = `loudnorm=I=${plan.loudness.i}:TP=${plan.loudness.tp}:LRA=${plan.loudness.lra}`;
      await runFfmpeg([
        '-y',
        '-i',
        src,
        '-vf',
        scale,
        '-af',
        audioFilter,
        ...UNIFORM_VIDEO_ARGS,
        ...UNIFORM_AUDIO_ARGS,
        out,
      ]);
    } else {
      await runFfmpeg([
        '-y',
        '-i',
        src,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-vf',
        scale,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        ...UNIFORM_VIDEO_ARGS,
        ...UNIFORM_AUDIO_ARGS,
        '-shortest',
        out,
      ]);
    }
    return mixSegmentVoice(workDir, index, out, segment, fetchMedia);
  }
  if (segment.imageUrl) {
    const src = path.join(workDir, `still_${index}.img`);
    await fetchMedia(segment.imageUrl, src);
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
      ...UNIFORM_VIDEO_ARGS,
      ...UNIFORM_AUDIO_ARGS,
      '-shortest',
      out,
    ]);
    return mixSegmentVoice(workDir, index, out, segment, fetchMedia);
  }
  return renderTitleCard(workDir, index, plan, segment.title, segment.durationSec);
}

async function loadVoiceTrack(url: string, dest: string, fetchMedia: MasterMediaLoader) {
  if (url.startsWith('data:audio/')) {
    const comma = url.indexOf(',');
    if (comma < 0) throw new Error('Invalid inline voice audio');
    const meta = url.slice(0, comma);
    const data = url.slice(comma + 1);
    await writeFile(dest, meta.includes(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)));
    return;
  }
  await fetchMedia(url, dest);
}

/**
 * Mix a shot's generated voice line (shot.voiceAudioUrl) over the normalized clip audio
 * so studio voice / dubs are audible in the exported episode. Picture is stream-copied.
 * If the voice track can't be loaded, the clip is kept as-is.
 */
async function mixSegmentVoice(
  workDir: string,
  index: number,
  normalized: string,
  segment: MasterSegment,
  fetchMedia: MasterMediaLoader
): Promise<string> {
  if (!segment.audioUrl) return normalized;
  const voice = path.join(workDir, `vo_${index}.audio`);
  try {
    await loadVoiceTrack(segment.audioUrl, voice, fetchMedia);
    const mixed = path.join(workDir, `norm_vo_${index}.mp4`);
    await runFfmpeg([
      '-y',
      '-i',
      normalized,
      '-i',
      voice,
      '-filter_complex',
      '[0:a]aresample=48000,aformat=channel_layouts=stereo[base];[1:a]aresample=48000,aformat=channel_layouts=stereo[vo];[base][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]',
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      ...UNIFORM_AUDIO_ARGS,
      mixed,
    ]);
    return mixed;
  } catch (err) {
    console.warn(
      'Voice line mix skipped; finishing the clip without the generated voice.',
      err instanceof Error ? err.message : err
    );
    return normalized;
  }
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
  fetchMedia?: MasterMediaLoader;
}): Promise<{ outputPath: string; snapshot: BrandWatermarkSnapshot }> {
  const settings = normalizeBrandWatermark(opts.settings);
  const skipped = { outputPath: opts.inputPath, snapshot: watermarkSnapshot(settings, false) };
  if (!shouldApplyBrandWatermark(settings, opts.override) || !settings.imageUrl) {
    return skipped;
  }

  const watermarkPath = path.join(opts.workDir, 'brand-watermark');
  const markedPath = path.join(opts.workDir, 'master-watermarked.mp4');
  const fetchMedia = resolveMediaLoader(opts.fetchMedia);
  try {
    await fetchMedia(settings.imageUrl, watermarkPath);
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
  watermark?: { settings?: BrandWatermarkSettings | null; override?: BrandWatermarkOverride },
  options?: MasterRenderOptions
): Promise<MasterRenderResult> {
  if (!planHasProgramMedia(plan)) {
    throw new Error('Need at least one episode shot with a frame or clip before rendering.');
  }
  const fetchMedia = resolveMediaLoader(options?.fetchMedia);
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'md-master-'));
  try {
    const parts: string[] = [];
    for (let i = 0; i < plan.segments.length; i++) {
      const segment = plan.segments[i];
      if (segment.kind === 'opener' || segment.kind === 'credits') {
        parts.push(await renderTitleCard(workDir, i, plan, segment.title, segment.durationSec));
      } else {
        parts.push(await normalizeClip(workDir, i, plan, segment, fetchMedia));
      }
    }
    const listPath = path.join(workDir, 'concat.txt');
    await writeFile(listPath, parts.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n'));
    const outputPath = path.join(workDir, 'master.mp4');
    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath]);
    let scoredPath = outputPath;
    if (plan.soundtrack) {
      try {
        const durations: number[] = [];
        for (const part of parts) durations.push(await probeDurationSec(part));
        const windows = buildTimeline(plan.segments, durations);
        const placed = placeSoundtrackCues(plan.soundtrack, windows);
        scoredPath = await mixSoundtrackIntoMaster({ workDir, masterPath: outputPath, placed, fetchMedia });
      } catch (err) {
        console.warn(
          'Soundtrack mix skipped; finishing the episode render without music.',
          err instanceof Error ? err.message : err
        );
        scoredPath = outputPath;
      }
    }
    const marked = await applyBrandWatermarkToFile({
      workDir,
      inputPath: scoredPath,
      plan,
      settings: watermark?.settings,
      override: watermark?.override,
      fetchMedia: options?.fetchMedia,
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
