import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Project } from '../lib/types';
import { parseMusicDescription } from '../lib/custom-music';
import { composeInstrumental } from '../lib/custom-music-render';
import { lockedCastForOpening, openingSequenceDurationSec } from '../lib/episode-opening';
import { buildMasterEpisodePlan, renderMasterEpisodeFile } from '../lib/master-render';
import { placeSoundtrackCues, buildTimeline } from '../lib/soundtrack-mix';
import { normalizeSoundtrackPlan } from '../lib/soundtrack';
import { exportMusicVideoFile } from '../lib/music-export';
import { addEpisodeWithCleanSlate } from '../lib/episode-hierarchy';
import { assignCharacterVoice, resolveCharacterVoice } from '../lib/voice-lock';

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

function mediaUrl(name: string): string {
  return `https://cdn.example/opening/${name}`;
}

function romanceProject(): Project {
  return {
    id: 'p-romance',
    title: 'Harbor After Rain',
    type: 'sitcom',
    logline: 'A romance in the feel of an Asian soap opera.',
    berserker: false,
    format: 'show',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generationSettings: { aspectRatio: '16:9' },
    worldBible: { tone: 'romantic soap opera, longing, rain' },
    episodes: [{ id: 'ep-1', number: 1, title: 'The First Promise', sceneIds: ['sc-1'] }],
    scenes: [{ id: 'sc-1', number: 1, title: 'Rooftop', shotIds: ['sh-1'], episodeId: 'ep-1' }],
    shots: [
      {
        id: 'sh-1',
        number: 1,
        description: 'Min-seo waits on the rain-soaked rooftop.',
        camera: 'Wide',
        duration: 2,
        sceneId: 'sc-1',
        episodeId: 'ep-1',
        videoUrl: mediaUrl('scene.mp4'),
      },
    ],
    characters: [
      {
        id: 'c-minseo',
        name: 'Min-seo',
        role: 'Lead',
        description: 'The woman who kept the letters.',
        referenceImageUrl: mediaUrl('minseo.png'),
        consistencyLock: {
          modelSheet: 'Min-seo — rain-black hair, cream coat',
          doNotChange: 'face, coat',
          referenceUrls: [mediaUrl('minseo.png')],
          locked: true,
          lockedAt: new Date().toISOString(),
        },
      },
      {
        id: 'c-jiho',
        name: 'Ji-ho',
        role: 'Lead',
        description: 'The man who missed the last train.',
        referenceImageUrl: mediaUrl('jiho.png'),
        consistencyLock: {
          modelSheet: 'Ji-ho — charcoal suit',
          doNotChange: 'face, suit',
          referenceUrls: [mediaUrl('jiho.png')],
          locked: true,
          lockedAt: new Date().toISOString(),
        },
      },
    ],
  };
}

function wavPcm(buf: Buffer): { samples: Int16Array; sampleRate: number } {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  const sampleRate = buf.readUInt32LE(24);
  const dataSize = buf.readUInt32LE(40);
  const samples = new Int16Array(dataSize / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(44 + i * 2);
  return { samples, sampleRate };
}

function windowPitchHz(samples: Int16Array, sampleRate: number, startSec: number, durSec: number): number {
  const start = Math.floor(startSec * sampleRate) * 2;
  const len = Math.floor(durSec * sampleRate);
  let bestLag = 0;
  let best = -Infinity;
  const minLag = Math.floor(sampleRate / 900);
  const maxLag = Math.floor(sampleRate / 80);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < len; i++) {
      const a = samples[start + i * 2] || 0;
      const b = samples[start + (i + lag) * 2] || 0;
      corr += a * b;
    }
    if (corr > best) {
      best = corr;
      bestLag = lag;
    }
  }
  return bestLag ? sampleRate / bestLag : 0;
}

function distinctPitches(samples: Int16Array, sampleRate: number, durationSec: number): number[] {
  const found: number[] = [];
  for (let t = 0.2; t < durationSec - 0.4; t += 0.45) {
    const hz = windowPitchHz(samples, sampleRate, t, 0.18);
    if (hz < 80) continue;
    if (!found.some((prev) => Math.abs(prev - hz) < 12)) found.push(hz);
  }
  return found;
}

