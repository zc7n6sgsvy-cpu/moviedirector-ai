/**
 * Soundtrack mixing for the master episode export (server-only, ffmpeg).
 * Lays opening / mid-episode / ending-credits music onto the finished master audio
 * at absolute timeline windows, ducks under dialogue, and stream-copies the picture.
 */

import { spawn } from 'child_process';
import { ffmpegBinary } from '@/lib/editor/ffmpeg-runtime';
import { writeFile } from 'fs/promises';
import path from 'path';
import {
  getSoundtrackPreset,
  midCueTargetsShot,
  normalizeSoundtrackPlan,
  soundtrackPlanHasMusic,
  type SoundtrackCue,
  type SoundtrackPlan,
} from '@/lib/soundtrack';
import { briefForCue, renderCustomMusicWav } from '@/lib/custom-music-render';
import type { MusicRole } from '@/lib/custom-music';

export type SoundtrackTimelineSegment = {
  kind: 'opener' | 'closing' | 'program' | 'commercial' | 'credits' | 'still';
  shotId?: string;
  shotNumber?: number;
  hasDialogue?: boolean;
  durationSec: number;
};

export type TimelineWindow = {
  index: number;
  kind: SoundtrackTimelineSegment['kind'];
  start: number;
  end: number;
  shotId?: string;
  shotNumber?: number;
  hasDialogue: boolean;
};

export type PlacedCue = {
  slot: 'opening' | 'closing' | 'trailer' | 'mid' | 'ending';
  cue: SoundtrackCue;
  start: number;
  end: number;
  loop: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  /** Dialogue windows (absolute seconds) inside [start, end] where music ducks. */
  duckWindows: Array<{ start: number; end: number }>;
};

export const DUCK_GAIN = 0.28;

export function buildTimeline(segments: SoundtrackTimelineSegment[], durations: number[]): TimelineWindow[] {
  const windows: TimelineWindow[] = [];
  let t = 0;
  segments.forEach((segment, index) => {
    const d = Number.isFinite(durations[index]) && durations[index] > 0 ? durations[index] : segment.durationSec || 0;
    windows.push({
      index,
      kind: segment.kind,
      start: t,
      end: t + d,
      shotId: segment.shotId,
      shotNumber: segment.shotNumber,
      hasDialogue: Boolean(segment.hasDialogue),
    });
    t += d;
  });
  return windows;
}

const isShotWindow = (w: TimelineWindow) => (w.kind === 'program' || w.kind === 'still') && w.shotNumber !== undefined;

function duckWindowsFor(cue: SoundtrackCue, windows: TimelineWindow[], start: number, end: number) {
  if (!cue.duckUnderDialogue) return [];
  return windows
    .filter((w) => w.hasDialogue && w.end > start && w.start < end)
    .map((w) => ({ start: Math.max(start, w.start), end: Math.min(end, w.end) }));
}

