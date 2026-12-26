import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Project } from '../lib/types';
import {
  buildMasterEpisodePlan,
  mediaHasAudioStream,
  renderMasterEpisodeFile,
  type MasterEpisodePlan,
} from '../lib/master-render';
import { buildBrandWatermarkFilter, type BrandWatermarkPosition } from '../lib/brand-watermark';
import { isHttpsUrl } from '../lib/safe-url';

const ARTIFACT_DIR = '/opt/cursor/artifacts';
const POSITIONS: BrandWatermarkPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const LOGO_URL = 'https://cdn.example/brand-watermark.png';
const MISSING_LOGO_URL = 'https://cdn.example/missing-logo.png';
const SAMPLE_TIME_SEC = 4;
const DURATION_TOLERANCE_SEC = 0.75;

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
};

type ProbeResult = {
  streams: ProbeStream[];
  format?: { duration?: string; format_name?: string };
};

type Rgb = { r: number; g: number; b: number };

function run(cmd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-800)}`));
    });
  });
}

async function commandAvailable(cmd: string): Promise<boolean> {
  try {
    await run(cmd, ['-version']);
    return true;
  } catch {
    return false;
  }
}

async function ffprobeJson(filePath: string): Promise<ProbeResult> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    filePath,
  ]);
  return JSON.parse(stdout) as ProbeResult;
}

function parseFps(value?: string): number {
  if (!value) return 0;
  const [num, den] = value.split('/').map(Number);
  if (!den) return num || 0;
  return num / den;
}

function mediaUrl(name: string): string {
  return `https://cdn.example/e2e/${name}`;
}

function threeSceneProject(files: Record<string, string>): Project {
  return {
    id: 'p-e2e',
    title: 'Harbor Night',
    type: 'sitcom',
    logline: 'A three-scene night shoot.',
    berserker: false,
    format: 'show',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generationSettings: { aspectRatio: '16:9' },
    episodes: [{ id: 'ep-1', number: 1, title: 'Pilot', sceneIds: ['sc-1', 'sc-2', 'sc-3'] }],
    scenes: [
      { id: 'sc-1', number: 1, title: 'Scene 1', shotIds: ['sh-1', 'sh-2'], episodeId: 'ep-1' },
      { id: 'sc-2', number: 2, title: 'Scene 2', shotIds: ['sh-3', 'sh-4'], episodeId: 'ep-1' },
      { id: 'sc-3', number: 3, title: 'Scene 3', shotIds: ['sh-5'], episodeId: 'ep-1' },
    ],
    shots: [
      {
        id: 'sh-5',
        number: 1,
        description: 'Scene 3 closer',
        camera: 'Wide',
        duration: 2,
        sceneId: 'sc-3',
        episodeId: 'ep-1',
        videoUrl: mediaUrl('shot5.mp4'),
      },
      {
        id: 'sh-2',
        number: 2,
        description: 'Scene 1 silent coverage',
        camera: 'Handheld',
        duration: 2,
        sceneId: 'sc-1',
        episodeId: 'ep-1',
        videoUrl: mediaUrl('shot2.mp4'),
      },
      {
        id: 'sh-4',
        number: 2,
        description: 'Scene 2 insert',
        camera: 'Close',
        duration: 2,
        sceneId: 'sc-2',
        episodeId: 'ep-1',
        videoUrl: mediaUrl('shot4.mp4'),
      },
      {
        id: 'sh-1',
        number: 1,
        description: 'Scene 1 opener coverage',
        camera: 'Wide',
        duration: 2,
        sceneId: 'sc-1',
        episodeId: 'ep-1',
        videoUrl: mediaUrl('shot1.mp4'),
      },
      {
        id: 'sh-3',
        number: 1,
        description: 'Scene 2 still frame',
        camera: 'Locked-off',
        duration: 2,
        sceneId: 'sc-2',
        episodeId: 'ep-1',
        imageUrl: mediaUrl('shot3.png'),
      },
    ],
  };
}

function localResolver(files: Record<string, string>) {
  return async (url: string, dest: string) => {
    const src = files[url];
    if (!src) throw new Error(`No local fixture for ${url}`);
    await copyFile(src, dest);
  };
}

