import { readFile } from 'fs/promises';
import path from 'path';
import { completeText } from '@/lib/xai';
import {
  mediaHasAudioStream,
  parseFps,
  runFfmpeg,
  runFfmpegBuffer,
  runFfprobe,
} from '@/lib/editor/ffmpeg-runtime';
import { newEditorId } from '@/lib/editor/ids';
import { mergeShots, splitShotAt } from '@/lib/editor/shot-cuts';

export { mergeShots, splitShotAt };
import type {
  AudioProfile,
  FootageOrigin,
  ShotAnalysis,
  SpeechSegment,
  TimeRange,
  VideoAnalysisIR,
} from '@/lib/editor/types';

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
};

type ProbeResult = {
  streams?: ProbeStream[];
  format?: { duration?: string };
};

export type ProbeSummary = {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
};

const SCENE_THRESHOLD = 0.28;
const MIN_SHOT_SEC = 0.35;

export async function probeVideo(filePath: string): Promise<ProbeSummary> {
  const { stdout } = await runFfprobe(['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath]);
  const parsed = JSON.parse(stdout) as ProbeResult;
  const video = (parsed.streams || []).find((stream) => stream.codec_type === 'video');
  const audio = (parsed.streams || []).find((stream) => stream.codec_type === 'audio');
  if (!video?.width || !video.height) throw new Error('No video stream found');
  const durationSec = Number(parsed.format?.duration || video.duration || 0);
  return {
    durationSec: Number.isFinite(durationSec) ? durationSec : 0,
    width: video.width,
    height: video.height,
    fps: parseFps(video.avg_frame_rate || video.r_frame_rate),
    hasAudio: Boolean(audio) || (await mediaHasAudioStream(filePath)),
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name,
  };
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values.map((value) => Number(value.toFixed(3))))].sort((a, b) => a - b);
}

export async function detectSceneCuts(filePath: string, durationSec: number): Promise<number[]> {
  try {
    const { stderr } = await runFfmpeg([
      '-i',
      filePath,
      '-vf',
      `select='gt(scene,${SCENE_THRESHOLD})',showinfo`,
      '-vsync',
      'vfr',
      '-f',
      'null',
      '-',
    ]);
    const times: number[] = [];
    const re = /pts_time:([0-9.]+)/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(stderr))) {
      const t = Number(match[1]);
      if (Number.isFinite(t) && t > MIN_SHOT_SEC && t < durationSec - MIN_SHOT_SEC) times.push(t);
    }
    return uniqueSorted(times);
  } catch {
    return [];
  }
}

export function shotsFromCuts(durationSec: number, cuts: number[], clipId: string): Array<Pick<ShotAnalysis, 'shotId' | 'index' | 'startSec' | 'endSec'>> {
  const bounds = uniqueSorted([0, ...cuts.filter((t) => t > 0 && t < durationSec), durationSec]);
  if (bounds.length < 2) {
    return [{ shotId: `${clipId}-shot-1`, index: 0, startSec: 0, endSec: durationSec }];
  }
  const shots: Array<Pick<ShotAnalysis, 'shotId' | 'index' | 'startSec' | 'endSec'>> = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const startSec = bounds[i];
    const endSec = bounds[i + 1];
    if (endSec - startSec < 0.08) continue;
    shots.push({
      shotId: `${clipId}-shot-${shots.length + 1}`,
      index: shots.length,
      startSec,
      endSec,
    });
  }
  if (!shots.length) {
    shots.push({ shotId: `${clipId}-shot-1`, index: 0, startSec: 0, endSec: durationSec });
  }
  return shots;
}

function uniformWindows(durationSec: number, clipId: string): Array<Pick<ShotAnalysis, 'shotId' | 'index' | 'startSec' | 'endSec'>> {
  if (durationSec <= 8) {
    return [{ shotId: `${clipId}-shot-1`, index: 0, startSec: 0, endSec: durationSec }];
  }
  const window = Math.min(6, Math.max(3, durationSec / 4));
  const shots: Array<Pick<ShotAnalysis, 'shotId' | 'index' | 'startSec' | 'endSec'>> = [];
  for (let start = 0; start < durationSec - 0.2; start += window) {
    const endSec = Math.min(durationSec, start + window);
    shots.push({
      shotId: `${clipId}-shot-${shots.length + 1}`,
      index: shots.length,
      startSec: start,
      endSec,
    });
  }
  return shots;
}

