import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { matchPreset, type ScriptPresetId } from '../lib/script-presets';
import { computeScriptInsights, pacingSuggestionFor } from '../lib/script-learning';

const execFileAsync = promisify(execFile);

describe('soundtrack-and-learning caveats closed', () => {
  it('1. matchPreset auto-selects all 5 new drama presets without breaking original presets', () => {
    const dramaCases: Array<[string, ScriptPresetId]> = [
      ['An emotional fantasy quest across a sunken kingdom', 'emotional-fantasy-journey'],
      ['A high-stakes extraction mission through downtown', 'high-stakes-action'],
      ['A detective cold case with a missing alibi', 'mystery-drama'],
      ['A quiet coming-of-age slice of life in a coastal cafe', 'slice-of-life-character'],
      ['A final arena duel and tournament showdown', 'intense-battle'],
    ];
    for (const [sentence, expected] of dramaCases) {
      assert.equal(matchPreset(sentence, 'episode'), expected, sentence);
    }

    // Verify original presets still resolve as expected
    assert.equal(matchPreset('Cut a launch trailer for the rooftop picture', 'episode'), 'launch-trailer');
    assert.equal(matchPreset('A spy thriller that starts mid-heist', 'episode'), 'in-media-res-thriller');
    assert.equal(matchPreset('A romance about heartbreak after the wedding', 'episode'), 'emotional-drama');
  });

  it('2. pacingSuggestionFor and computeScriptInsights expose actionable bpm and pacingHint', () => {
    const fast = pacingSuggestionFor('intense-battle', 'reversal');
    assert.equal(fast.bpm, 160);
    assert.match(fast.pacingHint, /2–3s/);
    assert.match(fast.pacingHint, /before the reaction/);

    const slow = pacingSuggestionFor('soft-romance', 'payoff');
    assert.equal(slow.bpm, 68);
    assert.match(slow.pacingHint, /4–6s/);

    const insights = computeScriptInsights([
      {
        sessionHash: 's1',
        studio: 'moviedirector',
        surface: 'script_presets',
        eventType: 'generation',
        presetId: 'mystery-drama',
        scope: 'episode',
      },
      {
        sessionHash: 's1',
        studio: 'moviedirector',
        surface: 'script_presets',
        eventType: 'feedback',
        presetId: 'mystery-drama',
        scope: 'episode',
        feedback: { action: 'export_publish' },
      },
    ]);
    assert.equal(insights[0]?.presetId, 'mystery-drama');
    assert.equal(typeof insights[0]?.bpm, 'number');
    assert.ok((insights[0]?.pacingHint || '').length > 10);
  });

  it('3. AgentTrainingEvent persists studio and isolates non-moviedirector events', async () => {
    const mongod = await MongoMemoryServer.create();
    const prevUri = process.env.MONGODB_URI;
    process.env.MONGODB_URI = mongod.getUri();
    try {
      await mongoose.connect(mongod.getUri());
      const AgentTrainingEvent = (await import('../models/AgentTrainingEvent')).default;
      const defaultDoc = await AgentTrainingEvent.create({
        schemaVersion: '1.0',
        eventId: 'evt-md-1',
        sessionHash: 'hash-a',
        surface: 'script_presets',
        eventType: 'generation',
        presetId: 'mystery-drama',
      });
      assert.equal(defaultDoc.studio, 'moviedirector');

      const otherDoc = await AgentTrainingEvent.create({
        schemaVersion: '1.0',
        eventId: 'evt-other-1',
        sessionHash: 'hash-b',
        studio: 'other-studio',
        surface: 'script_presets',
        eventType: 'generation',
        presetId: 'intense-battle',
      });
      assert.equal(otherDoc.studio, 'other-studio');

      const filtered = await AgentTrainingEvent.find({
        surface: 'script_presets',
        $or: [{ studio: 'moviedirector' }, { studio: { $exists: false } }, { studio: null }],
      }).lean();
      assert.equal(filtered.length, 1);
      assert.equal(filtered[0]?.eventId, 'evt-md-1');
    } finally {
      await mongoose.disconnect();
      await mongod.stop();
      if (prevUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevUri;
    }
  });

  it('4. worker stitchClips + mixWorkerSoundtrack mixes per-shot voice and opening/mid/ending soundtrack cues', async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-worker-st-'));
    try {
      const clip0 = path.join(workDir, 'src0.mp4');
      const clip1 = path.join(workDir, 'src1.mp4');
      const voice0 = path.join(workDir, 'vox0.wav');

      await execFileAsync('ffmpeg', [
        '-y',
        '-f', 'lavfi', '-i', 'color=c=0x112233:s=320x180:d=1.5:r=24',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip0,
      ]);
      await execFileAsync('ffmpeg', [
        '-y',
        '-f', 'lavfi', '-i', 'color=c=0x332211:s=320x180:d=1.5:r=24',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip1,
      ]);
      await execFileAsync('ffmpeg', [
        '-y',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.2',
        '-ar', '48000', '-ac', '2', voice0,
      ]);

      const { stitchClips } = await import('../worker/stitch.mjs');
      const { buildWorkerTimeline, mixWorkerSoundtrack, probeDurationSec } = await import('../worker/soundtrack-mix.mjs');

      const localFetch = async (src: string, dest: string) => {
        await fs.copyFile(src, dest);
      };

      const stitchedPath = path.join(workDir, 'stitched.mp4');
      const stitched = await stitchClips([clip0, clip1], stitchedPath, workDir, {
        width: 320,
        height: 180,
        fetchMedia: localFetch,
        shots: [
          { number: 1, voiceAudioUrl: voice0, voiceoverScript: 'Line one.' },
          { number: 2 },
        ],
      });

      assert.equal(stitched.durations.length, 2);
      assert.ok(stitched.durations[0] > 1.0);

      const windows = buildWorkerTimeline(stitched.durations, [
        { kind: 'shot', shotNumber: 1, voiceAudioUrl: voice0, hasDialogue: true },
        { kind: 'credits', shotNumber: 2, hasDialogue: false },
      ]);

      const mixedPath = await mixWorkerSoundtrack({
        masterPath: stitchedPath,
        workDir,
        soundtrack: {
          opening: { id: 'open', enabled: true, presetId: 'epic-fantasy', intensity: 0.7, duckUnderDialogue: true, durationSec: 1.4 },
          mid: [],
          ending: { id: 'end', enabled: true, presetId: 'quiet-ending', intensity: 0.6, duckUnderDialogue: true },
        },
        windows,
        fetchMedia: localFetch,
      });

      assert.notEqual(mixedPath, stitchedPath);
      const dur = await probeDurationSec(mixedPath);
      assert.ok(dur >= 2.5, `expected >= 2.5s, got ${dur}`);

      // Verify audio is genuinely non-silent via ffmpeg volumedetect
      const { stderr } = await execFileAsync('ffmpeg', ['-i', mixedPath, '-af', 'volumedetect', '-f', 'null', '-']);
      const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
      assert.ok(meanMatch, `volumedetect missing mean_volume: ${stderr.slice(-400)}`);
      const meanDb = Number(meanMatch[1]);
      assert.ok(meanDb > -50, `expected audible mixed audio (> -50 dB), got ${meanDb} dB`);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  after(() => {
    // Ensure clean exit
  });
});
