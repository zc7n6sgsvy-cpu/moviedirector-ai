/**
 * Episode opening sequence: title treatment, locked-cast cards, and a composed theme.
 * Used by the master episode export so the downloaded cut starts with the intro.
 */

import { spawn } from 'child_process';
import { writeFile } from 'fs/promises';
import path from 'path';
import type { Character, Project } from '@/lib/types';
import { characterRefUrls } from '@/lib/continuity-refs';
import { ffmpegBinary, ffmpegSupportsDrawtext } from '@/lib/editor/ffmpeg-runtime';
import { briefForCue, renderCustomMusicWav } from '@/lib/custom-music-render';
import type { SoundtrackCue } from '@/lib/soundtrack';

export type OpeningCastMember = {
  id: string;
  name: string;
  role?: string;
  imageUrl?: string;
  locked: boolean;
};

export type OpeningMediaLoader = (url: string, dest: string) => Promise<void>;

const TITLE_SEC = 3.5;
const CAST_SEC = 2;
const MAX_CAST = 4;

const UNIFORM_VIDEO_ARGS = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24', '-video_track_timescale', '24000'];
const UNIFORM_AUDIO_ARGS = ['-c:a', 'aac', '-ar', '48000', '-ac', '2'];

export function lockedCastForOpening(project: Project): OpeningCastMember[] {
  const characters = project.characters || [];
  const locked = characters.filter((character) => character.consistencyLock?.locked);
  const pool = locked.length ? locked : characters.filter((character) => characterRefUrls(character).length > 0);
  return pool.slice(0, MAX_CAST).map((character) => castMember(character));
}

function castMember(character: Character): OpeningCastMember {
  const refs = characterRefUrls(character);
  return {
    id: character.id,
    name: character.name,
    role: character.role,
    imageUrl: refs[0],
    locked: Boolean(character.consistencyLock?.locked),
  };
}