async function extractJpegDataUrl(filePath: string, timeSec: number, workHint: string): Promise<string | undefined> {
  const out = path.join(path.dirname(filePath), `${workHint}-${Math.round(timeSec * 1000)}.jpg`);
  try {
    await runFfmpeg([
      '-y',
      '-ss',
      String(Math.max(0, timeSec)),
      '-i',
      filePath,
      '-frames:v',
      '1',
      '-vf',
      'scale=240:-2',
      '-q:v',
      '5',
      out,
    ]);
    const buf = await readFile(/*turbopackIgnore: true*/ out);
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return undefined;
  }
}

async function motionIntensityForRange(filePath: string, startSec: number, endSec: number): Promise<number> {
  const duration = Math.max(0.12, endSec - startSec);
  try {
    const { stdout } = await runFfmpegBuffer([
      '-ss',
      String(startSec),
      '-t',
      String(duration),
      '-i',
      filePath,
      '-vf',
      'fps=6,scale=64:36,format=gray',
      '-f',
      'rawvideo',
      '-',
    ]);
    const frameSize = 64 * 36;
    const buf = stdout;
    const frames = Math.floor(buf.length / frameSize);
    if (frames < 2) return 0.1;
    let total = 0;
    let count = 0;
    for (let i = 1; i < frames; i++) {
      let diff = 0;
      const a = (i - 1) * frameSize;
      const b = i * frameSize;
      for (let p = 0; p < frameSize; p++) diff += Math.abs(buf[a + p] - buf[b + p]);
      total += diff / frameSize / 255;
      count += 1;
    }
    return Math.min(1, Math.max(0, total / Math.max(1, count) * 3.2));
  } catch {
    return 0.15;
  }
}

function parseDb(text: string, key: string): number | null {
  const match = text.match(new RegExp(`${key}:\\s*(-?[0-9.]+)`));
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

export async function analyzeAudio(filePath: string, durationSec: number, hasAudio: boolean): Promise<AudioProfile> {
  if (!hasAudio) {
    return { lufs: null, peakDb: null, speechSegments: [], silenceRanges: [{ startSec: 0, endSec: durationSec }], musicCues: [] };
  }
  let peakDb: number | null = null;
  let meanDb: number | null = null;
  try {
    const { stderr } = await runFfmpeg(['-i', filePath, '-af', 'volumedetect', '-f', 'null', '-']);
    peakDb = parseDb(stderr, 'max_volume');
    meanDb = parseDb(stderr, 'mean_volume');
  } catch {
    peakDb = null;
  }

  const silenceRanges: TimeRange[] = [];
  try {
    const { stderr } = await runFfmpeg(['-i', filePath, '-af', 'silencedetect=noise=-32dB:d=0.28', '-f', 'null', '-']);
    const starts = [...stderr.matchAll(/silence_start:\s*([0-9.]+)/g)].map((row) => Number(row[1]));
    const ends = [...stderr.matchAll(/silence_end:\s*([0-9.]+)/g)].map((row) => Number(row[1]));
    for (let i = 0; i < starts.length; i++) {
      const startSec = starts[i];
      const endSec = ends[i] ?? durationSec;
      if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec) {
        silenceRanges.push({ startSec, endSec });
      }
    }
  } catch {
    // keep empty silence map
  }

  const speechSegments: SpeechSegment[] = [];
  let cursor = 0;
  for (const gap of silenceRanges) {
    if (gap.startSec - cursor >= 0.25) speechSegments.push({ startSec: cursor, endSec: gap.startSec });
    cursor = Math.max(cursor, gap.endSec);
  }
  if (durationSec - cursor >= 0.25) speechSegments.push({ startSec: cursor, endSec: durationSec });

  const musicCues: TimeRange[] = [];
  if (meanDb != null && meanDb > -28 && speechSegments.length === 0) {
    musicCues.push({ startSec: 0, endSec: durationSec });
  }

  return {
    lufs: meanDb,
    peakDb,
    speechSegments,
    silenceRanges,
    musicCues,
  };
}

function overlaps(a: TimeRange, b: TimeRange): boolean {
  return a.startSec < b.endSec && b.startSec < a.endSec;
}