async function extractRgbFrame(videoPath: string, timeSec: number, width: number, height: number): Promise<Buffer> {
  const rawPath = `${videoPath}.${timeSec}.rgb`;
  await run('ffmpeg', [
    '-y',
    '-ss',
    String(timeSec),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    rawPath,
  ]);
  const buf = await readFile(rawPath);
  assert.equal(buf.length, width * height * 3);
  return buf;
}

async function extractPngFrame(videoPath: string, timeSec: number, dest: string): Promise<void> {
  await run('ffmpeg', [
    '-y',
    '-ss',
    String(timeSec),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    dest,
  ]);
}

function pixelAt(buf: Buffer, width: number, x: number, y: number): Rgb {
  const i = (y * width + x) * 3;
  return { r: buf[i], g: buf[i + 1], b: buf[i + 2] };
}

function regionMean(buf: Buffer, width: number, x0: number, y0: number, w: number, h: number): Rgb {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const px = pixelAt(buf, width, x, y);
      r += px.r;
      g += px.g;
      b += px.b;
      n += 1;
    }
  }
  return { r: r / n, g: g / n, b: b / n };
}

function magentaScore(rgb: Rgb): number {
  return rgb.r + rgb.b - 2 * rgb.g;
}

function brightness(rgb: Rgb): number {
  return (rgb.r + rgb.g + rgb.b) / 3;
}

function watermarkBox(
  plan: MasterEpisodePlan,
  position: BrandWatermarkPosition,
  scale: number
): { x: number; y: number; w: number; h: number } {
  const built = buildBrandWatermarkFilter({
    videoWidth: plan.width,
    videoHeight: plan.height,
    scale,
    opacity: 0.75,
    position,
  });
  const w = built.markWidth;
  const h = built.markWidth;
  const x = position.endsWith('right') ? plan.width - w - built.margin : built.margin;
  const y = position.startsWith('bottom') ? plan.height - h - built.margin : built.margin;
  return { x, y, w, h };
}

function oppositeCorner(position: BrandWatermarkPosition): BrandWatermarkPosition {
  if (position === 'top-left') return 'bottom-right';
  if (position === 'top-right') return 'bottom-left';
  if (position === 'bottom-left') return 'top-right';
  return 'top-left';
}

async function writeMaster(buffer: Buffer, dest: string) {
  await writeFile(dest, buffer);
}

async function assertPlayableMaster(filePath: string, plan: MasterEpisodePlan, expectedDuration: number) {
  const probe = await ffprobeJson(filePath);
  const video = probe.streams.filter((stream) => stream.codec_type === 'video');
  const audio = probe.streams.filter((stream) => stream.codec_type === 'audio');
  assert.equal(probe.streams.length, 2, 'expected exactly 1 video + 1 audio stream');
  assert.equal(video.length, 1);
  assert.equal(audio.length, 1);
  assert.equal(video[0].codec_name, 'h264');
  assert.equal(audio[0].codec_name, 'aac');
  assert.equal(video[0].width, plan.width);
  assert.equal(video[0].height, plan.height);
  assert.equal(Number(audio[0].sample_rate), 48000);
  assert.equal(audio[0].channels, 2);
  const fps = parseFps(video[0].avg_frame_rate || video[0].r_frame_rate);
  assert.ok(Math.abs(fps - 24) < 0.05, `expected 24 fps, got ${fps}`);
  const duration = Number(probe.format?.duration || video[0].duration || 0);
  assert.ok(
    Math.abs(duration - expectedDuration) <= DURATION_TOLERANCE_SEC,
    `duration ${duration}s not within ${DURATION_TOLERANCE_SEC}s of ${expectedDuration}s`
  );
  assert.match(String(probe.format?.format_name || ''), /mp4/);
  return { probe, duration, fps };
}

