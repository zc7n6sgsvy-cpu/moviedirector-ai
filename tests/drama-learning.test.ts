import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import {
  HIGH_VIEW_DRAMA_PRESET_IDS,
  SCRIPT_PRESETS,
  getPresetPairing,
  getScriptPreset,
} from '../lib/script-presets';
import { isSoundtrackPresetId } from '../lib/soundtrack';
import { computeScriptInsights, type LearningEvent } from '../lib/script-learning';
import { sessionHashForUser } from '../lib/training-data';

describe('drama presets + pairing', () => {
  it('keeps all original presets and adds five high-view drama styles', () => {
    for (const id of ['micro-drama-cliffhanger', 'in-media-res-thriller', 'prestige-pilot-arc', 'sitcom-comedy-engine', 'short-form-story', 'brand-commercial', 'launch-trailer', 'emotional-drama', 'custom']) {
      assert.ok(SCRIPT_PRESETS.some((p) => p.id === id), id);
    }
    assert.deepEqual(HIGH_VIEW_DRAMA_PRESET_IDS, [
      'emotional-fantasy-journey', 'high-stakes-action', 'mystery-drama', 'slice-of-life-character', 'intense-battle',
    ]);
  });

  it('each new drama preset has cold open, act breaks, emotional midpoint, ending, visual tone, and soundtrack pairing', () => {
    for (const id of HIGH_VIEW_DRAMA_PRESET_IDS) {
      const p = getScriptPreset(id);
      const keys = p.proBeats.map((b) => b.key).join(' ');
      assert.match(keys, /cold-open/, id);
      assert.ok(p.proBeats.some((b) => /Act 1/.test(b.label)), id + ' act 1');
      assert.ok(p.proBeats.some((b) => /Act 2/.test(b.label)), id + ' act 2');
      assert.ok(p.proBeats.some((b) => /Act 3/.test(b.label)), id + ' act 3');
      assert.match(keys, /midpoint/, id);
      assert.ok(p.proBeats.length >= 6, id);
      assert.ok(p.endingShapes.length >= 1, id);
      const pairing = getPresetPairing(id);
      assert.ok(pairing.visualToneHint.length > 10, id);
      assert.ok(isSoundtrackPresetId(pairing.soundtrackPresetId), id);
    }
    assert.equal(getPresetPairing('mystery-drama').soundtrackPresetId, 'mystery-drama');
    assert.equal(getPresetPairing('intense-battle').soundtrackPresetId, 'intense-battle');
  });

  it('every preset (including legacy ones) resolves a story + visual + soundtrack pairing', () => {
    for (const p of SCRIPT_PRESETS) {
      const pairing = getPresetPairing(p.id);
      assert.equal(pairing.presetId, p.id);
      assert.ok(pairing.visualToneHint);
      assert.ok(isSoundtrackPresetId(pairing.soundtrackPresetId), p.id);
    }
  });
});

function seq(presetId: string, sessionHash: string, actions: string[], extra: Partial<LearningEvent> = {}): LearningEvent[] {
  return [
    { sessionHash, eventType: 'generation', surface: 'script_presets', presetId, scope: 'episode', ...extra },
    ...actions.map((action) => ({ sessionHash, eventType: 'feedback', surface: 'script_presets', presetId, scope: 'episode', feedback: { action }, ...extra })),
  ];
}