async function tagWithOptionalLlm(analysis: VideoAnalysisIR): Promise<VideoAnalysisIR> {
  if (!process.env.XAI_API_KEY) return analysis;
  try {
    const prompt = [
      'Return compact JSON only with keys footageOrigin (real_camera|ai_generated|hybrid), styleProfile, and shots:',
      '[{index, lighting, cameraMotion, dialogueText, characters:[{label}], objects:[{label}], actions:[string]}]',
      `Clip duration ${analysis.durationSec}s, ${analysis.shots.length} shots.`,
      analysis.shots
        .map((shot) => `Shot ${shot.index + 1} ${shot.startSec.toFixed(2)}-${shot.endSec.toFixed(2)} motion=${shot.motionIntensity.toFixed(2)}`)
        .join('\n'),
    ].join('\n');
    const raw = await completeText(
      'You tag video shots for a film editor. Reply with JSON only. Never invent dialogue you cannot support.',
      prompt
    );
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return analysis;
    const parsed = JSON.parse(jsonMatch[0]) as {
      footageOrigin?: FootageOrigin;
      styleProfile?: string;
      shots?: Array<Partial<ShotAnalysis> & { index?: number }>;
    };
    const shots = analysis.shots.map((shot) => {
      const tagged = parsed.shots?.find((row) => row.index === shot.index || row.index === shot.index + 1);
      if (!tagged) return shot;
      return {
        ...shot,
        lighting: tagged.lighting || shot.lighting,
        cameraMotion: tagged.cameraMotion || shot.cameraMotion,
        dialogueText: tagged.dialogueText || shot.dialogueText,
        characters: Array.isArray(tagged.characters) ? tagged.characters : shot.characters,
        objects: Array.isArray(tagged.objects) ? tagged.objects : shot.objects,
        actions: Array.isArray(tagged.actions) ? tagged.actions : shot.actions,
      };
    });
    return {
      ...analysis,
      footageOrigin:
        parsed.footageOrigin === 'real_camera' || parsed.footageOrigin === 'ai_generated' || parsed.footageOrigin === 'hybrid'
          ? parsed.footageOrigin
          : analysis.footageOrigin,
      styleProfile: parsed.styleProfile || analysis.styleProfile,
      shots,
    };
  } catch {
    return analysis;
  }
}

export async function analyzeVideoFile(
  filePath: string,
  opts?: { clipId?: string; footageOrigin?: FootageOrigin; includeKeyframes?: boolean }
): Promise<VideoAnalysisIR> {
  const clipId = opts?.clipId || newEditorId('clip');
  const probe = await probeVideo(filePath);
  if (probe.durationSec > 10 * 60 + 1) {
    throw new Error('Clip is longer than the 10 minute editor guidance');
  }
  const cuts = await detectSceneCuts(filePath, probe.durationSec);
  const windows = cuts.length ? shotsFromCuts(probe.durationSec, cuts, clipId) : uniformWindows(probe.durationSec, clipId);
  const audioProfile = await analyzeAudio(filePath, probe.durationSec, probe.hasAudio);
  const includeKeyframes = opts?.includeKeyframes !== false;
  const shots: ShotAnalysis[] = [];
  for (const window of windows) {
    const mid = (window.startSec + window.endSec) / 2;
    const motionIntensity = await motionIntensityForRange(filePath, window.startSec, window.endSec);
    const speech = audioProfile.speechSegments.find((seg) => overlaps(seg, window));
    shots.push({
      ...window,
      keyframes: includeKeyframes
        ? {
            start: await extractJpegDataUrl(filePath, window.startSec + 0.04, `${clipId}-s${window.index}-start`),
            mid: await extractJpegDataUrl(filePath, mid, `${clipId}-s${window.index}-mid`),
            end: await extractJpegDataUrl(filePath, Math.max(window.startSec, window.endSec - 0.08), `${clipId}-s${window.index}-end`),
          }
        : {},
      characters: [],
      objects: [],
      actions: motionIntensity > 0.55 ? ['high motion'] : ['steady'],
      lighting: 'unspecified',
      cameraMotion: motionIntensity > 0.55 ? 'moving' : 'locked',
      motionIntensity,
      dialogueText: speech ? 'Speech detected in this shot' : '',
    });
  }

  const analysis: VideoAnalysisIR = {
    clipId,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasAudio: probe.hasAudio,
    footageOrigin: opts?.footageOrigin || 'hybrid',
    styleProfile: 'unspecified',
    audioProfile,
    shots,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
  };
  return tagWithOptionalLlm(analysis);
}

