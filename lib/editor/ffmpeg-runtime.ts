import { spawn } from 'child_process';

export function runCommand(
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
  return runCommand('ffmpeg', args, { timeoutMs });
}

export function runFfmpegBuffer(args: string[], timeoutMs = 60_000): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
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

export function runFfprobe(args: string[], timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  return runCommand('ffprobe', args, { timeoutMs });
}

export function ffmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

export function ffprobeAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-version'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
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
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}
