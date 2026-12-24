import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  autoSuggestMidCues,
  normalizeSoundtrackPlan,
  resolveSoundtrackCueForShot,
  setSceneMusicEnabled,
  suggestSoundtrackForScene,
  SOUNDTRACK_PRESETS,
} from '../lib/soundtrack';
import { buildMasterEpisodePlan, renderMasterEpisodeFile, type MasterEpisodePlan } from '../lib/master-render';

let dir = '';
let silentClip = '';
let voice = '';

const ff = (args: string[]) => execFileSync('ffmpeg', ['-y', '-hide_banner', ...args], { stdio: 'ignore' });

function probe(file: string) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels:format=duration',
    '-of', 'json', file,
  ]).toString();
  return JSON.parse(out) as { streams: Array<Record<string, unknown>>; format: { duration: string } };
}

/** mean_volume in dB over [start, start+dur]. */
function volDb(file: string, start: number, dur: number, pre = ''): number {
  const r = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-ss', String(start), '-t', String(dur), '-i', file, '-map', '0:a:0', '-af', `${pre}volumedetect`, '-f', 'null', '-'],
    { encoding: 'utf8' }
  );
  const m = /mean_volume:\s*(-?[\d.]+|-inf)/.exec(r.stderr || '');
  assert.ok(m, 'volumedetect produced mean_volume');
  return m![1] === '-inf' ? -120 : Number(m![1]);
}

function videoHash(file: string): string {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'md5', '-']).toString().trim();
}

const load = async (url: string, dest: string) => {
  await fs.copyFile(url.replace('file://', ''), dest);
};

type Seg = MasterEpisodePlan['segments'][number];

function mkPlan(segments: Seg[], soundtrack?: unknown): MasterEpisodePlan {
  return {
    title: 'Soundtrack test',
    aspectRatio: '16:9',
    width: 320,
    height: 180,
    segments,
    loudness: { i: -16, tp: -1.5, lra: 11 },
    ...(soundtrack ? { soundtrack: normalizeSoundtrackPlan(soundtrack) } : {}),
  } as MasterEpisodePlan;
}

async function render(plan: MasterEpisodePlan, name: string): Promise<string> {
  const res = await renderMasterEpisodeFile(plan, undefined, { fetchMedia: load });
  const out = path.join(dir, name);
  await fs.writeFile(out, res.buffer);
  return out;
}

const shot = (n: number, extra: Partial<Seg> = {}): Seg => ({
  id: `shot-${n}`,
  kind: 'program',
  title: `Shot ${n}`,
  videoUrl: `file://${silentClip}`,
  durationSec: 4,
  shotId: `s${n}`,
  shotNumber: n,
  ...extra,
});

const SILENT = -60;