describe('script learning machine (pure, incremental)', () => {
  it('returns baseline insights when there are no events', () => {
    const out = computeScriptInsights([]);
    assert.ok(out.length > 0);
    assert.equal(out[0].source, 'baseline');
  });

  it('high-performing scripts raise a preset and change the top recommendation; opted-out users are excluded', () => {
    const events: LearningEvent[] = [
      ...seq('slice-of-life-character', 'u1', ['accept']),
      ...seq('slice-of-life-character', 'u2', ['accept', 'lock_beat']),
    ];
    const before = computeScriptInsights(events);
    assert.equal(before[0].presetId, 'slice-of-life-character');

    const winners: LearningEvent[] = [];
    for (let i = 0; i < 7; i++) {
      winners.push(...seq('mystery-drama', 'w' + i, ['accept', 'lock_beat', 'export_publish'], { output: { endingShape: 'revelation' } }));
    }
    const afterAdd = computeScriptInsights([...events, ...winners]);
    assert.equal(afterAdd[0].presetId, 'mystery-drama');
    assert.equal(afterAdd[0].endingShape, 'revelation');
    assert.equal(afterAdd[0].soundtrackPresetId, 'mystery-drama');
    assert.equal(afterAdd[0].sequences, 7);
    assert.match(afterAdd[0].summary, /Mystery \/ drama is leading with 100% publish\/accept rate across 7 sequences/);
    assert.match(afterAdd[0].summary, /revelation ending/);

    // Same high-performing scripts, but from a user who opted out later: excluded by session hash.
    const excluded = computeScriptInsights([...events, ...winners], {
      excludedSessionHashes: Array.from({ length: 7 }, (_, i) => 'w' + i),
    });
    assert.equal(excluded[0].presetId, 'slice-of-life-character');
    const flagged = computeScriptInsights([...events, ...winners.map((e) => ({ ...e, optedOut: true }))]);
    assert.equal(flagged[0].presetId, 'slice-of-life-character');
  });

  it('penalizes regenerate-heavy presets', () => {
    const events = [
      ...seq('high-stakes-action', 'a', ['regenerate']),
      ...seq('high-stakes-action', 'b', ['regenerate', 'regenerate']),
      ...seq('high-stakes-action', 'c', ['regenerate']),
      ...seq('intense-battle', 'd', ['accept', 'export_publish']),
    ];
    const out = computeScriptInsights(events);
    assert.equal(out[0].presetId, 'intense-battle');
  });

  it('ignores events tagged for another studio', () => {
    const events: LearningEvent[] = [
      ...seq('slice-of-life-character', 'u1', ['accept']),
      ...seq('emotional-fantasy-journey', 'm1', ['accept', 'export_publish'], { studio: 'mintanime' }),
      ...seq('emotional-fantasy-journey', 'm2', ['accept', 'export_publish'], { output: { studio: 'mintanime' } }),
    ];
    const out = computeScriptInsights(events);
    assert.ok(!out.some((row) => row.presetId === 'emotional-fantasy-journey' && row.source === 'live'));
    assert.equal(out[0].presetId, 'slice-of-life-character');
  });

  it('never echoes raw script text into insights', () => {
    const secret = 'SECRET RAW SCRIPT LINE';
    const out = computeScriptInsights([
      { sessionHash: 'x', eventType: 'generation', presetId: 'mystery-drama', output: { script: secret } },
    ]);
    assert.ok(!JSON.stringify(out).includes(secret));
  });
});