async function extractRgbFrame(videoPath: string, timeSec: number, width: number, height: number): Promise<Buffer> {
  const rawPath = `${videoPath}.${timeSec}.rgb`;
  await run('ffmpeg', ['-y', '-ss', String(timeSec), '-i', videoPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', rawPath]);
  const buf = await readFile(rawPath);
  assert.equal(buf.length, width * height * 3);
  return buf;
}

function regionMean(buf: Buffer, width: number, x0: number, y0: number, w: number, h: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * width + x) * 3;
      r += buf[i];
      g += buf[i + 1];
      b += buf[i + 2];
      n += 1;
    }
  }
  return { r: r / n, g: g / n, b: b / n };
}

function volDb(file: string, start: number, dur: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      ['-hide_banner', '-ss', String(start), '-t', String(dur), '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', () => {
      const m = /mean_volume:\s*(-?[\d.]+|-inf)/.exec(stderr);
      resolve(!m || m[1] === '-inf' ? -120 : Number(m[1]));
    });
  });
}

describe('custom music briefs and local instrumental composer', () => {
  it('parses a director description into a romance opening brief', () => {
    const brief = parseMusicDescription(
      'Slow romantic piano theme for an Asian soap opera opening, longing strings',
      'opening'
    );
    assert.equal(brief.role, 'opening');
    assert.equal(brief.instrument, 'piano');
    const anime = parseMusicDescription('anime opening theme with emotional strings', 'opening');
    assert.match(anime.mood, /anime/);
    const soap = parseMusicDescription('soap opera closing theme', 'closing');
    assert.equal(soap.role, 'closing');
    assert.ok(brief.bpm <= 76);
    assert.match(brief.key, /minor/);
    assert.match(brief.mood, /romantic|melodramatic|longing/);
  });

  it('composes an instrumental theme with more than three distinct pitches and no vocal claim', () => {
    const brief = parseMusicDescription('romantic piano opening theme', 'opening', { durationSec: 8, bpm: 76 });
    const wav = composeInstrumental(brief);
    const { samples, sampleRate } = wavPcm(wav);
    assert.equal(sampleRate, 48000);
    const pitches = distinctPitches(samples, sampleRate, 8);
    assert.ok(pitches.length >= 5, `expected a melodic theme, got pitches ${pitches.join(', ')}`);
    const trailer = composeInstrumental(parseMusicDescription('rising trailer hits and strings', 'trailer', { durationSec: 6 }));
    const ending = composeInstrumental(parseMusicDescription('warm resolved ending theme', 'ending', { durationSec: 6 }));
    assert.ok(trailer.length > 1000);
    assert.ok(ending.length > 1000);
    assert.notEqual(Buffer.compare(wav.subarray(44, 2000), trailer.subarray(44, 2000)), 0);
  });

  it('places opening, trailer, mid, and ending cues on the matching parts of the timeline', () => {
    const windows = buildTimeline(
      [
        { kind: 'opener', durationSec: 7.5 },
        { kind: 'program', durationSec: 4, shotId: 'sh-1', shotNumber: 1 },
        { kind: 'credits', durationSec: 3 },
      ],
      [7.5, 4, 3]
    );
    const placed = placeSoundtrackCues(
      normalizeSoundtrackPlan({
        opening: { presetId: 'soft-romance', enabled: true },
        trailer: { presetId: 'high-energy-action', enabled: true },
        mid: [{ id: 'm1', shotId: 'sh-1', presetId: 'emotional-slice-of-life', enabled: true }],
        ending: { presetId: 'quiet-ending', enabled: true },
      }),
      windows
    );
    assert.deepEqual(
      placed.map((row) => row.slot),
      ['opening', 'trailer', 'mid', 'ending']
    );
    assert.equal(placed.find((row) => row.slot === 'trailer')?.start, 7.5);
    assert.equal(placed.find((row) => row.slot === 'ending')?.start, 11.5);
  });
});

