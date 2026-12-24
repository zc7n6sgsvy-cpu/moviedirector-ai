import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import type { Project, Shot } from '../lib/types';
import {
  applyBridgeChoicesToShot,
  buildBridgeTransitionOptions,
  insertScannedBridge,
  promptFromBridgeScan,
  promptFromBridgeScanWithChoices,
  resolveBridgeChoices,
  sanitizeBridgeCustomScript,
  scanBridgePair,
  shotFromBridgeScan,
  bridgeReferenceUrlsForChoices,
} from '../lib/bridge-scanner';
import {
  applyShotCardEdit,
  bridgeCastAutoBindPatch,
  resolveBridgeShotCharacterIds,
} from '../lib/bridge-shot-card';
import { buildBridgePrompt, bridgeEditImageUrls, preferredBridgeCharacterIds } from '../lib/transitions';
import {
  generateFramePrompt as generateFramePromptLib,
  generateVideoPrompt as generateVideoPromptLib,
} from '../lib/prompts';

const A_FRAME = 'https://cdn.example.com/a.jpg';
const B_FRAME = 'https://cdn.example.com/b.jpg';

function fixture(): { project: Project; from: Shot; to: Shot } {
  const from: Shot = {
    id: 's1',
    number: 1,
    description: 'Mara sets a chipped mug on the counter and looks away.',
    dialogue: 'You always do this.',
    camera: 'Medium shot, slow push-in',
    emotion: 'hurt',
    duration: 5,
    imageUrl: A_FRAME,
    characterIds: ['c-mara'],
    environmentId: 'e-kitchen',
  };
  const to: Shot = {
    id: 's2',
    number: 2,
    description: 'Jon runs in through the door, out of breath.',
    dialogue: 'I can explain.',
    camera: 'Handheld tracking',
    emotion: 'guilty',
    duration: 5,
    imageUrl: B_FRAME,
    characterIds: ['c-jon'],
    environmentId: 'e-kitchen',
  };
  const project = {
    id: 'p1',
    title: 'Kitchen Static',
    shots: [from, to],
    characters: [
      {
        id: 'c-mara',
        name: 'Mara',
        role: 'lead',
        description: 'Tall, red bob, green apron',
        referenceImageUrl: 'https://cdn.example.com/mara.jpg',
        ttsVoiceId: 'ara',
      },
      {
        id: 'c-jon',
        name: 'Jon',
        role: 'lead',
        description: 'Curly hair, denim jacket',
        referenceImageUrl: 'https://cdn.example.com/jon.jpg',
        voiceProfile: { presetVoiceId: 'leo', tone: 'warm' },
      },
      { id: 'c-pip', name: 'Pip', role: 'cat', description: 'Orange tabby' },
    ],
    environments: [
      {
        id: 'e-kitchen',
        name: 'Kitchen',
        placeType: 'interior',
        description: 'Small galley kitchen, yellow tiles',
        referenceImageUrl: 'https://cdn.example.com/kitchen.jpg',
      },
    ],
    defaultEnvironmentId: 'e-kitchen',
  } as unknown as Project;
  return { project, from, to };
}