describe('soundtrack playbook: pure helpers', () => {
  it('ships 8 labeled presets with procedural zero-API fallback metadata', () => {
    assert.equal(SOUNDTRACK_PRESETS.length, 8);
    for (const p of SOUNDTRACK_PRESETS) {
      assert.ok(p.label.length > 3);
      assert.ok(p.bpm > 0);
      assert.ok(p.procedural.frequencies.length >= 3);
      assert.equal(p.builtInFallback, true);
    }
  });

  it('suggests mood-matched presets and ducking when dialogue is present, without mutating input', () => {
    const s = { id: 'a', number: 2, description: 'A sword battle on the bridge', dialogue: 'Hold the line!' };
    const copy = JSON.stringify(s);
    const sug = suggestSoundtrackForScene(s, { index: 1, total: 4 });
    assert.equal(sug.presetId, 'intense-battle');
    assert.equal(sug.duckUnderDialogue, true);
    assert.equal(JSON.stringify(s), copy);
    assert.equal(suggestSoundtrackForScene({ description: 'A detective finds a clue in the shadow' }).presetId, 'mystery-drama');
    assert.equal(suggestSoundtrackForScene({}, { slot: 'ending' }).presetId, 'quiet-ending');
  });

  it('toggles a scene off and on without touching other cues; auto-suggest keeps user choices', () => {
    let plan = normalizeSoundtrackPlan({
      mid: [
        { id: 'm1', shotId: 's1', presetId: 'mystery-drama' },
        { id: 'm2', shotId: 's2', presetId: 'epic-fantasy' },
      ],
    });
    plan = setSceneMusicEnabled(plan, { id: 's1', number: 1 }, false);
    assert.equal(resolveSoundtrackCueForShot(plan, { id: 's1', number: 1 }), null);
    assert.equal(resolveSoundtrackCueForShot(plan, { id: 's2', number: 2 })?.presetId, 'epic-fantasy');
    const suggested = autoSuggestMidCues(plan, [
      { id: 's1', number: 1, description: 'battle' },
      { id: 's3', number: 3, description: 'a funny joke' },
    ]);
    assert.equal(suggested.mid.find((c) => c.shotId === 's1')?.presetId, 'mystery-drama');
    assert.equal(suggested.mid.find((c) => c.shotId === 's3')?.presetId, 'comedy-bounce');
    plan = setSceneMusicEnabled(plan, { id: 's1', number: 1 }, true);
    assert.equal(resolveSoundtrackCueForShot(plan, { id: 's1', number: 1 })?.presetId, 'mystery-drama');
  });

  it('master plan carries project.soundtrack and shot targeting metadata', () => {
    const project = {
      id: 'p', title: 'T', type: 'film', logline: 'l',
      shots: [
        { id: 's1', number: 1, description: 'one', duration: 4, dialogue: 'Hi', imageUrl: 'https://example.com/a.png' },
        { id: 's2', number: 2, description: 'two', duration: 4, imageUrl: 'https://example.com/b.png' },
      ],
      soundtrack: { mid: [{ id: 'm', shotId: 's2', presetId: 'epic-fantasy' }] },
    } as unknown as Parameters<typeof buildMasterEpisodePlan>[0]['project'];
    const plan = buildMasterEpisodePlan({ project, includeCredits: true });
    assert.ok(plan.soundtrack);
    const segs = plan.segments.filter((s) => s.shotId);
    assert.deepEqual(segs.map((s) => s.shotNumber), [1, 2]);
    assert.equal(segs[0].hasDialogue, true);
    assert.equal(segs[1].hasDialogue, false);
  });
});