/** Compute where each enabled cue lands on the episode timeline. Disabled cues are skipped. */
export function placeSoundtrackCues(
  rawPlan: SoundtrackPlan | undefined | null,
  windows: TimelineWindow[]
): PlacedCue[] {
  const plan = normalizeSoundtrackPlan(rawPlan);
  if (!soundtrackPlanHasMusic(plan) || windows.length === 0) return [];
  const total = windows[windows.length - 1].end;
  const placed: PlacedCue[] = [];
  const shots = windows.filter(isShotWindow);

  if (plan.opening && plan.opening.enabled) {
    const cue = plan.opening;
    const opener = windows.find((w) => w.kind === 'opener');
    let end: number;
    if (cue.durationSec) end = cue.durationSec;
    else if (opener) end = shots.length ? shots[0].end : opener.end;
    else end = shots.length ? shots[0].end : total;
    end = Math.min(total, end);
    if (end > 0.05) {
      placed.push({
        slot: 'opening',
        cue,
        start: 0,
        end,
        loop: cue.loop !== false,
        fadeInSec: cue.fadeInSec ?? 0.15,
        fadeOutSec: cue.fadeOutSec ?? 1.2,
        duckWindows: duckWindowsFor(cue, windows, 0, end),
      });
    }
  }

  if (plan.trailer && plan.trailer.enabled) {
    const cue = plan.trailer;
    const opener = windows.find((w) => w.kind === 'opener');
    const credits = [...windows].reverse().find((w) => w.kind === 'credits');
    const start = opener ? opener.end : 0;
    const end = credits ? credits.start : total;
    if (end - start > 0.05) {
      placed.push({
        slot: 'trailer',
        cue,
        start,
        end,
        loop: cue.loop !== false,
        fadeInSec: cue.fadeInSec ?? 0.25,
        fadeOutSec: cue.fadeOutSec ?? 1.1,
        duckWindows: duckWindowsFor(cue, windows, start, end),
      });
    }
  }

  for (const cue of plan.mid) {
    if (!cue.enabled) continue;
    const targets = shots.filter((w) =>
      midCueTargetsShot(cue, { id: w.shotId || '', number: w.shotNumber as number })
    );
    if (!targets.length) continue;
    const start = targets[0].start;
    const end = targets[targets.length - 1].end;
    if (end - start < 0.05) continue;
    placed.push({
      slot: 'mid',
      cue,
      start,
      end,
      loop: cue.loop !== false,
      fadeInSec: cue.fadeInSec ?? 0.4,
      fadeOutSec: cue.fadeOutSec ?? 0.6,
      duckWindows: duckWindowsFor(cue, windows, start, end),
    });
  }

  if (plan.closing && plan.closing.enabled) {
    const cue = plan.closing;
    const closing = [...windows].reverse().find((w) => w.kind === 'closing');
    if (closing && closing.end - closing.start > 0.05) {
      placed.push({
        slot: 'closing',
        cue,
        start: closing.start,
        end: closing.end,
        loop: cue.loop !== false,
        fadeInSec: cue.fadeInSec ?? 0.4,
        fadeOutSec: cue.fadeOutSec ?? 1.4,
        duckWindows: duckWindowsFor(cue, windows, closing.start, closing.end),
      });
    }
  }

  if (plan.ending && plan.ending.enabled) {
    const cue = plan.ending;
    const credits = [...windows].reverse().find((w) => w.kind === 'credits');
    const last = credits || windows[windows.length - 1];
    let start = last.start;
    if (!credits && cue.durationSec) start = Math.max(0, total - cue.durationSec);
    const end = credits ? credits.end : total;
    if (end - start > 0.05) {
      placed.push({
        slot: 'ending',
        cue,
        start,
        end,
        loop: cue.loop !== false,
        fadeInSec: cue.fadeInSec ?? 0.8,
        fadeOutSec: cue.fadeOutSec ?? 1.5,
        duckWindows: duckWindowsFor(cue, windows, start, end),
      });
    }
  }

  return placed;
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (c) => {
      err += String(c);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-800) || `${cmd} exited ${code}`))));
  });
}

export function probeDurationSec(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let out = '';
    child.stdout.on('data', (c) => {
      out += String(c);
    });
    child.on('error', () => resolve(0));
    child.on('close', () => resolve(Number(out.trim()) || 0));
  });
}

function roleForSlot(slot: PlacedCue['slot'] | undefined, presetId: string): MusicRole {
  if (slot === 'trailer' || slot === 'opening' || slot === 'ending' || slot === 'mid' || slot === 'closing') return slot;
  if (presetId === 'quiet-ending') return 'ending';
  if (presetId === 'high-energy-action' || presetId === 'intense-battle') return 'trailer';
  return 'mid';
}

/** Render a composed instrumental for a preset (melody + harmony, not a three-tone sting). */
export async function renderProceduralBed(presetId: string, dest: string, slot?: PlacedCue['slot']): Promise<void> {
  const preset = getSoundtrackPreset(presetId);
  const role = roleForSlot(slot, preset.id);
  await renderCustomMusicWav(briefForCue({ id: `${role}-bed`, enabled: true, presetId: preset.id, intensity: preset.defaultIntensity, duckUnderDialogue: preset.defaultDuckUnderDialogue }, role, preset.mood), dest);
}

/** Kept for tests that still inspect lavfi tone-loop metadata on presets. */
export async function renderLegacyToneLoop(presetId: string, dest: string): Promise<void> {
  const preset = getSoundtrackPreset(presetId);
  const bed = preset.procedural;
  const inputs: string[] = [];
  bed.frequencies.forEach((f) => {
    inputs.push('-f', 'lavfi', '-i', `sine=frequency=${f}:sample_rate=48000:duration=${bed.loopSec}`);
  });
  const n = bed.frequencies.length;
  const labels = bed.frequencies.map((_, i) => `[${i}:a]`).join('');
  const filter =
    `${labels}amix=inputs=${n}:normalize=1,tremolo=f=${bed.pulseHz}:d=0.55,lowpass=f=${bed.lowpassHz},` +
    `aformat=channel_layouts=stereo,afade=t=in:st=0:d=0.05,volume=1.6`;
  await run(ffmpegBinary(), ['-y', ...inputs, '-filter_complex', filter, '-ar', '48000', '-ac', '2', dest]);
}

export type SoundtrackMediaLoader = (url: string, dest: string) => Promise<void>;