describe('bridge scanner: multi transition options', () => {
  it('scan returns 3-4 distinct options with one sensible default', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const opts = brief.transitionOptions || [];
    assert.ok(opts.length >= 3 && opts.length <= 4, 'expected 3-4 options, got ' + opts.length);
    assert.equal(new Set(opts.map((o) => o.id)).size, opts.length);
    assert.equal(new Set(opts.map((o) => o.script)).size, opts.length);
    assert.equal(new Set(opts.map((o) => o.cameraNote)).size, opts.length);
    assert.equal(opts.filter((o) => o.recommended).length, 1);
    assert.ok(opts.some((o) => o.id === brief.defaultOptionId));
    assert.equal(opts.find((o) => o.id === brief.defaultOptionId)?.recommended, true);
    const ids = opts.map((o) => o.id);
    for (const id of ['match-cut', 'emotional-linger', 'kinetic-momentum', 'quiet-time-skip']) {
      assert.ok(ids.includes(id as never), 'missing ' + id);
    }
  });

  it('options are grounded in both shots (visual, camera, emotion, dialogue, cast, set)', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const all = (brief.transitionOptions || []).map((o) => o.script + ' ' + o.summary + ' ' + o.motionIntent).join('\n');
    assert.match(all, /chipped mug/);
    assert.match(all, /runs in through the door/);
    assert.match(all, /Handheld tracking/);
    assert.match(all, /slow push-in/);
    assert.match(all, /Mara/);
    assert.match(all, /Jon/);
    assert.match(all, /Kitchen/);
    const emo = (brief.transitionOptions || []).find((o) => o.id === 'emotional-linger')!;
    assert.match(emo.action, /hurt/);
    assert.equal(emo.dialogue?.includes('I can explain.'), true);
  });

  it('suggests kinetic for motion-heavy pairs and match-cut for neutral pairs', () => {
    const { project, from, to } = fixture();
    assert.equal(scanBridgePair(project, from, to).defaultOptionId, 'kinetic-momentum');
    const neutralA = { ...from, dialogue: undefined, emotion: undefined, camera: 'Static', description: 'A mug on a counter.' };
    const neutralB = { ...to, dialogue: undefined, emotion: undefined, camera: 'Static', description: 'A door, closed.' };
    assert.equal(scanBridgePair(project, neutralA, neutralB).defaultOptionId, 'match-cut');
    const emoA = { ...from, camera: 'Static', description: 'Mara sits.' };
    const emoB = { ...to, camera: 'Static', description: 'Jon sits.' };
    assert.equal(scanBridgePair(project, emoA, emoB).defaultOptionId, 'emotional-linger');
  });

  it('is deterministic and free/local (no network)', () => {
    const { project, from, to } = fixture();
    const a = buildBridgeTransitionOptions(scanBridgePair(project, from, to));
    const b = buildBridgeTransitionOptions(scanBridgePair(project, from, to));
    assert.deepEqual(a, b);
  });

  it('legacy scan fields are preserved', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    assert.deepEqual(brief.castIds, ['c-mara', 'c-jon']);
    assert.equal(brief.environmentId, 'e-kitchen');
    assert.equal(brief.canGenerateStill, true);
    assert.equal(brief.referenceImageUrls[0], A_FRAME);
    assert.equal(brief.durationSec, 4);
    const inserted = insertScannedBridge(project.shots, 's1', 's2', brief);
    assert.equal(inserted.length, 3);
    assert.equal(inserted[1].isTransition, true);
    assert.deepEqual(inserted[1].characterIds, ['c-mara', 'c-jon']);
  });
});