export function openingSequenceDurationSec(castCount: number, requested?: number): number {
  if (typeof requested === 'number' && requested > 0 && requested <= 3.2) return requested;
  const n = Math.min(MAX_CAST, Math.max(0, castCount));
  const natural = TITLE_SEC + n * CAST_SEC;
  if (typeof requested === 'number' && requested > 0) return requested;
  return natural;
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

function escapeDrawtext(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

async function writeAss(file: string, lines: Array<{ text: string; size: number; y: number }>, width: number, height: number) {
  const events = lines
    .map((line) => {
      const safe = line.text.replace(/\\/g, '').replace(/[{}]/g, '').replace(/\r?\n/g, ' ').slice(0, 80);
      return `Dialogue: 0,0:00:00.00,9:59:59.00,Title,,0,0,0,,{\\fs${line.size}\\pos(${Math.round(width / 2)},${line.y})}${safe}`;
    })
    .join('\n');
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
    'Style: Title,DejaVu Sans,42,&H00F0E6C8&,&H000000FF&,&H00000000&,&H64000000&,0,0,0,0,100,100,0,0,1,2,0,5,20,20,20,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    events,
    '',
  ].join('\n');
  await writeFile(file, content, 'utf8');
}

async function titleFilter(
  workDir: string,
  stem: string,
  width: number,
  height: number,
  lines: Array<{ text: string; size: number; yExpr: string; y: number }>
): Promise<string> {
  if (await ffmpegSupportsDrawtext()) {
    const draws = lines
      .map(
        (line) =>
          `drawtext=text='${escapeDrawtext(line.text).slice(0, 80)}':fontcolor=0xF0E6C8:fontsize=${line.size}:x=(w-text_w)/2:y=${line.yExpr}`
      )
      .join(',');
    return `${draws},fps=24,format=yuv420p`;
  }
  const assFile = path.join(workDir, `${stem}.ass`);
  await writeAss(
    assFile,
    lines.map((line) => ({ text: line.text, size: line.size, y: line.y })),
    width,
    height
  );
  const assPath = assFile.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `ass=filename='${assPath}',fps=24,format=yuv420p`;
}

async function renderColorCard(opts: {
  workDir: string;
  stem: string;
  width: number;
  height: number;
  durationSec: number;
  color: string;
  lines: Array<{ text: string; size: number; yExpr: string; y: number }>;
}): Promise<string> {
  const out = path.join(opts.workDir, `${opts.stem}.mp4`);
  const vf = await titleFilter(opts.workDir, opts.stem, opts.width, opts.height, opts.lines);
  await runFfmpeg([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${opts.color}:s=${opts.width}x${opts.height}:d=${opts.durationSec}:r=24`,
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=48000:cl=stereo:d=${opts.durationSec}`,
    '-vf',
    vf,
    ...UNIFORM_VIDEO_ARGS,
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    out,
  ]);
  return out;
}

async function renderCastCard(opts: {
  workDir: string;
  stem: string;
  width: number;
  height: number;
  durationSec: number;
  member: OpeningCastMember;
  fetchMedia: OpeningMediaLoader;
}): Promise<string> {
  const out = path.join(opts.workDir, `${opts.stem}.mp4`);
  const label = opts.member.role ? `${opts.member.name}  ·  ${opts.member.role}` : opts.member.name;
  const lines = [{ text: label, size: 36, yExpr: 'h-text_h-72', y: opts.height - 90 }];
  if (opts.member.imageUrl) {
    try {
      const src = path.join(opts.workDir, `${opts.stem}.img`);
      await opts.fetchMedia(opts.member.imageUrl, src);
      const vfBase = `scale=${opts.width}:${opts.height}:force_original_aspect_ratio=decrease,pad=${opts.width}:${opts.height}:(ow-iw)/2:(oh-ih)/2`;
      const text = await titleFilter(opts.workDir, opts.stem, opts.width, opts.height, lines);
      await runFfmpeg([
        '-y',
        '-loop',
        '1',
        '-i',
        src,
        '-f',
        'lavfi',
        '-i',
        `anullsrc=r=48000:cl=stereo:d=${opts.durationSec}`,
        '-vf',
        `${vfBase},${text}`,
        '-t',
        String(opts.durationSec),
        ...UNIFORM_VIDEO_ARGS,
        ...UNIFORM_AUDIO_ARGS,
        '-shortest',
        out,
      ]);
      return out;
    } catch (err) {
      console.warn(
        'Opening cast plate skipped; using a name card for this locked character.',
        err instanceof Error ? err.message : err
      );
    }
  }
  return renderColorCard({
    workDir: opts.workDir,
    stem: opts.stem,
    width: opts.width,
    height: opts.height,
    durationSec: opts.durationSec,
    color: '0x1a1020',
    lines: [
      { text: opts.member.name, size: 48, yExpr: '(h-text_h)/2-20', y: Math.round(opts.height / 2 - 20) },
      { text: opts.member.role || 'Cast', size: 28, yExpr: '(h-text_h)/2+36', y: Math.round(opts.height / 2 + 36) },
    ],
  });
}

async function concatParts(workDir: string, parts: string[], dest: string) {
  const listPath = path.join(workDir, 'opening-concat.txt');
  await writeFile(listPath, parts.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n'));
  await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', dest]);
}

async function muxTheme(workDir: string, picture: string, themeWav: string, dest: string, durationSec: number) {
  await runFfmpeg([
    '-y',
    '-i',
    picture,
    '-i',
    themeWav,
    '-filter_complex',
    `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${durationSec},afade=t=in:st=0:d=0.2,afade=t=out:st=${Math.max(0.2, durationSec - 0.8)}:d=0.8[a]`,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    ...UNIFORM_AUDIO_ARGS,
    '-shortest',
    dest,
  ]);
}

export async function renderOpeningSequence(opts: {
  workDir: string;
  index: number;
  width: number;
  height: number;
  showTitle: string;
  episodeTitle: string;
  durationSec: number;
  cast: OpeningCastMember[];
  fetchMedia: OpeningMediaLoader;
  bakeTheme: boolean;
  themeCue?: SoundtrackCue;
  themeAudioPath?: string;
}): Promise<string> {
  const durationSec = Math.max(1.5, opts.durationSec);
  const cast = durationSec > 3.2 ? opts.cast.slice(0, MAX_CAST) : [];
  const titleDur = cast.length ? Math.min(TITLE_SEC, Math.max(1.6, durationSec - cast.length * 1.2)) : durationSec;
  const remain = Math.max(0, durationSec - titleDur);
  const castDur = cast.length ? remain / cast.length : 0;
  const parts: string[] = [];

  parts.push(
    await renderColorCard({
      workDir: opts.workDir,
      stem: `open_title_${opts.index}`,
      width: opts.width,
      height: opts.height,
      durationSec: titleDur,
      color: '0x120c14',
      lines: [
        { text: opts.showTitle, size: 54, yExpr: '(h-text_h)/2-28', y: Math.round(opts.height / 2 - 28) },
        { text: opts.episodeTitle, size: 28, yExpr: '(h-text_h)/2+32', y: Math.round(opts.height / 2 + 32) },
      ],
    })
  );

  for (let i = 0; i < cast.length; i++) {
    parts.push(
      await renderCastCard({
        workDir: opts.workDir,
        stem: `open_cast_${opts.index}_${i}`,
        width: opts.width,
        height: opts.height,
        durationSec: Math.max(0.8, castDur),
        member: cast[i],
        fetchMedia: opts.fetchMedia,
      })
    );
  }

  const silent = path.join(opts.workDir, `opening_${opts.index}.mp4`);
  if (parts.length === 1) {
    await runFfmpeg(['-y', '-i', parts[0], '-c', 'copy', silent]);
  } else {
    await concatParts(opts.workDir, parts, silent);
  }

  if (!opts.bakeTheme) return silent;

  const themeWav = opts.themeAudioPath || path.join(opts.workDir, `opening_theme_${opts.index}.wav`);
  if (!opts.themeAudioPath) {
    await renderCustomMusicWav(briefForCue(opts.themeCue, 'opening', `${opts.showTitle} opening theme`), themeWav);
  }
  const scored = path.join(opts.workDir, `opening_scored_${opts.index}.mp4`);
  await muxTheme(opts.workDir, silent, themeWav, scored, durationSec);
  return scored;
}
