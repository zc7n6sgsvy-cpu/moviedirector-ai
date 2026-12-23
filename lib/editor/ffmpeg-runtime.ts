import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';

/**
 * Resolve the ffmpeg binary:
 *   FFMPEG_PATH env -> bundled ffmpeg-static -> system "ffmpeg".
 * ffmpeg-static is loaded lazily and defensively so a missing package (or a
 * client bundle) never throws.
 */
let cachedFfmpeg: string | null = null;

function staticFfmpegPath(): string | null {
  const candidates: string[] = [];
  try {
    const req = createRequire(path.join(process.cwd(), 'package.json'));
    const resolved = req('ffmpeg-static') as unknown;
    if (typeof resolved === 'string' && resolved) candidates.push(resolved);
  } catch {
    // package not installed or not resolvable; fall through to cwd lookup
  }
  candidates.push(path.join(process.cwd(), 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  for (const candidate of candidates) {
    try {
      if (existsSync(/*turbopackIgnore: true*/ candidate)) return candidate;
    } catch {
      // ignore fs errors
    }
  }
  return null;
}

export function ffmpegBinary(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (cachedFfmpeg) return cachedFfmpeg;
  cachedFfmpeg = staticFfmpegPath() || 'ffmpeg';
  return cachedFfmpeg;
}

let cachedFfprobe: string | null | undefined;

/** Returns the ffprobe binary if configured or present on the system, else null. */
export async function ffprobeBinary(): Promise<string | null> {
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  if (cachedFfprobe !== undefined) return cachedFfprobe;
  cachedFfprobe = (await commandOk('ffprobe')) ? 'ffprobe' : null;
  return cachedFfprobe;
}

function commandOk(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(/*turbopackIgnore: true*/ cmd, ['-version'], { stdio: 'ignore' });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

export function runCommand(
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer =
      opts?.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error(`${cmd} timed out`));
          }, opts.timeoutMs)
        : null;
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.slice(-1200) || `${cmd} exited ${code}`));
    });
  });
}

export function runFfmpeg(args: string[], timeoutMs = 120_000): Promise<{ stdout: string; stderr: string }> {
  return runCommand(ffmpegBinary(), args, { timeoutMs });
}

export function runFfmpegBuffer(args: string[], timeoutMs = 60_000): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ ffmpegBinary(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg timed out'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout: Buffer.concat(chunks), stderr });
      else reject(new Error(stderr.slice(-1200) || `ffmpeg exited ${code}`));
    });
  });
}

/** Runs ffmpeg and returns stderr regardless of exit code (used for `-i` inspection). */
function ffmpegInspect(args: string[], timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ ffmpegBinary(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg timed out'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(stderr);
    });
  });
}

function fpsFromString(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '24/1';
  return `${Math.round(n * 1000)}/1000`;
}

/**
 * Build an ffprobe-compatible JSON document from `ffmpeg -i` stderr, so callers
 * that parse ffprobe JSON keep working when the ffprobe binary is absent
 * (e.g. serverless runtimes that only bundle ffmpeg-static).
 */
export function ffprobeJsonFromFfmpegStderr(stderr: string): string {
  const streams: Array<Record<string, string | number>> = [];
  let duration: string | undefined;
  const dur = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (dur) duration = String(Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]));
  for (const line of stderr.split(/\r?\n/)) {
    const video = line.match(/Stream #\d+:\d+.*?: Video: ([\w]+).*?,\s*(\d{2,5})x(\d{2,5})/);
    if (video) {
      const fps = line.match(/([\d.]+)\s+fps/);
      const tbr = line.match(/([\d.]+)\s+tbr/);
      streams.push({
        codec_type: 'video',
        codec_name: video[1],
        width: Number(video[2]),
        height: Number(video[3]),
        r_frame_rate: fpsFromString(fps?.[1] || tbr?.[1] || '24'),
        avg_frame_rate: fpsFromString(fps?.[1] || tbr?.[1] || '24'),
        ...(duration ? { duration } : {}),
      });
      continue;
    }
    const audio = line.match(/Stream #\d+:\d+.*?: Audio: ([\w]+)/);
    if (audio) streams.push({ codec_type: 'audio', codec_name: audio[1] });
  }
  return JSON.stringify({ streams, format: duration ? { duration } : {} });
}

export async function runFfprobe(args: string[], timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  const probe = await ffprobeBinary();
  if (probe) return runCommand(probe, args, { timeoutMs });
  const filePath = args[args.length - 1];
  const stderr = await ffmpegInspect(['-hide_banner', '-i', filePath], timeoutMs);
  const stdout = ffprobeJsonFromFfmpegStderr(stderr);
  if (!JSON.parse(stdout).streams.some((s: Record<string, string | number>) => s.codec_type === 'video')) {
    throw new Error(stderr.slice(-1200) || 'Could not read video metadata');
  }
  return { stdout, stderr };
}

export function ffmpegAvailable(): Promise<boolean> {
  return commandOk(ffmpegBinary());
}

export async function ffprobeAvailable(): Promise<boolean> {
  return (await ffprobeBinary()) !== null;
}

export const UNIFORM_VIDEO_ARGS = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '12'];
export const UNIFORM_AUDIO_ARGS = ['-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k'];

export function parseFps(rate: string | undefined): number {
  if (!rate) return 24;
  const [num, den] = rate.split('/').map((part) => Number(part));
  if (Number.isFinite(num) && Number.isFinite(den) && den) return num / den;
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

export async function mediaHasAudioStream(filePath: string): Promise<boolean> {
  try {
    const { stdout } = await runFfprobe([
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
    const text = stdout.trim();
    if (!text) return false;
    // ffprobe csv prints "audio" for the selected stream; the ffmpeg fallback prints JSON.
    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text) as { streams?: Array<{ codec_type?: string }> };
        return (parsed.streams || []).some((stream: { codec_type?: string }) => stream.codec_type === 'audio');
      } catch {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

let drawtextSupport: Promise<boolean> | null = null;

/**
 * The bundled ffmpeg-static build ships libass but not the drawtext filter.
 * Callers that draw titles use this to pick drawtext or an ASS/libass fallback.
 */
export function ffmpegSupportsDrawtext(): Promise<boolean> {
  if (!drawtextSupport) {
    drawtextSupport = runFfmpeg(['-hide_banner', '-filters'], 15_000)
      .then(({ stdout }) => /\sdrawtext\s/.test(stdout))
      .catch(() => false);
  }
  return drawtextSupport;
}