describe('API routes: /api/soundtrack and /api/learning/insights', () => {
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;
  let userA: string;
  let projectId: string;

  const req = (url: string, method: string, token?: string, body?: unknown) =>
    new NextRequest('http://localhost' + url, {
      method,
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const a = await User.create({ username: 'alpha', email: 'alpha@example.com', passwordHash: 'h', plan: 'free' });
    const b = await User.create({ username: 'beta', email: 'beta@example.com', passwordHash: 'h', plan: 'free' });
    userA = a._id.toString();
    tokenA = jwt.sign({ userId: userA, username: 'alpha' }, 'test-secret');
    tokenB = jwt.sign({ userId: b._id.toString(), username: 'beta' }, 'test-secret');
    const p = await Project.create({
      userId: a._id, title: 'Harbor', type: 'film', logline: 'A harbor.',
      shots: [
        { id: 's1', number: 1, description: 'A castle at dawn, a journey begins', duration: 4 },
        { id: 's2', number: 2, description: 'A sword battle', duration: 4, dialogue: 'Now!' },
      ],
    });
    projectId = p._id.toString();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('GET /api/soundtrack lists presets; project suggestions require auth + ownership', async () => {
    const route = await import('../app/api/soundtrack/route');
    const list = await route.GET(req('/api/soundtrack', 'GET'));
    assert.equal(list.status, 200);
    assert.equal((await list.json()).presets.length, 8);

    assert.equal((await route.GET(req('/api/soundtrack?projectId=' + projectId, 'GET'))).status, 401);
    assert.equal((await route.GET(req('/api/soundtrack?projectId=' + projectId, 'GET', tokenB))).status, 404);
    const owned = await route.GET(req('/api/soundtrack?projectId=' + projectId, 'GET', tokenA));
    assert.equal(owned.status, 200);
    const body = await owned.json();
    assert.equal(body.suggestions.length, 2);
    assert.equal(body.suggestions[1].presetId, 'intense-battle');
    assert.equal(body.suggestions[1].duckUnderDialogue, true);
  });

  it('POST /api/soundtrack saves a validated plan for the owner only', async () => {
    const route = await import('../app/api/soundtrack/route');
    const soundtrack = {
      opening: { presetId: 'epic-fantasy', intensity: 4 },
      mid: [{ id: 'm2', shotId: 's2', presetId: 'not-a-preset', enabled: false }],
      ending: { presetId: 'quiet-ending' },
    };
    assert.equal((await route.POST(req('/api/soundtrack', 'POST', undefined, { projectId, soundtrack }))).status, 401);
    assert.equal((await route.POST(req('/api/soundtrack', 'POST', tokenB, { projectId, soundtrack }))).status, 404);
    assert.equal((await route.POST(req('/api/soundtrack', 'POST', tokenA, { projectId, soundtrack: { mid: 'bad' } }))).status, 400);
    const saved = await route.POST(req('/api/soundtrack', 'POST', tokenA, { projectId, soundtrack }));
    assert.equal(saved.status, 200);
    const plan = (await saved.json()).soundtrack;
    assert.equal(plan.opening.intensity, 1);
    assert.equal(plan.mid[0].enabled, false);
    assert.ok(isSoundtrackPresetId(plan.mid[0].presetId));
    assert.equal(plan.ending.loop, true);
    const Project = (await import('../models/Project')).default;
    const doc = await Project.findById(projectId).lean();
    assert.equal((doc as { soundtrack?: { opening?: { presetId?: string } } }).soundtrack?.opening?.presetId, 'epic-fantasy');
  });

  it('GET /api/learning/insights requires auth, ranks live signals, hides raw scripts/emails', async () => {
    const route = await import('../app/api/learning/insights/route');
    assert.equal((await route.GET(req('/api/learning/insights', 'GET'))).status, 401);
    const AgentTrainingEvent = (await import('../models/AgentTrainingEvent')).default;
    let n = 0;
    const add = async (presetId: string, sessionHash: string, actions: Array<'accept' | 'edit' | 'lock_beat' | 'regenerate' | 'export_publish'>, studio?: string) => {
      await AgentTrainingEvent.create({
        eventId: 'e' + ++n, sessionHash, surface: 'script_presets', eventType: 'generation', presetId, scope: 'episode',
        input: { prompt: 'PRIVATE PROMPT TEXT' }, output: { script: 'PRIVATE SCRIPT TEXT' },
        ...(studio ? { studio } : {}),
      });
      for (const action of actions) {
        await AgentTrainingEvent.create({
          eventId: 'e' + ++n, sessionHash, surface: 'script_presets', eventType: 'feedback', presetId, scope: 'episode',
          feedback: { action, afterText: 'PRIVATE SCRIPT TEXT' },
        });
      }
    };
    await add('slice-of-life-character', sessionHashForUser('someone'), ['accept']);
    const first = await (await route.GET(req('/api/learning/insights', 'GET', tokenA))).json();
    assert.equal(first.topRecommendation.presetId, 'slice-of-life-character');

    for (let i = 0; i < 5; i++) await add('intense-battle', 'battle' + i, ['accept', 'lock_beat', 'export_publish']);
    // opted-out user floods mystery-drama — must not count
    const User = (await import('../models/User')).default;
    const opted = await User.create({ username: 'gamma', email: 'gamma@example.com', passwordHash: 'h', plan: 'free', trainingDataOptOut: true });
    for (let i = 0; i < 20; i++) await add('mystery-drama', sessionHashForUser(opted._id.toString()), ['accept', 'export_publish']);

    const res = await route.GET(req('/api/learning/insights', 'GET', tokenA));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.studio, 'moviedirector');
    assert.equal(body.topRecommendation.presetId, 'intense-battle');
    assert.equal(body.topRecommendation.soundtrackPresetId, 'intense-battle');
    assert.equal(body.trainingDataOptOut, false);
    const text = JSON.stringify(body);
    assert.ok(!text.includes('PRIVATE'));
    assert.ok(!text.includes('@example.com'));
    assert.ok(!text.includes('sessionHash'));
    assert.ok(!body.insights.some((r: { presetId: string }) => r.presetId === 'mystery-drama'));
  });

  it('PATCH /api/learning/insights toggles the caller opt-out only', async () => {
    const route = await import('../app/api/learning/insights/route');
    assert.equal((await route.PATCH(req('/api/learning/insights', 'PATCH', undefined, { trainingDataOptOut: true }))).status, 401);
    assert.equal((await route.PATCH(req('/api/learning/insights', 'PATCH', tokenA, { trainingDataOptOut: 'yes' }))).status, 400);
    const out = await route.PATCH(req('/api/learning/insights', 'PATCH', tokenA, { trainingDataOptOut: true }));
    assert.equal(out.status, 200);
    assert.equal((await out.json()).trainingDataOptOut, true);
    const me = await (await route.GET(req('/api/learning/insights', 'GET', tokenA))).json();
    assert.equal(me.trainingDataOptOut, true);
    const other = await (await route.GET(req('/api/learning/insights', 'GET', tokenB))).json();
    assert.equal(other.trainingDataOptOut, false);
    const back = await route.PATCH(req('/api/learning/insights', 'PATCH', tokenA, { trainingDataOptOut: false }));
    assert.equal((await back.json()).trainingDataOptOut, false);
  });
});
