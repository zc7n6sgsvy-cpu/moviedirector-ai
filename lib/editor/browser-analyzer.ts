import type { ShotAnalysis, VideoAnalysisIR } from '@/lib/editor/types';

/**
 * Browser Preview analyzer: reads clip metadata with an HTML5 <video>, detects
 * shot cuts by comparing downscaled canvas frames, and captures JPEG keyframes.
 * Used only when server-side video analysis is unavailable. No audio loudness
 * or speech analysis is attempted here (audioProfile stays empty).
 */

export type BrowserAnalyzeOptions = {
  clipId?: string;
  maxSamples?: number;
  sceneThreshold?: number;
  minShotSec?: number;
  signal?: AbortSignal;
};

const SAMPLE_W = 64;
const SAMPLE_H = 36;
const KEYFRAME_W = 240;

function loadVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => reject(new Error('Timed out reading the clip in the browser')), 20000);
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('The browser could not read this clip'));
    };
    video.src = src;
  });
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    const target = Math.max(0, Math.min(time, Math.max(0, (video.duration || 0) - 0.05)));
    if (Math.abs(video.currentTime - target) < 0.001 && video.readyState >= 2) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      video.removeEventListener('seeked', done);
      resolve();
    }, 4000);
    function done() {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', done);
      resolve();
    }
    video.addEventListener('seeked', done);
    video.currentTime = target;
  });
}

function grayFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): Float32Array | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
  const { data } = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
  const out = new Float32Array(SAMPLE_W * SAMPLE_H);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    out[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return out;
}

function frameDiff(a: Float32Array, b: Float32Array): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length / 255;
}

function keyframe(video: HTMLVideoElement): string | undefined {
  try {
    const canvas = document.createElement('canvas');
    const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 9 / 16;
    canvas.width = KEYFRAME_W;
    canvas.height = Math.max(2, Math.round(KEYFRAME_W * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.6);
  } catch {
    return undefined;
  }
}

function detectAudio(video: HTMLVideoElement): boolean {
  const probe = video as HTMLVideoElement & {
    mozHasAudio?: boolean;
    webkitAudioDecodedByteCount?: number;
    audioTracks?: { length: number };
  };
  if (typeof probe.mozHasAudio === 'boolean') return probe.mozHasAudio;
  if (probe.audioTracks && typeof probe.audioTracks.length === 'number') return probe.audioTracks.length > 0;
  if (typeof probe.webkitAudioDecodedByteCount === 'number') return probe.webkitAudioDecodedByteCount > 0;
  return false;
}

export async function analyzeVideoInBrowser(src: string, opts: BrowserAnalyzeOptions = {}): Promise<VideoAnalysisIR> {
  const clipId = opts.clipId || 'browser-clip';
  const threshold = opts.sceneThreshold ?? 0.18;
  const minShotSec = opts.minShotSec ?? 0.35;
  const video = await loadVideo(src);
  const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  if (!durationSec || !video.videoWidth || !video.videoHeight) throw new Error('The browser could not read this clip');

  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  const step = Math.max(0.1, durationSec / (opts.maxSamples ?? 240));
  const cuts: number[] = [];
  const diffs: Array<{ t: number; d: number }> = [];
  let previous: Float32Array | null = null;
  for (let t = 0; t < durationSec; t += step) {
    if (opts.signal?.aborted) throw new Error('Analysis cancelled');
    await seek(video, t + 0.001);
    const frame = grayFrame(video, canvas);
    if (!frame) break;
    if (previous) diffs.push({ t, d: frameDiff(previous, frame) });
    previous = frame;
  }
  for (const { t, d } of diffs) {
    if (d < threshold) continue;
    if (t <= minShotSec || t >= durationSec - minShotSec) continue;
    if (cuts.length && t - cuts[cuts.length - 1] < minShotSec) continue;
    cuts.push(Number(t.toFixed(3)));
  }

  const bounds = [0, ...cuts, durationSec];
  const shots: ShotAnalysis[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const startSec = bounds[i];
    const endSec = bounds[i + 1];
    const mid = (startSec + endSec) / 2;
    await seek(video, startSec + 0.04);
    const start = keyframe(video);
    await seek(video, mid);
    const midFrame = keyframe(video);
    await seek(video, Math.max(startSec, endSec - 0.08));
    const end = keyframe(video);
    const inShot = diffs.filter((row) => row.t > startSec && row.t < endSec);
    const motion = inShot.length
      ? Math.min(1, (inShot.reduce((sum, row) => sum + row.d, 0) / inShot.length) * 3.2)
      : 0.1;
    shots.push({
      shotId: `${clipId}-shot-${i + 1}`,
      index: i,
      startSec,
      endSec,
      keyframes: { start, mid: midFrame, end },
      characters: [],
      objects: [],
      actions: motion > 0.55 ? ['high motion'] : ['steady'],
      lighting: 'unspecified',
      cameraMotion: motion > 0.55 ? 'moving' : 'locked',
      motionIntensity: motion,
      dialogueText: '',
    });
  }

  const width = video.videoWidth;
  const height = video.videoHeight;
  const hasAudio = detectAudio(video);
  video.removeAttribute('src');
  video.load();

  return {
    clipId,
    durationSec,
    width,
    height,
    fps: 24,
    hasAudio,
    footageOrigin: 'hybrid',
    styleProfile: 'unspecified',
    audioProfile: { lufs: null, peakDb: null, speechSegments: [], silenceRanges: [], musicCues: [] },
    shots,
  };
}