describe('soundtrack playbook: real ffmpeg export', () => {
  before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-soundtrack-test-'));
    silentClip = path.join(dir, 'silent.mp4');
    voice = path.join(dir, 'voice.wav');
    ff(['-f', 'lavfi', '-i', 'color=c=navy:s=320x180:d=4:r=24', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', silentClip]);
    ff(['-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=2', '-ac', '2', voice]);
  });
  after(async () => {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  const LOW = 'lowpass=f=500,'; // isolate music bed from the 1 kHz voice line
  const assertPlayable = (file: string, expectedDur: number) => {
    const p = probe(file);
    const v = p.streams.find((s) => s.codec_type === 'video');
    const a = p.streams.find((s) => s.codec_type === 'audio');
    assert.equal(v?.codec_name, 'h264');
    assert.equal(a?.codec_name, 'aac');
    assert.equal(String(a?.sample_rate), '48000');
    assert.equal(a?.channels, 2);
    const d = Number(p.format.duration);
    assert.ok(Math.abs(d - expectedDur) < 0.35, `duration ${d} vs ${expectedDur}`);
    return d;
  };

  it('opening theme plays at t=0, ducks during dialogue, and fades out', async () => {
    const segs: Seg[] = [
      { id: 'opener', kind: 'opener', title: 'Title', durationSec: 3 },
      shot(1, { audioUrl: `file://${voice}`, hasDialogue: true }),
      shot(2),
    ];
    const base = await render(mkPlan(segs), 'open-base.mp4');
    const ducked = await render(
      mkPlan(segs, { opening: { presetId: 'epic-fantasy', intensity: 0.8, duckUnderDialogue: true } }),
      'open-ducked.mp4'
    );
    const unducked = await render(
      mkPlan(segs, { opening: { presetId: 'epic-fantasy', intensity: 0.8, duckUnderDialogue: false } }),
      'open-unducked.mp4'
    );
    assertPlayable(ducked, 11);
    const title = volDb(ducked, 0.4, 2.2);
    const during = volDb(ducked, 3.3, 1.4, LOW);
    const duringUnducked = volDb(unducked, 3.3, 1.4, LOW);
    const afterEnd = volDb(ducked, 7.6, 3);
    console.log(`opening: title=${title}dB dialogue music band(ducked)=${during}dB dialogue music band(unducked)=${duringUnducked}dB after=${afterEnd}dB base-after=${volDb(base, 7.6, 3)}dB`);
    assert.ok(title > SILENT, 'opening music audible at t=0');
    assert.ok(duringUnducked > during + 5, 'dialogue window ducked vs unducked');
    assert.ok(Math.abs(afterEnd - volDb(base, 7.6, 3)) < 3, 'opening faded out before shot 2');
    assert.equal(videoHash(ducked), videoHash(base), 'picture stream untouched');
  });

  it('mid-episode music plays only on shot 2; shots 1 and 3 stay silent', async () => {
    const segs: Seg[] = [
      { id: 'opener', kind: 'opener', title: 'Title', durationSec: 3 },
      shot(1), shot(2), shot(3),
    ];
    const out = await render(
      mkPlan(segs, { mid: [{ id: 'm2', shotId: 's2', presetId: 'high-energy-action', intensity: 0.8 }] }),
      'mid.mp4'
    );
    assertPlayable(out, 15);
    const s1 = volDb(out, 3.5, 3);
    const s2 = volDb(out, 7.6, 2.8);
    const s3 = volDb(out, 11.5, 3);
    console.log(`mid selective: shot1=${s1}dB shot2=${s2}dB shot3=${s3}dB`);
    assert.ok(s2 > SILENT, 'shot 2 has music');
    assert.ok(s1 < SILENT, 'shot 1 silent');
    assert.ok(s3 < SILENT, 'shot 3 silent');
  });

  it('turning a scene cue OFF silences it without rebuilding video', async () => {
    const segs: Seg[] = [shot(1), shot(2), shot(3)];
    const on = await render(mkPlan(segs, { mid: [{ id: 'm2', shotId: 's2', presetId: 'mystery-drama', enabled: true }] }), 'toggle-on.mp4');
    const off = await render(mkPlan(segs, { mid: [{ id: 'm2', shotId: 's2', presetId: 'mystery-drama', enabled: false }] }), 'toggle-off.mp4');
    const onDb = volDb(on, 4.6, 2.8);
    const offDb = volDb(off, 4.6, 2.8);
    console.log(`toggle: on=${onDb}dB off=${offDb}dB`);
    assert.ok(onDb > SILENT);
    assert.ok(offDb < SILENT);
    assert.equal(videoHash(on), videoHash(off));
  });

  it('looped ending credits music plays over the credits, distinct from mid-episode music', async () => {
    const segs: Seg[] = [
      shot(1), shot(2), shot(3),
      { id: 'credits', kind: 'credits', title: 'Credits', durationSec: 12 },
    ];
    const out = await render(
      mkPlan(segs, {
        mid: [{ id: 'm1', shotId: 's1', presetId: 'comedy-bounce' }],
        ending: { presetId: 'quiet-ending', loop: true, intensity: 0.6 },
      }),
      'ending.mp4'
    );
    assertPlayable(out, 24);
    const mid = volDb(out, 0.6, 2.8);
    const gap = volDb(out, 4.6, 6.8);
    const creditsEarly = volDb(out, 12.8, 3);
    const creditsLate = volDb(out, 19.5, 3.5); // beyond the 10s procedural loop -> proves looping
    console.log(`ending: mid=${mid}dB gap=${gap}dB creditsEarly=${creditsEarly}dB creditsLate=${creditsLate}dB`);
    assert.ok(mid > SILENT);
    assert.ok(gap < SILENT, 'no music between mid cue and credits');
    assert.ok(creditsEarly > SILENT);
    assert.ok(creditsLate > SILENT, 'credits music looped past source length');
  });

  it('two different presets (epic-fantasy opening + intense-battle mid) export cleanly', async () => {
    const segs: Seg[] = [{ id: 'opener', kind: 'opener', title: 'Title', durationSec: 3 }, shot(1), shot(2), shot(3)];
    const out = await render(
      mkPlan(segs, {
        opening: { presetId: 'epic-fantasy', intensity: 0.7 },
        mid: [{ id: 'm3', shotId: 's3', presetId: 'intense-battle', intensity: 0.9 }],
      }),
      'two-presets.mp4'
    );
    assertPlayable(out, 15);
    const open = volDb(out, 0.4, 2.2);
    const s2 = volDb(out, 7.6, 2.8);
    const s3 = volDb(out, 11.6, 2.8);
    console.log(`two presets: opening=${open}dB shot2=${s2}dB shot3=${s3}dB`);
    assert.ok(open > SILENT);
    assert.ok(s2 < SILENT);
    assert.ok(s3 > SILENT);
  });

  it('full episode: opening + mid on one scene + voice line + ending credits in one playable MP4', async () => {
    const segs: Seg[] = [
      { id: 'opener', kind: 'opener', title: 'Title', durationSec: 3 },
      shot(1),
      shot(2, { audioUrl: `file://${voice}`, hasDialogue: true }),
      shot(3),
      { id: 'credits', kind: 'credits', title: 'Credits', durationSec: 6 },
    ];
    const soundtrack = {
      opening: { presetId: 'epic-fantasy', intensity: 0.75, duckUnderDialogue: true },
      mid: [
        { id: 'm2', shotId: 's2', presetId: 'mystery-drama', intensity: 0.6, duckUnderDialogue: true },
        { id: 'm3', shotId: 's3', presetId: 'emotional-slice-of-life', enabled: false },
      ],
      ending: { presetId: 'quiet-ending', loop: true },
    };
    const base = await render(mkPlan(segs), 'full-base.mp4');
    const out = await render(mkPlan(segs, soundtrack), 'full.mp4');
    assertPlayable(out, 21);
    const w = {
      opening: volDb(out, 0.4, 2.2),
      shot1: volDb(out, 3.5, 3),
      shot2Voice: volDb(out, 7.2, 1.6),
      shot3: volDb(out, 11.5, 3),
      credits: volDb(out, 15.6, 4.5),
    };
    const b = { shot2Voice: volDb(base, 7.2, 1.6), credits: volDb(base, 15.6, 4.5) };
    console.log('full episode windows dB:', JSON.stringify(w), 'base:', JSON.stringify(b));
    assert.ok(w.opening > SILENT, 'opening music');
    assert.ok(w.shot1 > SILENT, 'opening continues into first scene');
    assert.ok(w.shot2Voice > SILENT && w.shot2Voice > b.shot2Voice - 1, 'voice line present with ducked music');
    assert.ok(b.shot2Voice > SILENT, 'voice line audible in base');
    assert.ok(w.shot3 < SILENT, 'shot 3 stays silent (cue disabled)');
    assert.ok(w.credits > SILENT && b.credits < SILENT, 'ending credits music');
    assert.equal(videoHash(out), videoHash(base), 'picture untouched by soundtrack');
    await fs.copyFile(out, '/tmp/md-soundtrack-full-episode.mp4');
  });
});