async function loadCueAudio(
  cue: SoundtrackCue,
  dest: string,
  fetchMedia: SoundtrackMediaLoader,
  slot: PlacedCue['slot']
): Promise<void> {
  if (cue.audioUrl) {
    if (cue.audioUrl.startsWith('soundtrack-asset:')) {
      const { readSoundtrackAsset } = await import('@/lib/soundtrack-assets');
      const asset = await readSoundtrackAsset(cue.audioUrl);
      if (!asset) throw new Error('Soundtrack asset is missing');
      await writeFile(dest, asset.buffer);
      return;
    }
    if (cue.audioUrl.startsWith('data:audio/')) {
      const comma = cue.audioUrl.indexOf(',');
      if (comma < 0) throw new Error('Invalid inline soundtrack audio');
      const meta = cue.audioUrl.slice(0, comma);
      const data = cue.audioUrl.slice(comma + 1);
      await writeFile(dest, meta.includes(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)));
      return;
    }
    await fetchMedia(cue.audioUrl, dest);
    return;
  }
  await renderCustomMusicWav(briefForCue(cue, roleForSlot(slot, cue.presetId)), dest);
}

const f3 = (n: number) => (Math.round(n * 1000) / 1000).toString();

/** Build the per-cue filter chain (trim, fades, level, ducking, delay). */
export function cueFilterChain(placed: PlacedCue, inputIndex: number, outLabel: string): string {
  const len = placed.end - placed.start;
  const gain = Math.max(0, Math.min(1, placed.cue.intensity)) * (placed.cue.volume ?? 1) * 0.9;
  const parts = [
    'aresample=48000',
    'aformat=channel_layouts=stereo',
    `atrim=0:${f3(len)}`,
    'asetpts=PTS-STARTPTS',
  ];
  const fadeIn = Math.min(placed.fadeInSec, len / 2);
  const fadeOut = Math.min(placed.fadeOutSec, len / 2);
  if (fadeIn > 0.01) parts.push(`afade=t=in:st=0:d=${f3(fadeIn)}`);
  if (fadeOut > 0.01) parts.push(`afade=t=out:st=${f3(len - fadeOut)}:d=${f3(fadeOut)}`);
  parts.push(`volume=${f3(gain)}`);
  for (const duck of placed.duckWindows) {
    const a = duck.start - placed.start;
    const b = duck.end - placed.start;
    // Smooth 120 ms ramp into and out of the ducked stretch.
    const ramp = 0.12;
    const expr =
      `if(between(t,${f3(a)},${f3(b)}),` +
      `${DUCK_GAIN}+(1-${DUCK_GAIN})*max(0,max((${f3(a + ramp)}-t)/${ramp},(t-${f3(b - ramp)})/${ramp})),1)`;
    parts.push(`volume='${expr}':eval=frame`);
  }
  const delayMs = Math.round(placed.start * 1000);
  if (delayMs > 0) parts.push(`adelay=${delayMs}:all=1`);
  return `[${inputIndex}:a]${parts.join(',')}[${outLabel}]`;
}

/**
 * Mix placed soundtrack cues onto a finished master file. Picture is stream-copied.
 * Returns the input path unchanged when there is nothing to mix.
 */
export async function mixSoundtrackIntoMaster(opts: {
  workDir: string;
  masterPath: string;
  placed: PlacedCue[];
  fetchMedia: SoundtrackMediaLoader;
}): Promise<string> {
  if (!opts.placed.length) return opts.masterPath;
  const inputs: string[] = ['-i', opts.masterPath];
  const chains: string[] = [];
  const labels: string[] = [];
  let inputIndex = 1;
  for (let i = 0; i < opts.placed.length; i++) {
    const placed = opts.placed[i];
    const dest = path.join(opts.workDir, placed.cue.audioUrl ? `st_${i}.src` : `st_${i}.wav`);
    try {
      await loadCueAudio(placed.cue, dest, opts.fetchMedia, placed.slot);
    } catch (err) {
      console.warn('Soundtrack cue skipped; music file could not be loaded.', err instanceof Error ? err.message : err);
      continue;
    }
    if (placed.loop) inputs.push('-stream_loop', '-1');
    inputs.push('-i', dest);
    const label = `stc${i}`;
    chains.push(cueFilterChain(placed, inputIndex, label));
    labels.push(`[${label}]`);
    inputIndex++;
  }
  if (!labels.length) return opts.masterPath;
  const filter =
    `[0:a]aresample=48000,aformat=channel_layouts=stereo[stbase];` +
    chains.join(';') +
    `;[stbase]${labels.join('')}amix=inputs=${labels.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95:level=false[staout]`;
  const out = path.join(opts.workDir, 'master-soundtrack.mp4');
  await run(ffmpegBinary(), [
    '-y',
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '0:v:0',
    '-map',
    '[staout]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    out,
  ]);
  return out;
}