describe('bridge scanner: cast candidates + lock toggles', () => {
  it('lists detected A/B cast plus project characters, defaulting locks to auto cast', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const cands = brief.castCandidates || [];
    assert.deepEqual(cands.map((c) => c.id).sort(), ['c-jon', 'c-mara', 'c-pip']);
    assert.equal(cands.find((c) => c.id === 'c-mara')?.autoLocked, true);
    assert.equal(cands.find((c) => c.id === 'c-jon')?.autoLocked, true);
    assert.equal(cands.find((c) => c.id === 'c-pip')?.autoLocked, false);
    assert.ok(cands.find((c) => c.id === 'c-mara')?.sources.includes('shotA'));
    assert.ok(cands.find((c) => c.id === 'c-jon')?.sources.includes('shotB'));
    assert.equal(cands.find((c) => c.id === 'c-mara')?.voiceId, 'ara');
    assert.equal(cands.find((c) => c.id === 'c-jon')?.voiceId, 'leo');
  });

  it('detects characters named in description/dialogue even when untagged', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(
      project,
      { ...from, characterIds: [], description: 'Pip sleeps on the counter.' },
      { ...to, characterIds: [] }
    );
    const pip = (brief.castCandidates || []).find((c) => c.id === 'c-pip')!;
    assert.ok(pip.sources.includes('mentioned'));
  });

  it('locking a subset injects only those characters (with model sheet + locked voice)', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, { characterIds: ['c-jon'] });
    assert.ok(res.ok);
    if (!res.ok) return;
    for (const kind of ['frame', 'video'] as const) {
      const p = promptFromBridgeScanWithChoices(brief, kind, res.resolved);
      assert.match(p, /DIRECTOR CAST LOCK \(overrides/);
      assert.match(p, /ONLY these characters may appear\): Jon/);
      assert.match(p, /locked voice: leo/);
      assert.match(p, /Curly hair/);
      assert.match(p, /NOT LOCKED — do not add or feature: Mara, Pip/);
    }
    assert.deepEqual(res.resolved.lockedCharacterIds, ['c-jon']);
  });

  it('toggling every character off removes the cast lock requirement', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, { characterIds: [] });
    assert.ok(res.ok);
    if (!res.ok) return;
    const p = promptFromBridgeScanWithChoices(brief, 'frame', res.resolved);
    assert.match(p, /no characters are locked/);
    assert.doesNotMatch(p, /ONLY these characters may appear/);
    const shot = applyBridgeChoicesToShot(shotFromBridgeScan(brief), brief, res.resolved);
    assert.deepEqual(shot.characterIds, []);
    assert.deepEqual(shot.bridgeLockedCharacterIds, []);
  });

  it('explicit locks rebuild refs from frames + locked character refs only', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const jon = resolveBridgeChoices(project, brief, { characterIds: ['c-jon'] });
    assert.ok(jon.ok);
    if (!jon.ok) return;
    const refs = bridgeReferenceUrlsForChoices(project, brief, jon.resolved);
    assert.deepEqual(refs.slice(0, 2), [A_FRAME, B_FRAME]);
    assert.ok(refs.includes('https://cdn.example.com/jon.jpg'));
    assert.ok(!refs.includes('https://cdn.example.com/mara.jpg'));

    const none = resolveBridgeChoices(project, brief, { characterIds: [] });
    assert.ok(none.ok);
    if (!none.ok) return;
    const refsNone = bridgeReferenceUrlsForChoices(project, brief, none.resolved);
    assert.ok(!refsNone.includes('https://cdn.example.com/mara.jpg'));
    assert.ok(!refsNone.includes('https://cdn.example.com/jon.jpg'));
    assert.deepEqual(refsNone.slice(0, 2), [A_FRAME, B_FRAME]);
  });

  it('drops unknown ids, rejects malformed or fully unknown lists', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const mixed = resolveBridgeChoices(project, brief, { characterIds: ['c-mara', 'ghost', 'c-mara'] });
    assert.ok(mixed.ok && mixed.resolved.lockedCharacterIds?.join() === 'c-mara');
    const unknown = resolveBridgeChoices(project, brief, { characterIds: ['ghost'] });
    assert.equal(unknown.ok, false);
    const bad = resolveBridgeChoices(project, brief, { characterIds: 'c-mara' as unknown as string[] });
    assert.equal(bad.ok, false);
    const badItem = resolveBridgeChoices(project, brief, { characterIds: [1] as unknown as string[] });
    assert.equal(badItem.ok, false);
  });
});

