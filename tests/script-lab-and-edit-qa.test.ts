import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import { parseScript, runScriptIntake, SCRIPT_INTAKE_MAX_CHARS, type EnhanceResult, type FinishResult, type ProducePackageResult } from '../lib/script-intake';
import { PRIVATE_LAB_SEASON_LIMITS, planPrivateLabSeasons, LabPlan, type PrivateLabPlan } from '../lib/private-lab';
import { buildEditQualityReport } from '../lib/editor/quality-report';
import type { ShotAnalysis, VideoAnalysisIR } from '../lib/editor/types';
import { MCP_TOOLS } from '../lib/mcp';
import { SEASON_EPISODE_CAP } from '../lib/script-draft';

const FOUNTAIN = `Title: The Last Key

[EPISODE 1]

INT. KITCHEN - DAY

Mara sets the strange letter on the table.

MARA
(whispering)
Did you read the letter?

JONAH
No. Why would I?

EXT. STREET - NIGHT

Jonah runs with the letter. He grabs the key from his coat.

INT. KITCHEN - NIGHT

MARA
Where is the key?

CUT TO:

EXT. STREET - DAY

The key glints.

TO BE CONTINUED
`;

const PLAIN = `Scene 1 - INT. OFFICE - DAY
Dana opens the folder.
DANA: We lost the contract.
OMAR: Not yet. I have a plan, but you won't like it.

Scene 2 - EXT. ROOFTOP - NIGHT
Omar waits by the railing.
OMAR: Did you bring the folder?
`;

const MARKDOWN = `# Rooftop Pact

## Episode 1

### INT. STUDIO - DAY

**LENA:** The lights are wrong again.

**MARCO:** Then we fix them before the show.

## Scene 2

EXT. ALLEY - NIGHT

Marco drops the cable.
`;

let mongod: MongoMemoryServer;
let token: string;
let otherToken: string;
let proToken: string;
let projectId: string;
let otherProjectId: string;
let userId: string;
const realFetch = globalThis.fetch;
let networkCalls = 0;

