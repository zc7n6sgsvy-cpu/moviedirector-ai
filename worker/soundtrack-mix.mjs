/**
 * Soundtrack + Voice audio mixing for the Render.com worker.
 * Mirrors lib/soundtrack-mix.ts with pure Node + ffmpeg/ffprobe (no Next/TS runtime needed).
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { renderWorkerInstrumental } from './custom-music.mjs';

const execFileAsync = promisify(execFile);

export const WORKER_DUCK_GAIN = 0.28;

export const PROCEDURAL_BEDS = {
  'epic-fantasy': { frequencies: [110, 164.81, 220, 329.63], pulseHz: 1.5, lowpassHz: 3200, loopSec: 8 },
  'emotional-slice-of-life': { frequencies: [261.63, 329.63, 392, 493.88], pulseHz: 1.2, lowpassHz: 2400, loopSec: 8 },
  'high-energy-action': { frequencies: [82.41, 123.47, 164.81], pulseHz: 4.6, lowpassHz: 4000, loopSec: 6 },
  'mystery-drama': { frequencies: [73.42, 87.31, 110, 146.83], pulseHz: 0.7, lowpassHz: 1600, loopSec: 8 },
  'intense-battle': { frequencies: [55, 82.41, 110, 207.65], pulseHz: 5.3, lowpassHz: 5000, loopSec: 6 },
  'soft-romance': { frequencies: [220, 277.18, 329.63, 440], pulseHz: 1.1, lowpassHz: 2200, loopSec: 8 },
  'comedy-bounce': { frequencies: [196, 246.94, 293.66, 392], pulseHz: 3.9, lowpassHz: 4500, loopSec: 6 },
  'quiet-ending': { frequencies: [130.81, 196, 261.63, 329.63], pulseHz: 0.5, lowpassHz: 2000, loopSec: 10 },
};

const f3 = (n) => (Math.round(n * 1000) / 1000).toString();

export async function probeDurationSec(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      filePath,
    ]);
    return Number(String(stdout || '').trim()) || 0;
  } catch {
    return 0;
  }
}

export async function renderProceduralBed(presetId, dest) {
  const role = presetId === 'quiet-ending' ? 'ending' : presetId === 'high-energy-action' || presetId === 'intense-battle' ? 'trailer' : 'opening';
  const bpm = presetId === 'high-energy-action' ? 140 : presetId === 'quiet-ending' ? 64 : 76;
  await renderWorkerInstrumental(dest, { durationSec: 8, bpm, role });
}

async function loadAudioAsset(url, dest, fetchMedia) {
  if (typeof url === 'string' && url.startsWith('data:audio/')) {
    const comma = url.indexOf(',');
    if (comma < 0) throw new Error('Invalid inline audio data URL');
    const meta = url.slice(0, comma);
    const data = url.slice(comma + 1);
    await fs.writeFile(dest, meta.includes(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data)));
    return;
  }
  await fetchMedia(url, dest);
}

/** Mix a single shot's voiceover/dub audio onto a normalized clip (picture stream-copied). */
export async function mixVoiceOntoClip(clipPath, voicePath, outPath) {
  const filter =
    '[0:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.35[bed];' +
    '[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=1.0[vox];' +
    '[bed][vox]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95:level=false[aout]';
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    clipPath,
    '-i',
    voicePath,
    '-filter_complex',
    filter,
    '-map',
    '0:v:0',
    '-map',
    '[aout]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    outPath,
  ]);
  return outPath;
}

function duckWindowsForRange(windows, start, end, enabled) {
  if (!enabled) return [];
  const out = [];
  for (const w of windows) {
    if (!w.hasDialogue) continue;
    const a = Math.max(start, w.start);
    const b = Math.min(end, w.end);
    if (b - a > 0.05) out.push({ start: a, end: b });
  }
  return out;
}

function midCueMatchesWindow(cue, w) {
  if (cue.shotId && w.shotId && cue.shotId === w.shotId) return true;
  if (typeof w.shotNumber === 'number') {
    const start = typeof cue.startShotNumber === 'number' ? cue.startShotNumber : undefined;
    const end = typeof cue.endShotNumber === 'number' ? cue.endShotNumber : start;
    if (start !== undefined && w.shotNumber >= start && w.shotNumber <= (end ?? start)) return true;
  }
  return false;
}

/** Build timeline windows from clip durations and optional segment/shot metadata. */
export function buildWorkerTimeline(durations, segments = [], shots = []) {
  const windows = [];
  let cursor = 0;
  for (let i = 0; i < durations.length; i++) {
    const dur = Math.max(0.1, Number(durations[i]) || 0);
    const seg = segments[i] || {};
    const shot = shots[i] || {};
    const hasDialogue = Boolean(
      seg.hasDialogue ||
        seg.voiceAudioUrl ||
        shot.voiceAudioUrl ||
        (typeof shot.voiceoverScript === 'string' && shot.voiceoverScript.trim())
    );
    windows.push({
      index: i,
      kind: seg.kind || 'shot',
      shotId: seg.shotId || shot.id,
      shotNumber: typeof seg.shotNumber === 'number' ? seg.shotNumber : shot.number,
      start: cursor,
      end: cursor + dur,
      hasDialogue,
    });
    cursor += dur;
  }
  return windows;
}