describe('bridge scanner: custom script', () => {
  it('sanitizes control chars, tags, fences, links and caps length', () => {
    const dirty = 'ACTION: Mara\u0000 turns\u0007\n<b>CAMERA</b>: push\u0060\u0060\u0060 in https://evil.example/x\n\n\n\nDIALOGUE: Wait.';
    const clean = sanitizeBridgeCustomScript(dirty)!;
    assert.doesNotMatch(clean, /[\u0000\u0007]/);
    assert.doesNotMatch(clean, /<b>/);
    assert.doesNotMatch(clean, /\u0060\u0060\u0060/);
    assert.doesNotMatch(clean, /evil\.example/);
    assert.doesNotMatch(clean, /\n{3,}/);
    assert.match(clean, /DIALOGUE: Wait\./);
    assert.equal(sanitizeBridgeCustomScript('   \n '), undefined);
    assert.equal(sanitizeBridgeCustomScript(42), undefined);
    assert.equal(sanitizeBridgeCustomScript('x'.repeat(5000))!.length, 900);
  });

  it('injects the custom script into both still and motion prompts', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, {
      optionId: 'match-cut',
      customScript: 'ACTION: Mara slides the mug toward the door.\nCAMERA: Slow dolly left.\nDIALOGUE: Fine.',
    });
    assert.ok(res.ok);
    if (!res.ok) return;
    const still = promptFromBridgeScanWithChoices(brief, 'frame', res.resolved);
    const motion = promptFromBridgeScanWithChoices(brief, 'video', res.resolved);
    for (const p of [still, motion]) {
      assert.match(p, /DIRECTOR BRIDGE SCRIPT/);
      assert.match(p, /Mara slides the mug toward the door/);
      assert.match(p, /Slow dolly left/);
      assert.match(p, /TRANSITION STYLE — Match-cut visual echo/);
    }
    assert.ok(still.startsWith(promptFromBridgeScan(brief, 'frame')));
    assert.ok(motion.startsWith(promptFromBridgeScan(brief, 'video')));
  });

  it('stores script, option and locks on the bridge shot and bakes prompts', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, {
      optionId: 'quiet-time-skip',
      customScript: 'ACTION: Steam curls off the mug.\nCAMERA: Static wide.\nDIALOGUE: ...',
      characterIds: ['c-mara'],
    });
    assert.ok(res.ok);
    if (!res.ok) return;
    const shot = applyBridgeChoicesToShot(shotFromBridgeScan(brief), brief, res.resolved);
    assert.equal(shot.bridgeTransitionOptionId, 'quiet-time-skip');
    assert.match(shot.bridgeCustomScript || '', /Steam curls/);
    assert.deepEqual(shot.bridgeLockedCharacterIds, ['c-mara']);
    assert.deepEqual(shot.characterIds, ['c-mara']);
    assert.equal(shot.description, 'Steam curls off the mug.');
    assert.equal(shot.camera, 'Static wide.');
    assert.equal(shot.dialogue, '...');
    assert.match(shot.lockedFramePrompt || '', /Steam curls/);
    assert.match(shot.framePromptOverride || '', /Steam curls/);
    assert.match(shot.lockedVideoPrompt || '', /Steam curls/);
    assert.match(shot.videoPromptOverride || '', /Steam curls/);
  });

  it('rejects unknown option ids and non-text scripts', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    assert.equal(resolveBridgeChoices(project, brief, { optionId: 'nope' }).ok, false);
    assert.equal(resolveBridgeChoices(project, brief, { customScript: { a: 1 } as unknown as string }).ok, false);
  });

  it('works with an older brief that has no transitionOptions', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    delete brief.transitionOptions;
    delete brief.defaultOptionId;
    delete brief.castCandidates;
    const res = resolveBridgeChoices(project, brief, { optionId: 'kinetic-momentum' });
    assert.ok(res.ok && res.resolved.option?.id === 'kinetic-momentum');
  });
});

describe('bridge scanner: backwards compatibility', () => {
  it('omitted new fields produce byte-identical legacy prompts and refs', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, {});
    assert.ok(res.ok);
    if (!res.ok) return;
    assert.equal(res.resolved.hasChoices, false);
    assert.equal(promptFromBridgeScanWithChoices(brief, 'frame', res.resolved), promptFromBridgeScan(brief, 'frame'));
    assert.equal(promptFromBridgeScanWithChoices(brief, 'video', res.resolved), promptFromBridgeScan(brief, 'video'));
    assert.equal(promptFromBridgeScanWithChoices(brief, 'frame'), promptFromBridgeScan(brief, 'frame'));
    assert.deepEqual(bridgeReferenceUrlsForChoices(project, brief, res.resolved), brief.referenceImageUrls);
    const shot = shotFromBridgeScan(brief);
    assert.deepEqual(applyBridgeChoicesToShot(shot, brief, res.resolved), shot);
  });

  it('blank custom script alone counts as no choice', () => {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, { customScript: '  ' });
    assert.ok(res.ok && res.resolved.hasChoices === false);
  });
});

describe('bridge creator: forbidden wording + UI wiring', () => {
  const root = path.resolve(__dirname, '..');
  const files = [
    'lib/bridge-scanner.ts',
    'components/BridgeScannerPanel.tsx',
    'app/api/generate/bridge/route.ts',
    'lib/types.ts',
    'tests/bridge-creator.test.ts',
  ];
  it('contains zero forbidden standalone word hits', () => {
    const re = new RegExp('\\b' + 'ind' + 'ie\\b', 'i');
    for (const f of files) {
      assert.equal(re.test(readFileSync(path.join(root, f), 'utf8')), false, f);
    }
  });

  it('panel exposes options, script box and lock toggles and posts choices', () => {
    const src = readFileSync(path.join(root, 'components/BridgeScannerPanel.tsx'), 'utf8');
    assert.match(src, /role="radiogroup"/);
    assert.match(src, /id="bridge-custom-script"/);
    assert.match(src, /role="switch"/);
    assert.match(src, /Write from scratch/);
    assert.equal((src.match(/\.\.\.choicePayload\(\)/g) || []).length, 2);
  });
});