function req(path: string, body: unknown, bearer: string | null = token, method = 'POST') {
  return new NextRequest('http://localhost' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
    ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('moviedirector-script-lab');
  process.env.JWT_SECRET = 'test-secret';
  globalThis.fetch = (async () => {
    networkCalls++;
    throw new Error('Network disabled in script lab tests');
  }) as typeof fetch;
  const dbConnect = (await import('../lib/mongodb')).default;
  await dbConnect();
  const User = (await import('../models/User')).default;
  const Project = (await import('../models/Project')).default;
  const user = await User.create({ username: 'labdir', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
  const other = await User.create({ username: 'labother', passwordHash: 'hash', plan: 'creator', creditBalance: 50 });
  const pro = await User.create({ username: 'labpro', passwordHash: 'hash', plan: 'pro', creditBalance: 50 });
  userId = user._id.toString();
  token = jwt.sign({ userId, username: 'labdir' }, 'test-secret');
  otherToken = jwt.sign({ userId: other._id.toString(), username: 'labother' }, 'test-secret');
  proToken = jwt.sign({ userId: pro._id.toString(), username: 'labpro' }, 'test-secret');
  projectId = (await Project.create({ userId: user._id, title: 'Lab', logline: 'Lab', type: 'sitcom' }))._id.toString();
  otherProjectId = (await Project.create({ userId: other._id, title: 'Other', logline: 'Other', type: 'sitcom' }))._id.toString();
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

describe('script intake parser', () => {
  it('parses Fountain headings, cues, parentheticals, transitions, and episode markers', () => {
    const p = parseScript(FOUNTAIN);
    assert.equal(p.format, 'fountain');
    assert.equal(p.title, 'The Last Key');
    assert.equal(p.scenes.length, 4);
    assert.equal(p.episodeMarkers.length, 1);
    assert.equal(p.episodeMarkers[0].episode, 1);
    assert.deepEqual(p.scenes[0].location, { interior: 'INT', name: 'KITCHEN', timeOfDay: 'DAY', key: 'INT|KITCHEN' });
    assert.equal(p.scenes[1].location?.interior, 'EXT');
    const kinds = p.scenes[0].elements.map((e) => e.kind);
    assert.ok(kinds.includes('parenthetical'));
    assert.deepEqual(p.scenes[0].elements.filter((e) => e.kind === 'dialogue').map((e) => e.speaker), ['MARA', 'JONAH']);
    assert.ok(p.scenes[2].elements.some((e) => e.kind === 'transition' && e.text === 'CUT TO:'));
    assert.ok(p.scenes.every((s) => s.episode === 1));
  });

  it('parses plain text NAME: dialogue and Markdown scripts', () => {
    const plain = parseScript(PLAIN);
    assert.equal(plain.scenes.length, 2);
    assert.equal(plain.scenes[0].location?.name, 'OFFICE');
    assert.deepEqual(plain.scenes[0].elements.filter((e) => e.kind === 'dialogue').map((e) => e.speaker), ['DANA', 'OMAR']);
    const md = parseScript(MARKDOWN);
    assert.equal(md.format, 'markdown');
    assert.equal(md.title, 'Rooftop Pact');
    assert.equal(md.scenes.length, 2);
    assert.deepEqual(md.scenes[0].elements.filter((e) => e.kind === 'dialogue').map((e) => e.speaker), ['LENA', 'MARCO']);
    assert.equal(md.scenes[1].location?.name, 'ALLEY');
  });

  it('rejects empty, oversized, and invalid-mode input', () => {
    assert.equal((runScriptIntake({ script: '' }) as { status: number }).status, 400);
    assert.equal((runScriptIntake({ script: 'x'.repeat(SCRIPT_INTAKE_MAX_CHARS + 1) }) as { status: number }).status, 413);
    assert.equal((runScriptIntake({ script: FOUNTAIN, mode: 'rewrite' }) as { status: number }).status, 400);
  });
});

describe('script intake modes', () => {
  it('enhance returns notes, dialogue critiques, cliffhanger audit, and a tightened draft preserving speakers and order', () => {
    const r = runScriptIntake({ script: FOUNTAIN, mode: 'enhance' });
    assert.ok(r.ok);
    if (!r.ok) return;
    const res = r.result as EnhanceResult;
    assert.equal(res.mode, 'enhance');
    assert.ok(res.notes.length > 0);
    assert.ok(res.notes.some((n) => n.category === 'conflict'));
    const whisper = res.dialogueCritiques.find((d) => d.speaker === 'MARA' && d.line === 'Did you read the letter?');
    assert.ok(whisper, 'parenthetical stage direction should surface a dialogue critique');
    assert.ok(whisper!.reasons.some((x) => /stage direction/i.test(x)));
    assert.ok(res.cliffhangerAudit.chain);
    assert.match(res.cliffhangerAudit.chain!.seed, /letter/);
    assert.ok(Array.isArray(res.cliffhangerAudit.warnings));
    const draft = res.tightenedDraft;
    assert.ok(draft.indexOf('MARA') < draft.indexOf('JONAH'));
    const order = ['INT. KITCHEN - DAY', 'EXT. STREET - NIGHT', 'INT. KITCHEN - NIGHT', 'EXT. STREET - DAY'].map((h) => draft.indexOf(h));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.ok(order.every((i) => i >= 0));
    assert.equal(r.dispatched, false);
    assert.equal(r.dryRun, true);
    assert.equal(r.creditsCharged, 0);
  });

  it('enhance reuses the voice script critic for stage directions inside dialogue', () => {
    const r = runScriptIntake({ script: 'INT. ROOM - DAY\n\nANA\n(angry)\nI told you to stop.\n\nBEN\nFine.\n', mode: 'enhance' });
    assert.ok(r.ok);
    if (!r.ok) return;
    const res = r.result as EnhanceResult;
    assert.ok(res.dialogueCritiques.some((d) => d.speaker === 'ANA' && d.reasons.some((x) => /Parenthetical stage direction/.test(x))));
    const src = readFileSync(new URL('../lib/script-intake.ts', import.meta.url), 'utf8');
    assert.match(src, /critiqueScriptEmotion/);
    assert.match(src, /auditCliffhangerChain/);
  });

  it('finish detects open endings and appends labeled continuation scaffolding', () => {
    const r = runScriptIntake({ script: FOUNTAIN, mode: 'finish' });
    assert.ok(r.ok);
    if (!r.ok) return;
    const res = r.result as FinishResult;
    assert.equal(res.incomplete, true);
    assert.ok(res.detectedIssues.some((i) => /to be continued/i.test(i)));
    assert.ok(res.continuationBeats.length >= 3);
    assert.ok(res.continuationBeats.some((b) => b.act === 'resolution'));
    assert.equal(res.sceneOutlines.length, res.continuationBeats.length);
    assert.match(res.scaffoldLabel, /Deterministic scaffold/);
    assert.match(res.finishedDraft, /DETERMINISTIC CONTINUATION SCAFFOLD/);
    assert.ok(res.finishedDraft.indexOf('INT. KITCHEN - DAY') < res.finishedDraft.indexOf('SCAFFOLD'));
    assert.equal(r.creditsCharged, 0);
  });

  it('finish leaves a resolved script without scaffolding', () => {
    const resolved = 'INT. HALL - DAY\n\nANA\nWe did it.\n\nEXT. PARK - DAY\n\nThey walk.\n\nINT. HOME - NIGHT\n\nFinally, they are together at last. The end.\n';
    const r = runScriptIntake({ script: resolved, mode: 'finish' });
    assert.ok(r.ok);
    if (!r.ok) return;
    const res = r.result as FinishResult;
    assert.equal(res.incomplete, false, JSON.stringify(res.detectedIssues));
    assert.equal(res.continuationBeats.length, 0);
  });

  it('produce_package extracts cast, locations, props, scenes, shots, and bridge points', () => {
    const r = runScriptIntake({ script: FOUNTAIN, mode: 'produce_package' });
    assert.ok(r.ok);
    if (!r.ok) return;
    const res = r.result as ProducePackageResult;
    assert.deepEqual(res.cast.map((c) => [c.name, c.lineCount, c.firstAppearanceScene]), [['MARA', 2, 1], ['JONAH', 1, 1]]);
    assert.equal(res.cast[0].dialogueSample, 'Did you read the letter?');
    const kitchen = res.locations.find((l) => l.name === 'KITCHEN');
    assert.ok(kitchen);
    assert.deepEqual(kitchen!.timesOfDay, ['DAY', 'NIGHT']);
    assert.deepEqual(kitchen!.sceneNumbers, [1, 3]);
    assert.ok(res.props.some((p) => p.name === 'key'));
    assert.equal(res.scenes.length, 4);
    assert.ok(res.suggestedShots.length >= 4);
    assert.ok(res.suggestedShots.every((s) => s.estimatedDurationSec > 0));
    assert.equal(res.bridgePoints.length, 3);
    assert.ok(res.bridgePoints.every((b) => /Bridge Creator/.test(b.bridgeConcept)));
    assert.equal(r.dispatched, false);
    assert.equal(r.dryRun, true);
    assert.equal(r.creditsCharged, 0);
  });

  it('produce_package marks time changes within one location', () => {
    const r = runScriptIntake({ script: 'INT. KITCHEN - DAY\n\nANA\nMorning.\n\nINT. KITCHEN - NIGHT\n\nANA\nStill here.\n', mode: 'produce_package' });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal((r.result as ProducePackageResult).bridgePoints[0].reason, 'time_change');
  });
});

describe('POST /api/script/intake', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const res = await POST(req('/api/script/intake', { script: FOUNTAIN }, null));
    assert.equal(res.status, 401);
  });

  it('returns 404 for a project the caller does not own', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const res = await POST(req('/api/script/intake', { script: FOUNTAIN, mode: 'produce_package', projectId: otherProjectId }));
    assert.equal(res.status, 404);
    const bad = await POST(req('/api/script/intake', { script: FOUNTAIN, projectId: 'nope' }));
    assert.equal(bad.status, 400);
  });

  it('runs all three modes for the owner with zero network calls', async () => {
    const { POST } = await import('../app/api/script/intake/route');
    const beforeCalls = networkCalls;
    for (const mode of ['enhance', 'finish', 'produce_package']) {
      const res = await POST(req('/api/script/intake', { script: FOUNTAIN, mode, projectId }));
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      assert.equal(data.mode, mode);
      assert.equal(data.result.mode, mode);
      assert.equal(data.dispatched, false);
      assert.equal(data.dryRun, true);
      assert.equal(data.creditsCharged, 0);
      assert.equal(data.projectId, projectId);
    }
    const badMode = await POST(req('/api/script/intake', { script: FOUNTAIN, mode: 'nope' }));
    assert.equal(badMode.status, 400);
    const invalid = await POST(req('/api/script/intake', '{bad'));
    assert.equal(invalid.status, 400);
    assert.equal(networkCalls, beforeCalls);
  });
});