describe('full-episode multi-scene FFmpeg stitch', () => {
  let ffmpegOk = false;
  let workDir = '';
  let files: Record<string, string> = {};
  let plan: MasterEpisodePlan;
  let expectedDuration = 0;
  const rendered: Record<string, string> = {};

  before(async () => {
    ffmpegOk = (await commandAvailable('ffmpeg')) && (await commandAvailable('ffprobe'));
    if (!ffmpegOk) return;

    workDir = await mkdtemp(path.join(os.tmpdir(), 'md-e2e-'));
    const shot1 = path.join(workDir, 'shot1.mp4');
    const shot2 = path.join(workDir, 'shot2.mp4');
    const shot3 = path.join(workDir, 'shot3.png');
    const shot4 = path.join(workDir, 'shot4.mp4');
    const shot5 = path.join(workDir, 'shot5.mp4');
    const logo = path.join(workDir, 'brand-watermark.png');

    await run('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x1d4ed8:s=1280x720:d=2:r=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      shot1,
    ]);
    await run('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x15803d:s=854x480:d=2:r=30',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-an',
      shot2,
    ]);
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0xea580c:s=1280x720', '-frames:v', '1', shot3]);
    await run('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x7e22ce:s=1920x1080:d=2:r=25',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=660:sample_rate=48000:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-ac',
      '1',
      '-shortest',
      shot4,
    ]);
    await run('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x0f766e:s=1280x720:d=2:r=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:sample_rate=48000:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      shot5,
    ]);
    await run('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xff00aa:s=512x512',
      '-vf',
      "drawtext=text='MD':fontcolor=white:fontsize=220:x=(w-text_w)/2:y=(h-text_h)/2",
      '-frames:v',
      '1',
      logo,
    ]);

    assert.equal(await mediaHasAudioStream(shot1), true);
    assert.equal(await mediaHasAudioStream(shot2), false);
    assert.equal(await mediaHasAudioStream(shot4), true);
    assert.equal(await mediaHasAudioStream(shot5), true);

    files = {
      [mediaUrl('shot1.mp4')]: shot1,
      [mediaUrl('shot2.mp4')]: shot2,
      [mediaUrl('shot3.png')]: shot3,
      [mediaUrl('shot4.mp4')]: shot4,
      [mediaUrl('shot5.mp4')]: shot5,
      [LOGO_URL]: logo,
    };

    const project = threeSceneProject(files);
    plan = buildMasterEpisodePlan({
      project,
      episodeId: 'ep-1',
      includeOpener: true,
      includeCredits: true,
      creditsDurationSec: 3,
      crew: [{ name: 'A. Director', role: 'Director' }],
    });
    expectedDuration = plan.segments.reduce((sum, segment) => sum + segment.durationSec, 0);
  });

  after(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
  });

  it('keeps production media loading on https and preserves Scene 1 → 2 → 3 shot order', async () => {
    if (!ffmpegOk) return;
    assert.equal(isHttpsUrl('http://cdn.example/shot1.mp4'), false);
    await assert.rejects(
      () =>
        renderMasterEpisodeFile({
          ...plan,
          segments: plan.segments.map((segment) =>
            segment.videoUrl ? { ...segment, videoUrl: 'http://cdn.example/shot1.mp4' } : segment
          ),
        }),
      /non-https/
    );

    const program = plan.segments.filter((segment) => segment.kind === 'program' || segment.kind === 'still');
    assert.deepEqual(
      program.map((segment) => segment.id),
      ['shot-sh-1', 'shot-sh-2', 'shot-sh-3', 'shot-sh-4', 'shot-sh-5']
    );
    assert.equal(plan.segments[0].kind, 'opener');
    assert.equal(plan.segments[0].durationSec, 3.5);
    assert.equal(plan.segments.at(-1)?.kind, 'credits');
    assert.equal(plan.segments.at(-1)?.durationSec, 3);
    assert.equal(expectedDuration, 16.5);
    assert.equal(plan.width, 1920);
    assert.equal(plan.height, 1080);
  });

  it('renders a silent-safe 3-scene master with Brand Watermark in all 4 corners', async () => {
    if (!ffmpegOk) return;
    const fetchMedia = localResolver(files);
    const scale = 0.22;

    for (const position of POSITIONS) {
      const result = await renderMasterEpisodeFile(
        plan,
        {
          settings: {
            enabled: true,
            imageUrl: LOGO_URL,
            position,
            opacity: 0.9,
            scale,
          },
          override: 'on',
        },
        { fetchMedia }
      );
      assert.equal(result.watermark.watermarkApplied, true);
      assert.equal(result.watermark.watermarkPosition, position);
      const outPath = path.join(workDir, `master-${position}.mp4`);
      await writeMaster(result.buffer, outPath);
      rendered[position] = outPath;
      await assertPlayableMaster(outPath, plan, expectedDuration);

      const frame = await extractRgbFrame(outPath, SAMPLE_TIME_SEC, plan.width, plan.height);
      const mark = watermarkBox(plan, position, scale);
      const other = watermarkBox(plan, oppositeCorner(position), scale);
      const inset = 24;
      const markedMean = regionMean(frame, plan.width, mark.x + inset, mark.y + inset, mark.w - inset * 2, mark.h - inset * 2);
      const cleanMean = regionMean(frame, plan.width, other.x + inset, other.y + inset, other.w - inset * 2, other.h - inset * 2);
      assert.ok(
        magentaScore(markedMean) > magentaScore(cleanMean) + 40,
        `${position} watermark region should be visibly magenta vs the opposite corner`
      );
    }
  });

  it('shows a visible blend difference between 25% and 90% watermark opacity', async () => {
    if (!ffmpegOk) return;
    const fetchMedia = localResolver(files);
    const scale = 0.22;
    const position: BrandWatermarkPosition = 'bottom-right';
    const scores: Record<string, { magenta: number; brightness: number; path: string }> = {};

    for (const opacity of [0.25, 0.9]) {
      const result = await renderMasterEpisodeFile(
        plan,
        {
          settings: {
            enabled: true,
            imageUrl: LOGO_URL,
            position,
            opacity,
            scale,
          },
          override: 'on',
        },
        { fetchMedia }
      );
      assert.equal(result.watermark.watermarkApplied, true);
      assert.equal(result.watermark.watermarkOpacity, opacity);
      const outPath = path.join(workDir, `master-opacity-${opacity}.mp4`);
      await writeMaster(result.buffer, outPath);
      rendered[`opacity-${opacity}`] = outPath;
      await assertPlayableMaster(outPath, plan, expectedDuration);
      const frame = await extractRgbFrame(outPath, SAMPLE_TIME_SEC, plan.width, plan.height);
      const mark = watermarkBox(plan, position, scale);
      const mean = regionMean(frame, plan.width, mark.x + 24, mark.y + 24, mark.w - 48, mark.h - 48);
      scores[String(opacity)] = { magenta: magentaScore(mean), brightness: brightness(mean), path: outPath };
    }

    assert.ok(
      scores['0.9'].magenta > scores['0.25'].magenta + 25,
      `90% opacity magenta ${scores['0.9'].magenta} should exceed 25% ${scores['0.25'].magenta}`
    );
    assert.ok(
      Math.abs(scores['0.9'].brightness - scores['0.25'].brightness) > 8,
      'watermark region brightness should differ between 25% and 90% opacity'
    );
  });

  it('renders a clean master when Brand Watermark is off', async () => {
    if (!ffmpegOk) return;
    const result = await renderMasterEpisodeFile(
      plan,
      {
        settings: {
          enabled: true,
          imageUrl: LOGO_URL,
          position: 'bottom-right',
          opacity: 0.9,
          scale: 0.22,
        },
        override: 'off',
      },
      { fetchMedia: localResolver(files) }
    );
    assert.equal(result.watermark.watermarkApplied, false);
    const outPath = path.join(workDir, 'master-off.mp4');
    await writeMaster(result.buffer, outPath);
    rendered.off = outPath;
    await assertPlayableMaster(outPath, plan, expectedDuration);

    const frame = await extractRgbFrame(outPath, SAMPLE_TIME_SEC, plan.width, plan.height);
    const mark = watermarkBox(plan, 'bottom-right', 0.22);
    const other = watermarkBox(plan, 'top-left', 0.22);
    const markedMean = regionMean(frame, plan.width, mark.x + 24, mark.y + 24, mark.w - 48, mark.h - 48);
    const cleanMean = regionMean(frame, plan.width, other.x + 24, other.y + 24, other.w - 48, other.h - 48);
    assert.ok(
      Math.abs(magentaScore(markedMean) - magentaScore(cleanMean)) < 18,
      'clean master corners should not carry watermark magenta'
    );
  });

  it('falls back to a valid stitched episode when the watermark logo cannot load', async () => {
    if (!ffmpegOk) return;
    const fetchMedia = async (url: string, dest: string) => {
      if (url === MISSING_LOGO_URL) throw new Error('logo fetch failed');
      return localResolver(files)(url, dest);
    };
    const result = await renderMasterEpisodeFile(
      plan,
      {
        settings: {
          enabled: true,
          imageUrl: MISSING_LOGO_URL,
          position: 'top-left',
          opacity: 0.75,
          scale: 0.22,
        },
        override: 'on',
      },
      { fetchMedia }
    );
    assert.equal(result.watermark.watermarkApplied, false);
    const outPath = path.join(workDir, 'master-missing-logo.mp4');
    await writeMaster(result.buffer, outPath);
    rendered.missing = outPath;
    const metrics = await assertPlayableMaster(outPath, plan, expectedDuration);
    assert.ok(metrics.duration > 15);
  });

  it('normalizes heterogeneous worker clips, including a silent source, before concat', async () => {
    if (!ffmpegOk) return;
    const { stitchClips } = await import('../worker/stitch.mjs');
    const clipUrls = [mediaUrl('shot1.mp4'), mediaUrl('shot2.mp4'), mediaUrl('shot4.mp4')];
    const outputPath = path.join(workDir, 'worker-stitch.mp4');
    await stitchClips(clipUrls, outputPath, workDir, {
      width: 1920,
      height: 1080,
      fetchMedia: localResolver(files),
    });
    const probe = await ffprobeJson(outputPath);
    const video = probe.streams.find((stream) => stream.codec_type === 'video');
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    assert.equal(video?.codec_name, 'h264');
    assert.equal(video?.width, 1920);
    assert.equal(video?.height, 1080);
    assert.equal(audio?.codec_name, 'aac');
    assert.equal(Number(audio?.sample_rate), 48000);
    assert.equal(audio?.channels, 2);
    const duration = Number(probe.format?.duration || 0);
    assert.ok(Math.abs(duration - 6) <= DURATION_TOLERANCE_SEC, `worker stitch duration ${duration}`);
  });

  it('writes visual proof frames for watermark corners, opacity, and the clean master', async () => {
    if (!ffmpegOk) return;
    if (!existsSync(ARTIFACT_DIR)) await mkdir(ARTIFACT_DIR, { recursive: true });
    const frameDir = path.join(workDir, 'proofs');
    await mkdir(frameDir, { recursive: true });

    const cornerFrames: string[] = [];
    for (const position of POSITIONS) {
      const src = rendered[position];
      assert.ok(src, `missing render for ${position}`);
      const dest = path.join(frameDir, `${position}.png`);
      await extractPngFrame(src, SAMPLE_TIME_SEC, dest);
      const labeled = path.join(frameDir, `${position}-labeled.png`);
      await run('ffmpeg', [
        '-y',
        '-i',
        dest,
        '-vf',
        `scale=960:540,drawtext=text='${position}':fontcolor=white:fontsize=28:x=24:y=24:box=1:boxcolor=black@0.55`,
        labeled,
      ]);
      cornerFrames.push(labeled);
    }

    const sheet = path.join(ARTIFACT_DIR, 'episode_watermark_4corners.png');
    await run('ffmpeg', [
      '-y',
      '-i',
      cornerFrames[0],
      '-i',
      cornerFrames[1],
      '-i',
      cornerFrames[2],
      '-i',
      cornerFrames[3],
      '-filter_complex',
      '[0][1]hstack=inputs=2[top];[2][3]hstack=inputs=2[bot];[top][bot]vstack=inputs=2',
      sheet,
    ]);

    const opacityFrames: Array<{ src: string; label: string; dest: string }> = [
      { src: rendered['opacity-0.25'], label: 'opacity 25%', dest: path.join(frameDir, 'op25.png') },
      { src: rendered['opacity-0.9'], label: 'opacity 90%', dest: path.join(frameDir, 'op90.png') },
      { src: rendered.off, label: 'watermark off', dest: path.join(frameDir, 'off.png') },
    ];
    for (const row of opacityFrames) {
      assert.ok(row.src, `missing render for ${row.label}`);
      const raw = `${row.dest}.raw.png`;
      await extractPngFrame(row.src, SAMPLE_TIME_SEC, raw);
      await run('ffmpeg', [
        '-y',
        '-i',
        raw,
        '-vf',
        `scale=960:540,drawtext=text='${row.label}':fontcolor=white:fontsize=28:x=24:y=24:box=1:boxcolor=black@0.55`,
        row.dest,
      ]);
    }
    const compare = path.join(ARTIFACT_DIR, 'episode_watermark_transparency_and_off.png');
    await run('ffmpeg', [
      '-y',
      '-i',
      opacityFrames[0].dest,
      '-i',
      opacityFrames[1].dest,
      '-i',
      opacityFrames[2].dest,
      '-filter_complex',
      '[0][1][2]hstack=inputs=3',
      compare,
    ]);

    assert.equal(existsSync(sheet), true);
    assert.equal(existsSync(compare), true);
  });
});
