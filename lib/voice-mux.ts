/**
 * Attach a generated voice line (VO or dub) to a shot clip with ffmpeg.
 *
 * - Video is stream-copied (-c:v copy): picture is never re-encoded or altered.
 * - preserveOtherAudio (default): the line is mixed over the clip's existing audio.
 * - mode 'dub' + preserveOtherAudio=false: the clip audio is muted only inside
 *   [startSec, endSec] (or the line's own length) and the line replaces it there.
 * - Clips without audio get a silent bed so the line still lands.
 */

import { spawn } from 'child_process';
import { mediaHasAudioStream } from '@/lib/master-render';

export type VoiceMuxOptions = {
  videoPath: string;
  voicePath: string;
  outputPath: string;
  mode?: 'vo' | 'dub';
  preserveOtherAudio?: boolean;
  startSec?: number;
  endSec?: number;
  /** Length of the voice line, used when endSec is omitted in replace mode */
  voiceDurationSec?: number;
};

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += String(c)));
    child.stderr.on('data', (c) => (err += String(c)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.slice(-800) || `${cmd} exited ${code}`))));
  });
}

export async function probeDurationSec(filePath: string): Promise<number> {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath]);
  const n = Number(out.trim());
  return Number.isFinite(n) ? n : 0;
}

export function buildVoiceMuxArgs(opts: VoiceMuxOptions & { clipHasAudio: boolean; clipDurationSec: number }): string[] {
  const mode = opts.mode || 'vo';
  const preserve = opts.preserveOtherAudio !== false;
  const start = Math.max(0, opts.startSec || 0);
  const delayMs = Math.round(start * 1000);
  const replace = mode === 'dub' && !preserve;
  const end =
    opts.endSec !== undefined
      ? opts.endSec
      : start + (opts.voiceDurationSec && opts.voiceDurationSec > 0 ? opts.voiceDurationSec : opts.clipDurationSec);

  const inputs = ['-y', '-i', opts.videoPath];
  let baseLabel = '[0:a]';
  if (!opts.clipHasAudio) {
    inputs.push('-f', 'lavfi', '-t', String(Math.max(0.1, opts.clipDurationSec)), '-i', 'anullsrc=r=48000:cl=stereo');
    baseLabel = '[1:a]';
  }
  const voiceIndex = opts.clipHasAudio ? 1 : 2;
  inputs.push('-i', opts.voicePath);

  const base = `${baseLabel}aresample=48000,aformat=channel_layouts=stereo${
    replace ? `,volume=enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':volume=0` : ''
  }[base]`;
  const voice = `[${voiceIndex}:a]aresample=48000,aformat=channel_layouts=stereo${
    delayMs ? `,adelay=${delayMs}|${delayMs}` : ''
  }[vo]`;
  const filter = `${base};${voice};[base][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`;

  return [
    ...inputs,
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
    '-t',
    String(opts.clipDurationSec),
    '-movflags',
    '+faststart',
    opts.outputPath,
  ];
}

export async function muxVoiceOntoClip(opts: VoiceMuxOptions): Promise<{ outputPath: string; args: string[] }> {
  const clipHasAudio = await mediaHasAudioStream(opts.videoPath);
  const clipDurationSec = await probeDurationSec(opts.videoPath);
  const voiceDurationSec = opts.voiceDurationSec ?? (await probeDurationSec(opts.voicePath));
  const args = buildVoiceMuxArgs({ ...opts, voiceDurationSec, clipHasAudio, clipDurationSec });
  await run('ffmpeg', args);
  return { outputPath: opts.outputPath, args };
}