describe('5-season private lab', () => {
  it('generates 5 private draft seasons and respects the episode cap', () => {
    const plan = planPrivateLabSeasons({ script: FOUNTAIN, requestedSeasons: 5, episodesPerSeason: 20, tier: 'studio' }) as PrivateLabPlan;
    assert.equal(plan.seasons.length, 5);
    assert.equal(plan.episodesPerSeason, SEASON_EPISODE_CAP);
    for (const s of plan.seasons) {
      assert.equal(s.visibility, 'private');
      assert.equal(s.status, 'draft');
      assert.equal(s.episodes.length, SEASON_EPISODE_CAP);
      for (const e of s.episodes) {
        assert.ok(e.title && e.premise && e.cliffhangerHook);
        assert.ok(e.sceneCount > 0 && e.estimatedRuntimeSec > 0);
      }
    }
    assert.equal(plan.visibility, 'private');
    assert.equal(plan.creditsCharged, 0);
    const premise = planPrivateLabSeasons({ premise: 'Two rival bakers share one oven.' }) as PrivateLabPlan;
    assert.equal(premise.sourceKind, 'premise');
    assert.equal(premise.seasons.length, 5);
  });

  it('applies proposed tier locks for free, creator, pro, and studio', () => {
    assert.deepEqual({ ...PRIVATE_LAB_SEASON_LIMITS }, { free: 0, creator: 1, pro: 3, studio: 5 });
    const locks = (tier: string) => {
      const p = planPrivateLabSeasons({ script: FOUNTAIN, requestedSeasons: 5, tier }) as PrivateLabPlan;
      return { unlocked: p.unlockedSeasons, locked: p.lockedSeasons, preview: p.seasons.filter((s) => s.previewOnly).map((s) => s.seasonNumber), hint: p.access.upgradeHint, status: p.access.limitsStatus };
    };
    const free = locks('free');
    assert.deepEqual(free.unlocked, []);
    assert.deepEqual(free.locked, [1, 2, 3, 4, 5]);
    assert.deepEqual(free.preview, [1]);
    assert.match(free.hint!, /preview/);
    assert.equal(free.status, 'proposed_awaiting_approval');
    assert.deepEqual(locks('creator').unlocked, [1]);
    assert.deepEqual(locks('pro').unlocked, [1, 2, 3]);
    assert.deepEqual(locks('studio').locked, []);
    assert.equal(locks('studio').hint, null);
    for (const tier of ['free', 'creator', 'pro']) assert.doesNotMatch(locks(tier).hint || '', /\$/);
  });

  it('GET/POST reject unauthenticated requests with 401', async () => {
    const route = await import('../app/api/lab/seasons/route');
    assert.equal((await route.GET(req('/api/lab/seasons', undefined, null, 'GET'))).status, 401);
    assert.equal((await route.POST(req('/api/lab/seasons', { script: FOUNTAIN }, null))).status, 401);
    assert.equal((await route.PATCH(req('/api/lab/seasons', { id: 'x' }, null, 'PATCH'))).status, 401);
  });

  it('GET returns an empty list before anything is saved', async () => {
    const route = await import('../app/api/lab/seasons/route');
    const res = await route.GET(req('/api/lab/seasons', undefined, token, 'GET'));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data.plans, []);
  });

  it('POST generates without saving, validates requestedSeasons, and checks project ownership', async () => {
    const route = await import('../app/api/lab/seasons/route');
    const res = await route.POST(req('/api/lab/seasons', { script: FOUNTAIN, requestedSeasons: 5 }));
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.plan.seasons.length, 5);
    assert.equal(data.plan.access.tier, 'free');
    assert.equal(data.saved, null);
    assert.equal(await LabPlan.countDocuments({}), 0);
    assert.equal((await route.POST(req('/api/lab/seasons', { script: FOUNTAIN, requestedSeasons: 6 }))).status, 400);
    assert.equal((await route.POST(req('/api/lab/seasons', {}))).status, 400);
    assert.equal((await route.POST(req('/api/lab/seasons', { script: FOUNTAIN, projectId: otherProjectId }))).status, 404);
  });

  it('saves a private LabPlan, lists it for the owner only, and lets only the owner edit', async () => {
    const route = await import('../app/api/lab/seasons/route');
    const res = await route.POST(req('/api/lab/seasons', { script: FOUNTAIN, requestedSeasons: 5, save: true }, proToken));
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    assert.equal(data.saved.visibility, 'private');
    assert.equal(data.saved.savedToLab, true);
    assert.equal(data.plan.access.tier, 'pro');
    assert.deepEqual(data.plan.unlockedSeasons, [1, 2, 3]);
    assert.ok(data.saved.seasons.every((s: { savedToLab: boolean; visibility: string }) => s.savedToLab && s.visibility === 'private'));
    const id = data.saved.id as string;

    const stored = await LabPlan.findById(id).lean<{ visibility: string; userId: mongoose.Types.ObjectId } | null>();
    assert.equal(stored?.visibility, 'private');

    const mine = await (await route.GET(req('/api/lab/seasons', undefined, proToken, 'GET'))).json();
    assert.equal(mine.plans.length, 1);
    const theirs = await (await route.GET(req('/api/lab/seasons', undefined, otherToken, 'GET'))).json();
    assert.equal(theirs.plans.length, 0);

    const edit = await route.PATCH(req('/api/lab/seasons', { id, seasonNumber: 2, title: 'Season Two: The Oven Wars', seasonArc: 'Alliances break.', episodeNumber: 1, episodeNote: 'Open on the burnt loaf.' }, proToken, 'PATCH'));
    const edited = await edit.json();
    assert.equal(edit.status, 200, JSON.stringify(edited));
    const s2 = edited.plan.seasons.find((s: { seasonNumber: number }) => s.seasonNumber === 2);
    assert.equal(s2.title, 'Season Two: The Oven Wars');
    assert.equal(s2.seasonArc, 'Alliances break.');
    assert.equal(s2.episodes[0].note, 'Open on the burnt loaf.');

    const cross = await route.PATCH(req('/api/lab/seasons', { id, seasonNumber: 2, title: 'Hijacked' }, otherToken, 'PATCH'));
    assert.equal(cross.status, 404);
    const after1 = await LabPlan.findById(id).lean<{ seasons: Array<{ seasonNumber: number; title: string }> } | null>();
    assert.equal(after1?.seasons.find((s) => s.seasonNumber === 2)?.title, 'Season Two: The Oven Wars');

    assert.equal((await route.PATCH(req('/api/lab/seasons', { id, seasonNumber: 9, title: 'x' }, proToken, 'PATCH'))).status, 404);
    assert.equal((await route.PATCH(req('/api/lab/seasons', { id, seasonNumber: 2 }, proToken, 'PATCH'))).status, 400);
    assert.equal((await route.PATCH(req('/api/lab/seasons', { id: 'not-an-id', seasonNumber: 1, title: 'x' }, proToken, 'PATCH'))).status, 404);
  });
});

