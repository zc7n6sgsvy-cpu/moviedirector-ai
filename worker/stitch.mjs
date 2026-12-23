/**
 * Normalize heterogeneous episode clips before concat.
 * Silent sources get a 48kHz stereo bed so loudnorm never sees a missing audio track.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';

const execFileAsync = promisify(execFile);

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

export async function downloadFile(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed ${url}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(dest, buf);
}

export async function mediaHasAudioStream(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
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
    return String(stdout || '').trim().length > 0;
  } catch {
    return false;
  }
}

function canvasScaleFilter(width, height) {
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=24,format=yuv420p`;
}

export async function normalizeClipFile(srcPath, destPath, opts = {}) {
  const width = Number(opts.width) || 1920;
  const height = Number(opts.height) || 1080;
  const loudness = opts.loudness || { i: -16, tp: -1.5, lra: 11 };
  const scale = canvasScaleFilter(width, height);
  const hasAudio = await mediaHasAudioStream(srcPath);
  if (hasAudio) {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      srcPath,
      '-vf',
      scale,
      '-af',
      `loudnorm=I=${loudness.i}:TP=${loudness.tp}:LRA=${loudness.lra}`,
      ...UNIFORM_VIDEO_ARGS,
      ...UNIFORM_AUDIO_ARGS,
      destPath,
    ]);
    return destPath;
  }
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    srcPath,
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
    destPath,
  ]);
  return destPath;
}

export async function stitchClips(clipUrls, outputPath, workDir, opts = {}) {
  const fetchMedia = opts.fetchMedia || downloadFile;
  const width = Number(opts.width) || 1920;
  const height = Number(opts.height) || 1080;
  const listPath = path.join(workDir, 'clips.txt');
  const lines = [];
  for (let i = 0; i < clipUrls.length; i++) {
    const rawPath = path.join(workDir, `clip_${String(i).padStart(3, '0')}.mp4`);
    const normPath = path.join(workDir, `norm_${String(i).padStart(3, '0')}.mp4`);
    await fetchMedia(clipUrls[i], rawPath);
    await normalizeClipFile(rawPath, normPath, { width, height, loudness: opts.loudness });
    lines.push(`file '${normPath.replace(/'/g, "'\\''")}'`);
  }
  await fs.writeFile(listPath, lines.join('\n'));
  await execFileAsync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath]);
}
