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
import { makeSlotCue, normalizeSoundtrackPlan, type SoundtrackPlan } from '@/lib/soundtrack';
import {
  buildTimeline,
  mixSoundtrackIntoMaster,
  placeSoundtrackCues,
  probeDurationSec,
} from '@/lib/soundtrack-mix';
import {
  lockedCastForOpening,
  openingSequenceDurationSec,
  renderOpeningSequence,
  type OpeningCastMember,
} from '@/lib/episode-opening';
import { applySponsorMentionsToFile } from '@/lib/music-export';
import {
  ffmpegBinary,
  ffmpegSupportsDrawtext,
  mediaHasAudioStream as probeMediaHasAudioStream,
} from '@/lib/editor/ffmpeg-runtime';

export type MasterSegment = {
  id: string;
  kind: 'opener' | 'closing' | 'program' | 'commercial' | 'credits' | 'still';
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
  /** Locked-cast cards baked into the opening sequence. */
  cast?: OpeningCastMember[];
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
  openingCast?: OpeningCastMember[];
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
  includeClosing?: boolean;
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
  const openingCast = lockedCastForOpening(opts.project);
  if (opts.includeOpener !== false) {
    segments.push({
      id: 'opener',
      kind: 'opener',
      title: episode?.title || opts.project.title,
      durationSec: openingSequenceDurationSec(openingCast.length),
      cast: openingCast,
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

  const savedPlan = normalizeSoundtrackPlan(opts.soundtrack ?? opts.project.soundtrack);
  const wantsClosing = opts.includeClosing === true || Boolean(savedPlan.closing?.enabled);
  if (wantsClosing) {
    segments.push({
      id: 'closing',
      kind: 'closing',
      title: episode?.title || opts.project.title,
      durationSec: openingSequenceDurationSec(openingCast.length),
      cast: openingCast,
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
      segment.kind === 'closing' ||
      segment.kind === 'credits' ||
      Boolean(segment.videoUrl || segment.imageUrl)
    ),
    loudness: { i: -16, tp: -1.5, lra: 11 },
    soundtrack: resolveMasterSoundtrack(opts.project, opts.includeOpener !== false, opts.soundtrack),
    openingCast,
  };
}

function collectSponsorMentions(plan: MasterEpisodePlan): Array<{ text: string; start: number; end: number }> {
  const mentions: Array<{ text: string; start: number; end: number }> = [];
  let t = 0;
  for (const segment of plan.segments) {
    const start = t;
    const end = t + segment.durationSec;
    if (segment.kind === 'opener' && plan.soundtrack?.opening?.sponsorMention) {
      mentions.push({ text: plan.soundtrack.opening.sponsorMention, start: start + 0.4, end: Math.min(end, start + 3.2) });
    }
    if (segment.kind === 'closing' && plan.soundtrack?.closing?.sponsorMention) {
      mentions.push({ text: plan.soundtrack.closing.sponsorMention, start: start + 0.4, end: Math.min(end, start + 3.2) });
    }
    t = end;
  }
  for (const mention of plan.soundtrack?.sponsorMentions || []) {
    if (mention.target === 'music-video' || mention.target === 'commercial') continue;
    const window =
      mention.target === 'opening'
        ? plan.segments.find((segment) => segment.kind === 'opener')
        : mention.target === 'closing'
          ? plan.segments.find((segment) => segment.kind === 'closing')
          : mention.target === 'ending'
            ? [...plan.segments].reverse().find((segment) => segment.kind === 'credits')
            : plan.segments.find((segment) => segment.kind === 'program' || segment.kind === 'still');
    if (!window) continue;
    let start = 0;
    for (const segment of plan.segments) {
      if (segment === window) break;
      start += segment.durationSec;
    }
    const at = mention.atSec ?? 0.4;
    mentions.push({ text: mention.text, start: start + at, end: start + at + 2.8 });
  }
  return mentions;
}

function resolveMasterSoundtrack(
  project: Project,
  includeOpener: boolean,
  override?: SoundtrackPlan
): SoundtrackPlan | undefined {
  const saved = override ?? project.soundtrack;
  if (!saved) {
    if (!includeOpener) return undefined;
    const opening = makeSlotCue('opening', 'soft-romance');
    opening.description = [project.worldBible?.tone, project.logline, `Opening theme for ${project.title}`]
      .filter(Boolean)
      .join('. ');
    opening.source = 'custom';
    return { opening, mid: [] };
  }
  return normalizeSoundtrackPlan(saved);
}

export function planHasProgramMedia(plan: MasterEpisodePlan): boolean {
  return plan.segments.some((segment) => segment.kind === 'program' || segment.kind === 'still');
}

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

export async function mediaHasAudioStream(filePath: string): Promise<boolean> {
  return probeMediaHasAudioStream(filePath);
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
  const useDrawtext = await ffmpegSupportsDrawtext();
  let vf = `drawtext=text='${escapeDrawtext(title).slice(0, 80)}':fontcolor=white:fontsize=42:x=(w-text_w)/2:y=(h-text_h)/2,fps=24,format=yuv420p`;
  if (!useDrawtext) {
    const assFile = path.join(workDir, `card_${index}.ass`);
    await writeTitleAss(assFile, title, plan.width, plan.height);
    const assPath = assFile.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    vf = `ass=filename='${assPath}',fps=24,format=yuv420p`;
  }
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
    vf,
    ...UNIFORM_VIDEO_ARGS,
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    out,
  ]);
  return out;
}

async function writeTitleAss(file: string, text: string, width: number, height: number): Promise<void> {
  const safe = text.replace(/\\/g, '').replace(/[{}]/g, '').replace(/\r?\n/g, ' ').slice(0, 80);
  const content = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Title,DejaVu Sans,42,&H00FFFFFF&,&H000000FF&,&H00000000&,&H00000000&,0,0,0,0,100,100,0,0,1,0,0,5,20,20,20,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,9:59:59.00,Title,,0,0,0,,${safe}`,
    '',
  ].join('\n');
  await writeFile(file, content, 'utf8');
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
      try {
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
      } catch {
        // Near-silent beds can make loudnorm emit NaN; keep a clean 48 kHz stereo track instead.
        await runFfmpeg([
          '-y',
          '-i',
          src,
          '-vf',
          scale,
          '-af',
          'aresample=48000,aformat=channel_layouts=stereo',
          ...UNIFORM_VIDEO_ARGS,
          ...UNIFORM_AUDIO_ARGS,
          out,
        ]);
      }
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
      if (segment.kind === 'opener') {
        const openingCue = plan.soundtrack?.opening;
        const bakeTheme = !openingCue || openingCue.enabled === false ? !openingCue : false;
        parts.push(
          await renderOpeningSequence({
            workDir,
            index: i,
            width: plan.width,
            height: plan.height,
            showTitle: plan.title,
            episodeTitle: segment.title,
            durationSec: segment.durationSec,
            cast: segment.cast || plan.openingCast || [],
            fetchMedia,
            bakeTheme,
            themeCue: openingCue,
          })
        );
      } else if (segment.kind === 'closing') {
        const closingCue = plan.soundtrack?.closing;
        parts.push(
          await renderOpeningSequence({
            workDir,
            index: i,
            width: plan.width,
            height: plan.height,
            showTitle: plan.title,
            episodeTitle: `Closing · ${segment.title}`,
            durationSec: segment.durationSec,
            cast: segment.cast || plan.openingCast || [],
            fetchMedia,
            bakeTheme: Boolean(closingCue?.enabled),
            themeCue: closingCue,
          })
        );
      } else if (segment.kind === 'credits') {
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
        const placed = placeSoundtrackCues(plan.soundtrack, windows).filter((cue) => {
          if (cue.slot === 'opening') {
            const openingCue = plan.soundtrack?.opening;
            return Boolean(openingCue && openingCue.enabled);
          }
          if (cue.slot === 'closing') return false;
          return true;
        });
        scoredPath = await mixSoundtrackIntoMaster({ workDir, masterPath: outputPath, placed, fetchMedia });
      } catch (err) {
        console.warn(
          'Soundtrack mix skipped; finishing the episode render without music.',
          err instanceof Error ? err.message : err
        );
        scoredPath = outputPath;
      }
    }
    const mentions = collectSponsorMentions(plan);
    if (mentions.length) {
      try {
        const mentioned = path.join(workDir, 'master-mentions.mp4');
        scoredPath = await applySponsorMentionsToFile({ inputPath: scoredPath, outputPath: mentioned, mentions });
      } catch (err) {
        console.warn(
          'Sponsor mention overlay skipped; finishing the episode without the mention card.',
          err instanceof Error ? err.message : err
        );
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
    const child = spawn(/*turbopackIgnore: true*/ ffmpegBinary(), ['-version'], { stdio: 'ignore' });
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