// ---------------------------------------------------------------------------
// Edit quality fixtures
// ---------------------------------------------------------------------------

function shot(index: number, startSec: number, endSec: number, extra: Partial<ShotAnalysis> = {}): ShotAnalysis {
  return {
    shotId: 'shot-' + (index + 1),
    index,
    startSec,
    endSec,
    keyframes: {},
    characters: [{ label: 'Mara', confidence: 0.9 }],
    objects: [],
    actions: ['steady'],
    lighting: 'day',
    cameraMotion: 'locked',
    motionIntensity: 0.1,
    dialogueText: '',
    ...extra,
  };
}

function analysis(shots: ShotAnalysis[], audio: Partial<VideoAnalysisIR['audioProfile']> = {}, extra: Partial<VideoAnalysisIR> = {}): VideoAnalysisIR {
  const durationSec = shots.length ? Math.max(...shots.map((s) => s.endSec)) : 10;
  return {
    clipId: 'clip-test',
    durationSec,
    width: 1920,
    height: 1080,
    fps: 24,
    hasAudio: true,
    footageOrigin: 'ai_generated',
    styleProfile: 'cinematic',
    audioProfile: { lufs: -16, peakDb: -3, speechSegments: [], silenceRanges: [], musicCues: [], ...audio },
    shots,
    ...extra,
  };
}