describe('episode opening sequence in the master export', () => {
  let ffmpegOk = false;
  let workDir = '';
  let files: Record<string, string> = {};

  before(async () => {
    ffmpegOk = (await commandAvailable('ffmpeg')) && (await commandAvailable('ffprobe'));
    if (!ffmpegOk) return;
    workDir = await mkdtemp(path.join(os.tmpdir(), 'md-opening-'));
    const scene = path.join(workDir, 'scene.mp4');
    const minseo = path.join(workDir, 'minseo.png');
    const jiho = path.join(workDir, 'jiho.png');
    await run('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=0x1d4ed8:s=1280x720:d=2:r=24',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', scene,
    ]);
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0xff00aa:s=1280x720', '-frames:v', '1', minseo]);
    await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0x22d3ee:s=1280x720', '-frames:v', '1', jiho]);
    files = {
      [mediaUrl('scene.mp4')]: scene,
      [mediaUrl('minseo.png')]: minseo,
      [mediaUrl('jiho.png')]: jiho,
    };
  });

  after(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
  });

  it('builds an opening plan from the locked cast and starts the export with titles, cast, then the scene', async () => {
    if (!ffmpegOk) return;
    const project = romanceProject();
    const cast = lockedCastForOpening(project);
    assert.deepEqual(cast.map((row) => row.name), ['Min-seo', 'Ji-ho']);
    assert.equal(cast.every((row) => row.locked && row.imageUrl), true);
    const plan = buildMasterEpisodePlan({ project, episodeId: 'ep-1', includeOpener: true, includeCredits: false });
    assert.equal(plan.segments[0].kind, 'opener');
    assert.equal(plan.openingCast?.length, 2);
    assert.equal(plan.segments[0].durationSec, openingSequenceDurationSec(2));
    assert.ok(plan.soundtrack?.opening?.enabled);

    const fetchMedia = async (url: string, dest: string) => {
      const src = files[url];
      if (!src) throw new Error(`No local fixture for ${url}`);
      await copyFile(src, dest);
    };
    const rendered = await renderMasterEpisodeFile(plan, undefined, { fetchMedia });
    const outPath = path.join(workDir, 'romance-master.mp4');
    await writeFile(outPath, rendered.buffer);

    const title = regionMean(await extractRgbFrame(outPath, 0.6, plan.width, plan.height), plan.width, 40, 40, 200, 120);
    const castA = regionMean(await extractRgbFrame(outPath, 4.2, plan.width, plan.height), plan.width, 800, 300, 240, 180);
    const castB = regionMean(await extractRgbFrame(outPath, 6.2, plan.width, plan.height), plan.width, 800, 300, 240, 180);
    const scene = regionMean(
      await extractRgbFrame(outPath, plan.segments[0].durationSec + 0.6, plan.width, plan.height),
      plan.width,
      800,
      300,
      240,
      180
    );

    assert.ok(title.r + title.g + title.b < 180, 'opening starts on a dark title treatment');
    assert.ok(castA.r > 160 && castA.b > 80 && castA.g < 80, 'first locked-cast card uses Min-seo plate');
    assert.ok(castB.b > 140 && castB.g > 140 && castB.r < 120, 'second locked-cast card uses Ji-ho plate');
    assert.ok(scene.b > 140 && scene.r < 80, 'episode scene follows the opening sequence');

    const openingDb = await volDb(outPath, 0.3, 2.4);
    assert.ok(openingDb > -45, `opening theme should be audible, got ${openingDb} dB`);

    const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outPath]);
    const duration = Number(probe.stdout.trim());
    assert.ok(duration > plan.segments[0].durationSec, 'exported episode continues past the opening sequence');
  });

  it('mixes a generated custom trailer, episode, and ending instrumental into the export', async () => {
    if (!ffmpegOk) return;
    const project = romanceProject();
    const trailerWav = composeInstrumental(parseMusicDescription('rising trailer score with strings', 'trailer', { durationSec: 6 }));
    const midWav = composeInstrumental(parseMusicDescription('soft episode underscore', 'mid', { durationSec: 6 }));
    const endingWav = composeInstrumental(parseMusicDescription('warm ending theme', 'ending', { durationSec: 6 }));
    const trailerPath = path.join(workDir, 'trailer.wav');
    const midPath = path.join(workDir, 'mid.wav');
    const endingPath = path.join(workDir, 'ending.wav');
    await writeFile(trailerPath, trailerWav);
    await writeFile(midPath, midWav);
    await writeFile(endingPath, endingWav);

    project.soundtrack = normalizeSoundtrackPlan({
      opening: { presetId: 'soft-romance', enabled: true, description: 'romantic piano opening' },
      trailer: { presetId: 'high-energy-action', enabled: true, audioUrl: mediaUrl('trailer.wav'), source: 'custom' },
      mid: [{ id: 'm1', shotId: 'sh-1', presetId: 'emotional-slice-of-life', enabled: true, audioUrl: mediaUrl('mid.wav'), source: 'custom' }],
      ending: { presetId: 'quiet-ending', enabled: true, audioUrl: mediaUrl('ending.wav'), source: 'custom' },
    });

    const plan = buildMasterEpisodePlan({
      project,
      episodeId: 'ep-1',
      includeOpener: true,
      includeCredits: true,
      creditsDurationSec: 3,
    });
    const fetchMedia = async (url: string, dest: string) => {
      const local: Record<string, string> = {
        ...files,
        [mediaUrl('trailer.wav')]: trailerPath,
        [mediaUrl('mid.wav')]: midPath,
        [mediaUrl('ending.wav')]: endingPath,
      };
      const src = local[url];
      if (!src) throw new Error(`No local fixture for ${url}`);
      await copyFile(src, dest);
    };
    const rendered = await renderMasterEpisodeFile(plan, undefined, { fetchMedia });
    const outPath = path.join(workDir, 'romance-custom-music.mp4');
    await writeFile(outPath, rendered.buffer);

    const openingEnd = plan.segments[0].durationSec;
    const trailerDb = await volDb(outPath, openingEnd + 0.3, 1.2);
    const creditsStart = plan.segments.reduce((sum, segment) => sum + segment.durationSec, 0) - 3;
    const endingDb = await volDb(outPath, creditsStart + 0.4, 1.6);
    assert.ok(trailerDb > -45, `trailer/episode music should be audible after the opening, got ${trailerDb} dB`);
    assert.ok(endingDb > -45, `ending theme should be audible on the credits, got ${endingDb} dB`);
  });

  it('optionally appends a closing theme with the locked cast after the episode', async () => {
    if (!ffmpegOk) return;
    const project = romanceProject();
    project.soundtrack = normalizeSoundtrackPlan({
      opening: { presetId: 'soft-romance', enabled: true },
      closing: { presetId: 'soft-romance', enabled: true, description: 'soap opera closing theme' },
    });
    const plan = buildMasterEpisodePlan({ project, episodeId: 'ep-1', includeOpener: true, includeClosing: true });
    assert.equal(plan.segments.at(-1)?.kind, 'closing');
    const fetchMedia = async (url: string, dest: string) => {
      const src = files[url];
      if (!src) throw new Error(`No local fixture for ${url}`);
      await copyFile(src, dest);
    };
    const rendered = await renderMasterEpisodeFile(plan, undefined, { fetchMedia });
    const outPath = path.join(workDir, 'romance-closing.mp4');
    await writeFile(outPath, rendered.buffer);
    const total = plan.segments.reduce((sum, segment) => sum + segment.durationSec, 0);
    const closingDb = await volDb(outPath, total - 2.2, 1.4);
    assert.ok(closingDb > -45, `closing theme should be audible at the end, got ${closingDb} dB`);
  });

  it('exports a music video and a commercial ad as one picture-plus-music file', async () => {
    if (!ffmpegOk) return;
    const videoPath = files[mediaUrl('scene.mp4')];
    const fetchMedia = async (url: string, dest: string) => {
      if (url === mediaUrl('scene.mp4')) return copyFile(videoPath, dest);
      throw new Error(`No local fixture for ${url}`);
    };
    const musicVideo = await exportMusicVideoFile({
      videoUrl: mediaUrl('scene.mp4'),
      description: 'romantic music video theme',
      sponsorMention: 'Presented by Harbor Tea',
      fetchMedia,
    });
    const ad = await exportMusicVideoFile({
      videoUrl: mediaUrl('scene.mp4'),
      description: 'upbeat commercial music',
      brief: parseMusicDescription('upbeat commercial music', 'commercial', { durationSec: 6 }),
      sponsorMention: 'Harbor Tea tonight',
      fetchMedia,
    });
    const mvPath = path.join(workDir, 'music-video.mp4');
    const adPath = path.join(workDir, 'commercial-ad.mp4');
    await writeFile(mvPath, musicVideo);
    await writeFile(adPath, ad);
    assert.ok((await volDb(mvPath, 0.2, 1.2)) > -45);
    assert.ok((await volDb(adPath, 0.2, 1.2)) > -45);
  });
});

describe('character voice lock across episodes', () => {
  it('keeps one custom voice on a character when a new episode is added', () => {
    const project = romanceProject();
    project.characters = (project.characters || []).map((character) =>
      character.id === 'c-minseo'
        ? assignCharacterVoice(character, { ttsVoiceId: 'leo', voiceProfileId: 'lib-minseo' })
        : character
    );
    const next = addEpisodeWithCleanSlate(project);
    const minseo = (next.characters || []).find((character) => character.id === 'c-minseo');
    assert.equal(minseo?.ttsVoiceId, 'leo');
    assert.equal(minseo?.voiceProfileId, 'lib-minseo');
    const resolved = resolveCharacterVoice({ character: minseo });
    assert.equal(resolved.voiceId, 'leo');
    assert.equal((next.episodes || []).length, 2);
  });
});