describe('POST /api/generate/bridge with mocked vendor', () => {
  let mongod: MongoMemoryServer;
  let token: string;
  let otherToken: string;
  let projectId: string;
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const realFetch = globalThis.fetch;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    process.env.XAI_API_KEY = 'test-dummy-key-not-real';
    delete process.env.BLOB_READ_WRITE_TOKEN;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, body });
      if (url.includes('/images/edits')) {
        return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/still.jpg' }] }), { status: 200 });
      }
      if (url.endsWith('/videos/generations')) {
        return new Response(JSON.stringify({ request_id: 'req1' }), { status: 200 });
      }
      if (url.includes('/videos/req1')) {
        return new Response(JSON.stringify({ status: 'done', video: { url: 'https://cdn.example.com/motion.mp4' } }), {
          status: 200,
        });
      }
      throw new Error('Unexpected network call in test: ' + url);
    }) as typeof fetch;

    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const ProjectModel = (await import('../models/Project')).default;
    const user = await User.create({ username: 'dir', passwordHash: 'h', plan: 'free', creditBalance: 100000 });
    const other = await User.create({ username: 'other', passwordHash: 'h', plan: 'free', creditBalance: 100000 });
    token = jwt.sign({ userId: user._id.toString(), username: 'dir' }, 'test-secret');
    otherToken = jwt.sign({ userId: other._id.toString(), username: 'other' }, 'test-secret');
    const { project, from, to } = fixture();
    const doc = await ProjectModel.create({
      userId: user._id,
      title: project.title,
      logline: 'A kitchen argument.',
      type: 'series',
      shots: [from, to],
      characters: project.characters,
      environments: project.environments,
      defaultEnvironmentId: 'e-kitchen',
    });
    projectId = doc._id.toString();
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await mongoose.disconnect();
    await mongod.stop();
  });

  async function storedProject() {
    const { project } = fixture();
    return scanBridgePair({ ...project, id: projectId }, project.shots[0], project.shots[1]);
  }

  async function seedBridgeShot(briefId = 'bridge-1') {
    const ProjectModel = (await import('../models/Project')).default;
    const brief = await storedProject();
    const shots = insertScannedBridge(fixture().project.shots, 's1', 's2', brief).map((s) =>
      s.isTransition ? { ...s, id: briefId } : s
    );
    await ProjectModel.updateOne({ _id: projectId }, { $set: { shots } });
    return brief;
  }

  async function post(body: Record<string, unknown>, tok: string | null = token) {
    const { POST } = await import('../app/api/generate/bridge/route');
    const res = await POST(
      new NextRequest('http://localhost/api/generate/bridge', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) },
        body: JSON.stringify(body),
      })
    );
    return { status: res.status, json: await res.json() };
  }

  function lastEditPrompt() {
    const c = [...calls].reverse().find((x) => x.url.includes('/images/edits'))!;
    return JSON.stringify(c.body);
  }

  it('requires auth', async () => {
    const brief = await storedProject();
    const r = await post({ projectId, brief }, null);
    assert.equal(r.status, 401);
  });

  it('legacy body (no new fields) keeps legacy prompt and response shape', async () => {
    const brief = await seedBridgeShot();
    const r = await post({ projectId, brief, stage: 'still', shotId: 'bridge-1' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.imageUrl, 'https://cdn.example.com/still.jpg');
    assert.equal(r.json.bridgeChoices, undefined);
    assert.equal(r.json.bridgeShotPatch, undefined);
    const sent = lastEditPrompt();
    assert.ok(sent.includes(JSON.stringify(promptFromBridgeScan(brief, 'frame')).slice(1, -1)));
    assert.doesNotMatch(sent, /DIRECTOR BRIDGE SCRIPT|DIRECTOR CAST LOCK|TRANSITION STYLE/);
    assert.deepEqual(r.json.briefSummary.cast, ['Mara', 'Jon']);
  });

  it('still: option + custom script + subset lock reach the prompt and are stored on the shot', async () => {
    const brief = await seedBridgeShot();
    const r = await post({
      projectId,
      brief,
      stage: 'still',
      shotId: 'bridge-1',
      optionId: 'emotional-linger',
      customScript: 'ACTION: Jon freezes in the doorway.\u0000\nCAMERA: Slow push.\nDIALOGUE: Sorry.\nsee https://evil.example/a',
      characterIds: ['c-jon'],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const sent = lastEditPrompt();
    assert.match(sent, /TRANSITION STYLE — Emotional linger/);
    assert.match(sent, /Jon freezes in the doorway/);
    assert.match(sent, /ONLY these characters may appear\): Jon/);
    assert.match(sent, /NOT LOCKED — do not add or feature: Mara/);
    assert.doesNotMatch(sent, /evil\.example/);
    assert.doesNotMatch(sent, /cdn\.example\.com\/mara\.jpg/);
    assert.deepEqual(r.json.bridgeChoices.bridgeLockedCharacterIds, ['c-jon']);
    assert.equal(r.json.bridgeChoices.bridgeTransitionOptionId, 'emotional-linger');
    assert.deepEqual(r.json.briefSummary.cast, ['Jon']);

    const ProjectModel = (await import('../models/Project')).default;
    const doc = await ProjectModel.findById(projectId).lean();
    const bridge = (doc!.shots as Shot[]).find((s) => s.id === 'bridge-1')!;
    assert.equal(bridge.bridgeTransitionOptionId, 'emotional-linger');
    assert.match(bridge.bridgeCustomScript || '', /Jon freezes/);
    assert.deepEqual(bridge.bridgeLockedCharacterIds, ['c-jon']);
    assert.deepEqual(bridge.characterIds, ['c-jon']);
    assert.equal(bridge.imageUrl, 'https://cdn.example.com/still.jpg');
    assert.match(bridge.lockedVideoPrompt || '', /Jon freezes/);
  });

  it('motion: choices feed the video prompt; all locks off omits cast requirement', async () => {
    const brief = await seedBridgeShot();
    const r = await post({
      projectId,
      brief,
      stage: 'motion',
      shotId: 'bridge-1',
      seedImageUrl: 'https://cdn.example.com/still.jpg',
      optionId: 'kinetic-momentum',
      customScript: 'ACTION: Whip past the kettle.',
      characterIds: [],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.videoUrl, 'https://cdn.example.com/motion.mp4');
    const c = [...calls].reverse().find((x) => x.url.endsWith('/videos/generations'))!;
    const sent = JSON.stringify(c.body);
    assert.match(sent, /Whip past the kettle/);
    assert.match(sent, /Kinetic momentum/);
    assert.match(sent, /no characters are locked/);
    assert.deepEqual(r.json.bridgeChoices.bridgeLockedCharacterIds, []);
    const ProjectModel = (await import('../models/Project')).default;
    const doc = await ProjectModel.findById(projectId).lean();
    const bridge = (doc!.shots as Shot[]).find((s) => s.id === 'bridge-1')!;
    assert.deepEqual(bridge.characterIds, []);
    assert.equal(bridge.videoUrl, 'https://cdn.example.com/motion.mp4');
  });

  it('rejects invalid choices with 400 before any vendor call', async () => {
    const brief = await seedBridgeShot();
    const before = calls.length;
    assert.equal((await post({ projectId, brief, optionId: 'bogus' })).status, 400);
    assert.equal((await post({ projectId, brief, characterIds: 'c-jon' })).status, 400);
    assert.equal((await post({ projectId, brief, characterIds: ['ghost'] })).status, 400);
    assert.equal((await post({ projectId, brief, customScript: 5 })).status, 400);
    assert.equal((await post({ projectId, brief: { scannedAt: 'x' } })).status, 400);
    assert.equal(calls.length, before);
  });

  it('denies other users access to the project', async () => {
    const brief = await storedProject();
    const r = await post({ projectId, brief }, otherToken);
    assert.equal(r.status, 404);
  });
});

describe('bridge shot card: explicit empty cast is never refilled from neighbors', () => {
  function bridgeWith(extra: Partial<Shot>): { project: Project; from: Shot; to: Shot; bridge: Shot } {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const bridge: Shot = { ...shotFromBridgeScan(brief), id: 'tr-1', ...extra };
    const proj = { ...project, shots: [from, bridge, to] } as Project;
    return { project: proj, from, to, bridge };
  }

  /** Mirrors shot-card Generate Frame / Generate Video cast resolution in app/page.tsx. */
  function shotCardResolve(bridge: Shot, from: Shot, to: Shot) {
    const patch = bridgeCastAutoBindPatch(bridge, from, to);
    const stored = patch ? { ...bridge, ...patch } : bridge;
    const forPrompt = { ...stored, characterIds: resolveBridgeShotCharacterIds(stored, from, to) };
    return { patch, stored, forPrompt };
  }

  it('neighbors would supply cast (sanity)', () => {
    const { from, to } = fixture();
    assert.ok(preferredBridgeCharacterIds(from, to).length > 0);
  });

  it('explicit characterIds: [] (scenery-only bridge) stays empty on Generate Frame/Video', () => {
    const { project, from, to, bridge } = bridgeWith({ characterIds: [], bridgeLockedCharacterIds: [] });
    const { patch, stored, forPrompt } = shotCardResolve(bridge, from, to);
    assert.equal(patch, null, 'must not persist neighbor cast');
    assert.deepEqual(stored.characterIds, []);
    assert.deepEqual(forPrompt.characterIds, []);
    for (const kind of ['frame', 'video'] as const) {
      const p = buildBridgePrompt(project, forPrompt, from, to, kind);
      assert.doesNotMatch(p, /ONLY these characters/);
      assert.match(p, /Prefer NO new people/);
      // Neighbor descriptions may name people; the cast lock itself must not.
      assert.doesNotMatch(p, /red bob|denim jacket/);
    }
    const fp = generateFramePromptLib(project, forPrompt);
    const vp = generateVideoPromptLib(project, forPrompt);
    assert.doesNotMatch(fp, /CHARACTER MEMORY/);
    assert.doesNotMatch(vp, /CHARACTER MEMORY/);
    const refs = bridgeEditImageUrls(project, forPrompt, from, to);
    assert.ok(!refs.includes('https://cdn.example.com/mara.jpg'));
    assert.ok(!refs.includes('https://cdn.example.com/jon.jpg'));
  });

  it('shot-card "Clear cast" (characterIds: []) wins even if bridge had a cast lock', () => {
    const { from, to, bridge } = bridgeWith({ characterIds: ['c-mara'], bridgeLockedCharacterIds: ['c-mara'] });
    const cleared = applyShotCardEdit(bridge, { characterIds: [] });
    assert.deepEqual(cleared.characterIds, []);
    const { patch, forPrompt } = shotCardResolve(cleared, from, to);
    assert.equal(patch, null);
    assert.deepEqual(forPrompt.characterIds, []);
  });

  it('unset/undefined characterIds keeps legacy neighbor fallback', () => {
    const { from, to, bridge } = bridgeWith({ characterIds: undefined, bridgeLockedCharacterIds: undefined });
    const expected = preferredBridgeCharacterIds(from, to);
    const { patch, forPrompt } = shotCardResolve(bridge, from, to);
    assert.deepEqual(patch, { characterIds: expected });
    assert.deepEqual(forPrompt.characterIds, expected);
  });

  it('unset characterIds with explicit Bridge Creator lock [] stays empty; lock subset stays locked', () => {
    const a = bridgeWith({ characterIds: undefined, bridgeLockedCharacterIds: [] });
    assert.equal(bridgeCastAutoBindPatch(a.bridge, a.from, a.to), null);
    assert.deepEqual(resolveBridgeShotCharacterIds(a.bridge, a.from, a.to), []);
    const b = bridgeWith({ characterIds: undefined, bridgeLockedCharacterIds: ['c-pip'] });
    assert.equal(bridgeCastAutoBindPatch(b.bridge, b.from, b.to), null);
    assert.deepEqual(resolveBridgeShotCharacterIds(b.bridge, b.from, b.to), ['c-pip']);
  });

  it('explicit locked subset [c-mara] stays locked without extra neighbor characters', () => {
    const { project, from, to, bridge } = bridgeWith({ characterIds: ['c-mara'], bridgeLockedCharacterIds: ['c-mara'] });
    const { patch, forPrompt } = shotCardResolve(bridge, from, to);
    assert.equal(patch, null);
    assert.deepEqual(forPrompt.characterIds, ['c-mara']);
    const p = buildBridgePrompt(project, forPrompt, from, to, 'frame');
    assert.match(p, /ONLY these characters: Mara\./);
    assert.doesNotMatch(p, /ONLY these characters:[^.]*Jon/);
    assert.doesNotMatch(p, /denim jacket/);
    const refs = bridgeEditImageUrls(project, forPrompt, from, to);
    assert.ok(!refs.includes('https://cdn.example.com/jon.jpg'));
  });

  it('app/page.tsx shot-card handlers use the explicit-cast-aware helpers', () => {
    const src = readFileSync(path.resolve(__dirname, '..', 'app/page.tsx'), 'utf8');
    assert.equal((src.match(/bridgeCastAutoBindPatch\(shot, fromShot, toShot\)/g) || []).length, 2);
    assert.equal((src.match(/resolveBridgeShotCharacterIds\(shot, fromShot, toShot\)/g) || []).length, 2);
    assert.doesNotMatch(src, /!\(shot\.characterIds \|\| \[\]\)\.length\) \{\s*updateShot/);
    assert.match(src, /applyShotCardEdit\(s, updates\)/);
  });
});

describe('bridge shot card: later shot-card prompt edits beat stale baked bridge prompts', () => {
  function bakedBridge(): { project: Project; bridge: Shot } {
    const { project, from, to } = fixture();
    const brief = scanBridgePair(project, from, to);
    const res = resolveBridgeChoices(project, brief, {
      optionId: 'quiet-time-skip',
      customScript: 'ACTION: Steam curls off the mug.',
      characterIds: ['c-mara'],
    });
    assert.ok(res.ok);
    if (!res.ok) throw new Error('choices');
    const bridge = { ...applyBridgeChoicesToShot(shotFromBridgeScan(brief), brief, res.resolved), id: 'tr-1' };
    return { project: { ...project, shots: [from, bridge, to] } as Project, bridge };
  }

  it('unedited bridge shot still honors its saved bridge override', () => {
    const { project, bridge } = bakedBridge();
    assert.match(generateFramePromptLib(project, bridge), /Steam curls/);
    assert.match(generateVideoPromptLib(project, bridge), /Steam curls/);
    // Non-text edits and unchanged text keep the baked prompts.
    const castEdit = applyShotCardEdit(bridge, { characterIds: [] });
    assert.equal(castEdit.framePromptOverride, bridge.framePromptOverride);
    const same = applyShotCardEdit(bridge, { description: bridge.description });
    assert.equal(same.lockedVideoPrompt, bridge.lockedVideoPrompt);
  });

  it('editing description on the shot card clears stale frame/video overrides and locks', () => {
    const { project, bridge } = bakedBridge();
    const edited = applyShotCardEdit(bridge, { description: 'Rain streaks the window instead.' });
    assert.equal(edited.framePromptOverride, '');
    assert.equal(edited.lockedFramePrompt, '');
    assert.equal(edited.videoPromptOverride, '');
    assert.equal(edited.lockedVideoPrompt, '');
    // Cast lock survives the text edit.
    assert.deepEqual(edited.characterIds, ['c-mara']);
    const proj = { ...project, shots: project.shots.map((s) => (s.id === 'tr-1' ? edited : s)) } as Project;
    const fp = generateFramePromptLib(proj, edited);
    const vp = generateVideoPromptLib(proj, edited);
    assert.match(fp, /Rain streaks the window instead/);
    assert.doesNotMatch(fp, /Steam curls/);
    assert.match(vp, /Rain streaks the window instead/);
    assert.doesNotMatch(vp, /Steam curls/);
  });

  it('editing dialogue on the shot card also releases stale baked prompts', () => {
    const { bridge } = bakedBridge();
    const edited = applyShotCardEdit(bridge, { dialogue: 'Not tonight.' });
    assert.equal(edited.videoPromptOverride, '');
    assert.equal(edited.lockedFramePrompt, '');
  });

  it('non-bridge story shots keep their prompt overrides when description changes', () => {
    const { project } = fixture();
    const story: Shot = { ...project.shots[0], framePromptOverride: 'Custom frame', lockedVideoPrompt: 'Custom video' };
    const edited = applyShotCardEdit(story, { description: 'Changed' });
    assert.equal(edited.framePromptOverride, 'Custom frame');
    assert.equal(edited.lockedVideoPrompt, 'Custom video');
  });

  it('an explicit override written in the same update is respected', () => {
    const { bridge } = bakedBridge();
    const edited = applyShotCardEdit(bridge, { description: 'New', framePromptOverride: 'Manual frame' });
    assert.equal(edited.framePromptOverride, 'Manual frame');
  });
});