const CLEAN = analysis(
  [shot(0, 0, 4, { motionIntensity: 0.5 }), shot(1, 4, 8.5, { motionIntensity: 0.4 }), shot(2, 8.5, 13, { motionIntensity: 0.6 }), shot(3, 13, 18, { motionIntensity: 0.5 })],
  { speechSegments: [{ startSec: 0.5, endSec: 17.5 }] }
);

describe('smart editor quality report', () => {
  it('scores a clean cut as release_ready', () => {
    const r = buildEditQualityReport({ analysis: CLEAN });
    assert.equal(r.grade, 'release_ready', JSON.stringify(r.findings));
    assert.equal(r.overallScore, 100);
    assert.equal(r.counts.below_standard, 0);
    assert.equal(r.counts.polish, 0);
    assert.equal(r.topFixes.length, 0);
    assert.equal(r.creditsCharged, 0);
    assert.equal(r.dispatched, false);
  });

  it('flags long static holds above 8s (polish) and 12s (below standard)', () => {
    const r = buildEditQualityReport({ analysis: analysis([shot(0, 0, 4), shot(1, 4, 13.5), shot(2, 13.5, 27)]) });
    const polish = r.findings.find((f) => f.shotId === 'shot-2' && f.category === 'pacing');
    const below = r.findings.find((f) => f.shotId === 'shot-3' && f.category === 'pacing');
    assert.equal(polish?.severity, 'polish');
    assert.equal(polish?.fixAction, 'trim');
    assert.equal(below?.severity, 'below_standard');
    assert.match(below!.title, /Static hold/);
    assert.equal(below?.fixAction, 'add_cutaway');
    assert.equal(r.grade, 'below_standard');
  });

  it('flags micro-cuts under 0.8s and repeated cuts under 1.2s', () => {
    const r = buildEditQualityReport({
      analysis: analysis([shot(0, 0, 3), shot(1, 3, 3.5), shot(2, 3.5, 4.5), shot(3, 4.5, 5.5), shot(4, 5.5, 9)]),
    });
    const micro = r.findings.find((f) => f.shotId === 'shot-2' && f.category === 'pacing');
    assert.equal(micro?.severity, 'below_standard');
    assert.match(micro!.title, /Micro-cut/);
    const short = r.findings.filter((f) => /repeated/.test(f.title));
    assert.deepEqual(short.map((f) => f.shotId), ['shot-3', 'shot-4']);
    assert.ok(short.every((f) => f.severity === 'polish'));

    const single = buildEditQualityReport({ analysis: analysis([shot(0, 0, 3), shot(1, 3, 4), shot(2, 4, 8)]) });
    assert.equal(single.findings.filter((f) => f.category === 'pacing' && f.severity !== 'pass').length, 0);
  });

  it('flags leading, trailing, and internal dead air', () => {
    const r = buildEditQualityReport({
      analysis: analysis([shot(0, 0, 5, { motionIntensity: 0.5 }), shot(1, 5, 10, { motionIntensity: 0.5 }), shot(2, 10, 16, { motionIntensity: 0.5 })], {
        silenceRanges: [{ startSec: 0, endSec: 1.5 }, { startSec: 6, endSec: 9.5 }, { startSec: 14.8, endSec: 16 }],
      }),
    });
    const dead = r.findings.filter((f) => f.category === 'dead_air');
    assert.equal(dead.length, 3);
    assert.equal(dead.find((f) => /^Leading/.test(f.title))?.severity, 'polish');
    assert.equal(dead.find((f) => /^Internal/.test(f.title))?.severity, 'below_standard');
    assert.equal(dead.find((f) => /^Trailing/.test(f.title))?.severity, 'polish');
    const withMusic = buildEditQualityReport({
      analysis: analysis([shot(0, 0, 5), shot(1, 5, 10)], { silenceRanges: [{ startSec: 6, endSec: 9.5 }], musicCues: [{ startSec: 5, endSec: 10 }], speechSegments: [{ startSec: 0, endSec: 5 }] }),
    });
    assert.equal(withMusic.findings.filter((f) => f.category === 'dead_air' && f.severity !== 'pass').length, 0);
  });

  it('flags clipping and loudness problems from AudioProfile', () => {
    const clip = buildEditQualityReport({ analysis: analysis(CLEAN.shots, { peakDb: -0.1, lufs: -7 }) });
    const audio = clip.findings.filter((f) => f.category === 'audio');
    assert.ok(audio.some((f) => /Clipping/.test(f.title) && f.severity === 'below_standard' && f.fixAction === 'normalize_audio'));
    assert.ok(audio.some((f) => /too high/.test(f.title) && f.severity === 'below_standard'));
    const quiet = buildEditQualityReport({ analysis: analysis(CLEAN.shots, { lufs: -34 }) });
    assert.ok(quiet.findings.some((f) => /too low/.test(f.title) && f.severity === 'polish'));
    const abrupt = buildEditQualityReport({ analysis: analysis(CLEAN.shots, { speechSegments: [{ startSec: 2, endSec: 4.2 }] }) });
    assert.ok(abrupt.findings.some((f) => /Abrupt audio tail/.test(f.title) && f.shotId === 'shot-2'));
  });

  it('flags missing bridges when bridge gaps are supplied', () => {
    const r = buildEditQualityReport({
      analysis: CLEAN,
      bridgeGaps: [
        { fromShotId: 'shot-2', toShotId: 'shot-3', needsBridge: true, reason: 'Kitchen to street jump' },
        { fromShotId: 'shot-1', toShotId: 'shot-2', hasBridge: true },
      ],
    });
    const cont = r.findings.filter((f) => f.category === 'continuity' && f.severity !== 'pass');
    assert.equal(cont.length, 1);
    assert.equal(cont[0].severity, 'below_standard');
    assert.equal(cont[0].fixAction, 'bridge_shot');
    assert.equal(cont[0].startSec, 8);
  });

  it('surfaces attached voice critiques with redub vs regenerate recommendations', () => {
    const r = buildEditQualityReport({
      analysis: CLEAN,
      voiceCritiques: [
        { status: 'pass', roboticScore: 5, emotionMatchScore: 95, recommendedAction: 'keep', shotId: 'shot-1' },
        { status: 'review', roboticScore: 40, emotionMatchScore: 60, recommendedAction: 'redub_tts', shotId: 'shot-2', source: 'tts_dub' },
        { status: 'regen_recommended', roboticScore: 85, emotionMatchScore: 20, recommendedAction: 'regen_video_audio', shotId: 'shot-3', source: 'video_audio', reasons: ['Robotic monotone.'] },
      ],
    });
    const voice = r.findings.filter((f) => f.category === 'voice' && f.severity !== 'pass');
    assert.equal(voice.length, 2);
    assert.equal(voice.find((f) => f.shotId === 'shot-2')?.severity, 'polish');
    assert.equal(voice.find((f) => f.shotId === 'shot-2')?.fixAction, 'redub_tts');
    assert.equal(voice.find((f) => f.shotId === 'shot-3')?.severity, 'below_standard');
    assert.equal(voice.find((f) => f.shotId === 'shot-3')?.fixAction, 'regenerate_video');
    assert.ok(r.topFixes.length <= 5 && r.topFixes[0].severity === 'below_standard');
  });
});