/** Resolve opening, mid, and ending cues onto concrete timeline intervals. */
export function placeWorkerCues(soundtrack, windows) {
  if (!soundtrack || typeof soundtrack !== 'object' || !windows.length) return [];
  const totalEnd = windows[windows.length - 1].end;
  const placed = [];

  if (soundtrack.trailer && soundtrack.trailer.enabled) {
    const cue = soundtrack.trailer;
    const openerWin = windows.find((w) => w.kind === 'opener');
    const creditsWin = windows.find((w) => w.kind === 'credits');
    const start = openerWin ? openerWin.end : 0;
    const end = creditsWin ? creditsWin.start : totalEnd;
    if (end - start > 0.1) {
      placed.push({
        cue,
        start,
        end,
        fadeInSec: Number(cue.fadeInSec ?? 0.25),
        fadeOutSec: Number(cue.fadeOutSec ?? 1.1),
        loop: cue.loop !== false,
        duckWindows: duckWindowsForRange(windows, start, end, cue.duckUnderDialogue !== false),
      });
    }
  }

  if (soundtrack.opening && soundtrack.opening.enabled) {
    const cue = soundtrack.opening;
    const openerWin = windows.find((w) => w.kind === 'opener');
    const start = 0;
    const end = Math.min(totalEnd, Number(cue.durationSec) || openerWin?.end || Math.min(totalEnd, 15));
    if (end - start > 0.1) {
      placed.push({
        cue,
        start,
        end,
        fadeInSec: Number(cue.fadeInSec ?? 0.4),
        fadeOutSec: Number(cue.fadeOutSec ?? 0.8),
        loop: cue.loop !== false,
        duckWindows: duckWindowsForRange(windows, start, end, cue.duckUnderDialogue !== false),
      });
    }
  }

  const midCues = Array.isArray(soundtrack.mid) ? soundtrack.mid : [];
  for (const cue of midCues) {
    if (!cue || !cue.enabled) continue;
    const matched = windows.filter((w) => midCueMatchesWindow(cue, w));
    if (!matched.length) continue;
    const start = matched[0].start;
    const end = matched[matched.length - 1].end;
    if (end - start > 0.1) {
      placed.push({
        cue,
        start,
        end,
        fadeInSec: Number(cue.fadeInSec ?? 0.4),
        fadeOutSec: Number(cue.fadeOutSec ?? 0.6),
        loop: cue.loop !== false,
        duckWindows: duckWindowsForRange(windows, start, end, cue.duckUnderDialogue !== false),
      });
    }
  }

  if (soundtrack.ending && soundtrack.ending.enabled) {
    const cue = soundtrack.ending;
    const creditsWin = windows.find((w) => w.kind === 'credits') || windows[windows.length - 1];
    const start = creditsWin.start;
    const end = creditsWin.end;
    if (end - start > 0.1) {
      placed.push({
        cue,
        start,
        end,
        fadeInSec: Number(cue.fadeInSec ?? 0.5),
        fadeOutSec: Number(cue.fadeOutSec ?? 1.2),
        loop: cue.loop !== false,
        duckWindows: duckWindowsForRange(windows, start, end, cue.duckUnderDialogue !== false),
      });
    }
  }

  return placed;
}

export function workerCueFilterChain(placed, inputIndex, outLabel) {
  const len = placed.end - placed.start;
  const intensity = Math.max(0, Math.min(1, Number(placed.cue.intensity ?? 0.6)));
  const volume = Number.isFinite(Number(placed.cue.volume)) ? Number(placed.cue.volume) : 1;
  const gain = intensity * volume * 0.9;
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
  for (const duck of placed.duckWindows || []) {
    const a = duck.start - placed.start;
    const b = duck.end - placed.start;
    const ramp = 0.12;
    const expr =
      `if(between(t,${f3(a)},${f3(b)}),` +
      `${WORKER_DUCK_GAIN}+(1-${WORKER_DUCK_GAIN})*max(0,max((${f3(a + ramp)}-t)/${ramp},(t-${f3(b - ramp)})/${ramp})),1)`;
    parts.push(`volume='${expr}':eval=frame`);
  }
  const delayMs = Math.round(placed.start * 1000);
  if (delayMs > 0) parts.push(`adelay=${delayMs}:all=1`);
  return `[${inputIndex}:a]${parts.join(',')}[${outLabel}]`;
}

/**
 * Mix opening, mid-episode, and ending soundtrack cues onto the stitched master MP4.
 * Stream-copies picture and falls back to masterPath if no cues apply.
 */
export async function mixWorkerSoundtrack({ masterPath, workDir, soundtrack, windows, fetchMedia }) {
  const placed = placeWorkerCues(soundtrack, windows);
  if (!placed.length) return masterPath;

  const inputs = ['-i', masterPath];
  const chains = [];
  const labels = [];
  let inputIndex = 1;

  for (let i = 0; i < placed.length; i++) {
    const item = placed[i];
    const dest = path.join(workDir, item.cue.audioUrl ? `worker_st_${i}.src` : `worker_st_${i}.wav`);
    try {
      if (item.cue.audioUrl) {
        await loadAudioAsset(item.cue.audioUrl, dest, fetchMedia);
      } else {
        await renderProceduralBed(item.cue.presetId, dest);
      }
    } catch (err) {
      console.warn('Worker soundtrack cue skipped; audio could not be loaded.', err?.message || err);
      continue;
    }
    if (item.loop) inputs.push('-stream_loop', '-1');
    inputs.push('-i', dest);
    const label = `wst${i}`;
    chains.push(workerCueFilterChain(item, inputIndex, label));
    labels.push(`[${label}]`);
    inputIndex++;
  }

  if (!labels.length) return masterPath;

  const filter =
    `[0:a]aresample=48000,aformat=channel_layouts=stereo[wbase];` +
    chains.join(';') +
    `;[wbase]${labels.join('')}amix=inputs=${labels.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95:level=false[wout]`;

  const outPath = path.join(workDir, 'final-soundtrack.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '0:v:0',
    '-map',
    '[wout]',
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
    outPath,
  ]);
  return outPath;
}