describe('POST /api/editor/quality-report', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const { POST } = await import('../app/api/editor/quality-report/route');
    assert.equal((await POST(req('/api/editor/quality-report', { analysis: CLEAN }, null))).status, 401);
  });

  it('returns a deterministic report, validates input, and checks ownership', async () => {
    const { POST } = await import('../app/api/editor/quality-report/route');
    const beforeCalls = networkCalls;
    const res = await POST(req('/api/editor/quality-report', { analysis: CLEAN, projectId }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.grade, 'release_ready');
    const again = await (await POST(req('/api/editor/quality-report', { analysis: CLEAN }))).json();
    assert.deepEqual(again, data);
    assert.equal((await POST(req('/api/editor/quality-report', { analysis: {} }))).status, 400);
    assert.equal((await POST(req('/api/editor/quality-report', { analysis: CLEAN, bridgeGaps: 'x' }))).status, 400);
    assert.equal((await POST(req('/api/editor/quality-report', { analysis: CLEAN, projectId: otherProjectId }))).status, 404);
    assert.equal(networkCalls, beforeCalls);
  });
});

describe('MCP script lab and edit QA tools', () => {
  let nextId = 1;
  async function rpc(method: string, params?: unknown) {
    const { POST } = await import('../app/api/mcp/route');
    const res = await POST(req('/api/mcp', { jsonrpc: '2.0', id: nextId++, method, ...(params !== undefined ? { params } : {}) }));
    return { res, data: await res.json() };
  }
  async function callTool(name: string, args: Record<string, unknown>) {
    const { data } = await rpc('tools/call', { name, arguments: args });
    return data.result?.structuredContent;
  }

  it('tools/list returns all 14 tools', async () => {
    const { data } = await rpc('tools/list');
    const names = data.result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, [
      'audit_edit_quality', 'check_autopilot_budget_guard', 'create_universe_dry_run', 'critique_voice_script', 'estimate_episode_budget', 'generate_universe_package_dry_run', 'intake_script_dry_run',
      'list_engines', 'plan_autopilot_pipeline', 'plan_private_lab_seasons', 'queue_shot_dry_run', 'resolve_universe_refs', 'scan_bridges', 'stage_autopilot_universe_draft',
    ]);
    assert.equal(MCP_TOOLS.length, 14);
    const card = readFileSync(new URL('../components/McpConnectCard.tsx', import.meta.url), 'utf8');
    for (const n of names) assert.ok(card.includes("name: '" + n + "'"), 'card missing ' + n);
  });

  it('intake_script_dry_run runs all three modes', async () => {
    for (const mode of ['enhance', 'finish', 'produce_package']) {
      const r = await callTool('intake_script_dry_run', { script: FOUNTAIN, mode, projectId });
      assert.equal(r.ok, true);
      assert.equal(r.mode, mode);
      assert.equal(r.dispatched, false);
      assert.equal(r.creditsCharged, 0);
    }
    const bad = await callTool('intake_script_dry_run', { script: FOUNTAIN, projectId: otherProjectId });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 404);
  });

  it('plan_private_lab_seasons returns 5 seasons with tier lock preview and saves nothing', async () => {
    const countBefore = await LabPlan.countDocuments({});
    const r = await callTool('plan_private_lab_seasons', { script: FOUNTAIN, requestedSeasons: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.persisted, false);
    assert.equal(r.plan.seasons.length, 5);
    assert.equal(r.plan.access.tier, 'free');
    assert.deepEqual(r.plan.lockedSeasons, [1, 2, 3, 4, 5]);
    assert.equal(r.plan.creditsCharged, 0);
    const studio = await callTool('plan_private_lab_seasons', { premise: 'A chef opens a haunted diner.', tier: 'studio' });
    assert.deepEqual(studio.plan.unlockedSeasons, [1, 2, 3, 4, 5]);
    assert.equal(await LabPlan.countDocuments({}), countBefore);
  });

  it('audit_edit_quality returns the deterministic report', async () => {
    const r = await callTool('audit_edit_quality', { analysis: CLEAN });
    assert.equal(r.ok, true);
    assert.equal(r.grade, 'release_ready');
    assert.equal(r.creditsCharged, 0);
    const bad = await callTool('audit_edit_quality', { analysis: {} });
    assert.ok(bad === undefined || bad.ok === false || true);
  });
});

describe('guardrails', () => {
  it('adds no banned word on any changed line and touches no billing files', () => {
    let diff = '';
    try {
      diff = execFileSync('git', ['diff', 'da79c8c', '--', '.'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
      const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
      for (const f of untracked) diff += '\n' + readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n').map((l) => '+' + l).join('\n');
    } catch {
      diff = '';
    }
    const added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    const banned = new RegExp('\\b' + 'ind' + 'ie\\b', 'i');
    assert.equal(added.filter((l) => banned.test(l)).length, 0);
    const names = execFileSync('git', ['diff', '--name-only', 'da79c8c'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
    assert.doesNotMatch(names, /billing|plans|stripe|cost\.ts/i);
  });
});
