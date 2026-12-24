import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import {
  Universe,
  UNIVERSE_LIMITS,
  UNIVERSE_LIMITS_STATUS,
  buildUniverseEpisodePackage,
  createUniverseFromInput,
  ingestIntoUniverse,
  lockUniverseAsset,
  maybeBuildTrainingEvent,
  promoteClipToAssetReference,
  resolveUniverseReferences,
  updateUniverseAsset,
  exportUniverseBible,
  type UniverseData,
} from '../lib/universe';
import { LabPlan } from '../lib/private-lab';
import { MCP_TOOLS } from '../lib/mcp';

const SCRIPT = `Title: The Last Key

[EPISODE 1]

INT. KITCHEN - DAY

Mara sets the strange letter on the table. The [prop: brass key] glints.

MARA
Did you read the letter?

JONAH
No. Why would I?

EXT. STREET - NIGHT

Jonah runs with the letter. He grabs the brass key from his coat.

JONAH
The magic here has rules.

[EPISODE 2]

INT. LIGHTHOUSE - NIGHT

Mara climbs the stairs.

MARA
Who left the key?
`;

const INGEST = `INT. KITCHEN - DAY

Mara wears a red coat now and the letter is gone.

MARA
Everything changed.

EXT. HARBOR - DAWN

Sela waits by the boat.

SELA
You are late.
`;

let mongod: MongoMemoryServer;
let token: string;
let otherToken: string;
const realFetch = globalThis.fetch;
let networkCalls = 0;

function jsonReq(path: string, body: unknown, bearer: string | null = token, method = 'POST') {
  return new NextRequest('http://localhost' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  });
}

function getReq(path: string, bearer: string | null = token) {
  return new NextRequest('http://localhost' + path, { method: 'GET', headers: bearer ? { authorization: 'Bearer ' + bearer } : {} });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

let universeId = '';

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('moviedirector-universe-builder');
  process.env.JWT_SECRET = 'test-secret';
  globalThis.fetch = (async () => {
    networkCalls++;
    throw new Error('Network disabled in universe builder tests');
  }) as typeof fetch;
  const dbConnect = (await import('../lib/mongodb')).default;
  await dbConnect();
  const User = (await import('../models/User')).default;
  const user = await User.create({ username: 'unidir', passwordHash: 'hash', plan: 'creator', creditBalance: 50 });
  const other = await User.create({ username: 'uniother', passwordHash: 'hash', plan: 'studio', creditBalance: 50 });
  token = jwt.sign({ userId: user._id.toString(), username: 'unidir' }, 'test-secret');
  otherToken = jwt.sign({ userId: other._id.toString(), username: 'uniother' }, 'test-secret');
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Universe Builder full loop', () => {
  it('proposed limits are non-billing and separate', () => {
    assert.equal(UNIVERSE_LIMITS_STATUS, 'proposed_awaiting_approval');
    assert.deepEqual(UNIVERSE_LIMITS.free, { maxUniverses: 1, maxAssets: 25 });
    assert.deepEqual(UNIVERSE_LIMITS.studio, { maxUniverses: 50, maxAssets: 1000 });
  });

  it('creates a universe from a script with characters, locations, props, rules, timelines', async () => {
    const { POST, GET } = await import('../app/api/universes/route');
    assert.equal((await POST(jsonReq('/api/universes', { sourceText: SCRIPT }, null))).status, 401);
    const res = await POST(jsonReq('/api/universes', { sourceType: 'script', sourceText: SCRIPT }));
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    universeId = data.universe.id;
    assert.equal(data.universe.title, 'The Last Key');
    assert.equal(data.universe.allowTrainingLog, false);
    assert.equal(data.universe.visibility, 'private');
    assert.equal(data.trainingEvent, null);
    const cats = new Set(data.universe.assets.map((a: { category: string }) => a.category));
    for (const c of ['character', 'location', 'prop', 'rule', 'timeline']) assert.ok(cats.has(c), 'missing ' + c);
    const names = (c: string) => data.universe.assets.filter((a: { category: string }) => a.category === c).map((a: { name: string }) => a.name);
    assert.ok(names('character').includes('Mara'));
    assert.ok(names('character').includes('Jonah'));
    assert.ok(names('location').includes('Kitchen'));
    assert.ok(names('location').includes('Lighthouse'));
    assert.ok(names('prop').some((n: string) => /key/i.test(n)));
    assert.ok(names('timeline').includes('Episode 1'));
    for (const a of data.universe.assets) {
      assert.equal(a.locked, false);
      assert.equal(a.canonicalVersion, 1);
      assert.equal(a.visualAnchor.placeholder, true);
      assert.equal(a.visualAnchor.imageUrl, null);
    }
    const list = await (await GET(getReq('/api/universes'))).json();
    assert.equal(list.universes.length, 1);
    assert.equal(list.access.limitsStatus, 'proposed_awaiting_approval');

    // premise and freeform inputs also populate assets
    for (const sourceType of ['premise', 'freeform']) {
      const built = createUniverseFromInput({ sourceType, sourceText: 'Mara and Jonah live in Harbor City. Magic is forbidden after dusk.' });
      assert.ok(built.ok);
      if (built.ok) {
        assert.ok(built.universe.assets.some((a) => a.category === 'character' && a.name === 'Mara'));
        assert.ok(built.universe.assets.some((a) => a.category === 'location' && /Harbor City/.test(a.name)));
        assert.ok(built.universe.assets.some((a) => a.category === 'rule'));
      }
    }
  });

  it('enforces proposed universe count limit per stored tier', async () => {
    const { POST } = await import('../app/api/universes/route');
    const User = (await import('../models/User')).default;
    const free = await User.create({ username: 'unifree', passwordHash: 'hash', plan: 'free' });
    const freeToken = jwt.sign({ userId: free._id.toString(), username: 'unifree' }, 'test-secret');
    assert.equal((await POST(jsonReq('/api/universes', { sourceText: SCRIPT }, freeToken))).status, 201);
    const second = await POST(jsonReq('/api/universes', { sourceText: SCRIPT }, freeToken));
    assert.equal(second.status, 403);
  });

  it('locks key assets with locked: true and bumped canonicalVersion', async () => {
    const { PATCH } = await import('../app/api/universes/[id]/route');
    const doc = await Universe.findById(universeId);
    const mara = doc!.assets.find((a) => a.category === 'character' && a.name === 'Mara')!;
    const kitchen = doc!.assets.find((a) => a.category === 'location' && a.name === 'Kitchen')!;
    for (const a of [mara, kitchen]) {
      const res = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'set_lock', assetId: a.id, locked: true }, token, 'PATCH'), ctx(universeId));
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      assert.equal(data.asset.locked, true);
      assert.equal(data.asset.canonicalVersion, 2);
    }
  });

  it('ingest preserves locked assets and adds new unlocked assets', async () => {
    const { PATCH, GET } = await import('../app/api/universes/[id]/route');
    const beforeDoc = await Universe.findById(universeId);
    const lockedBefore = JSON.parse(JSON.stringify(beforeDoc!.assets.filter((a) => a.locked)));
    const res = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'ingest', sourceText: INGEST }, token, 'PATCH'), ctx(universeId));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    const preserved = data.diff.preservedLocked.map((p: { name: string }) => p.name);
    assert.ok(preserved.includes('Mara'));
    assert.ok(preserved.includes('Kitchen'));
    assert.ok(data.diff.added.some((a: { name: string }) => a.name === 'Sela'));
    assert.ok(data.diff.added.some((a: { category: string; name: string }) => a.category === 'location' && a.name === 'Harbor'));
    const afterDoc = await Universe.findById(universeId);
    for (const lb of lockedBefore) {
      const now = afterDoc!.assets.find((a) => a.id === lb.id)!;
      assert.deepEqual(JSON.parse(JSON.stringify(now)), lb, 'locked asset changed: ' + lb.name);
    }
    const sela = afterDoc!.assets.find((a) => a.name === 'Sela')!;
    assert.equal(sela.locked, false);
    const got = await (await GET(getReq('/api/universes/' + universeId), ctx(universeId))).json();
    assert.ok(got.universe.assets.length > lockedBefore.length);
  });

  it('locked asset edits require intentionalOverride and bump canonicalVersion', async () => {
    const { PATCH } = await import('../app/api/universes/[id]/route');
    const doc = await Universe.findById(universeId);
    const mara = doc!.assets.find((a) => a.name === 'Mara')!;
    const blocked = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'update_asset', assetId: mara.id, patch: { summary: 'Sneaky change' } }, token, 'PATCH'), ctx(universeId));
    assert.equal(blocked.status, 409);
    const ok = await PATCH(
      jsonReq('/api/universes/' + universeId, { action: 'update_asset', assetId: mara.id, patch: { summary: 'Mara, keeper of the brass key.' }, intentionalOverride: true }, token, 'PATCH'),
      ctx(universeId)
    );
    const data = await ok.json();
    assert.equal(ok.status, 200, JSON.stringify(data));
    assert.equal(data.asset.summary, 'Mara, keeper of the brass key.');
    assert.equal(data.asset.canonicalVersion, mara.canonicalVersion + 1);
    assert.equal(data.asset.locked, true);

    const added = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'add_asset', category: 'rule', name: 'No magic after dusk', summary: 'Magic fails after sunset.' }, token, 'PATCH'), ctx(universeId));
    assert.equal(added.status, 200);
  });

  it('promotes safe https clips and rejects unsafe URLs', async () => {
    const { PATCH } = await import('../app/api/universes/[id]/route');
    const doc = await Universe.findById(universeId);
    const kitchen = doc!.assets.find((a) => a.name === 'Kitchen')!;
    const jonah = doc!.assets.find((a) => a.name === 'Jonah')!;
    const rule = doc!.assets.find((a) => a.category === 'rule')!;
    const ok = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'promote_clip', assetId: kitchen.id, url: 'https://cdn.example.com/clips/kitchen.mp4', clipId: 'clip-1' }, token, 'PATCH'), ctx(universeId));
    const data = await ok.json();
    assert.equal(ok.status, 200, JSON.stringify(data));
    assert.equal(data.clip.url, 'https://cdn.example.com/clips/kitchen.mp4');
    assert.equal(data.asset.referenceClips.length, 1);
    const ok2 = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'promote_clip', assetId: jonah.id, url: 'https://cdn.example.com/clips/jonah.mp4' }, token, 'PATCH'), ctx(universeId));
    assert.equal(ok2.status, 200);
    for (const url of ['http://cdn.example.com/a.mp4', 'javascript:alert(1)', 'data:video/mp4;base64,AAAA', 'https://user:pw@cdn.example.com/a.mp4', 'https://localhost/a.mp4', 'not a url']) {
      const bad = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'promote_clip', assetId: jonah.id, url }, token, 'PATCH'), ctx(universeId));
      assert.equal(bad.status, 400, url);
    }
    const wrongCat = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'promote_clip', assetId: rule.id, url: 'https://cdn.example.com/x.mp4' }, token, 'PATCH'), ctx(universeId));
    assert.equal(wrongCat.status, 400);
  });

  it('resolves canonical references from locked assets only', async () => {
    const { GET } = await import('../app/api/universes/[id]/route');
    const res = await GET(getReq('/api/universes/' + universeId + '?resolve=refs'), ctx(universeId));
    const data = await res.json();
    assert.equal(res.status, 200);
    const refs = data.references;
    assert.deepEqual(refs.lockedCharacters.map((c: { name: string }) => c.name), ['Mara']);
    assert.deepEqual(refs.lockedLocations.map((c: { name: string }) => c.name), ['Kitchen']);
    assert.ok(!refs.lockedCharacters.some((c: { name: string }) => c.name === 'Jonah' || c.name === 'Sela'));
    assert.ok(refs.promptContextBlock.includes('UNIVERSE LOCK'));
    assert.ok(refs.promptContextBlock.includes('Mara'));
    assert.ok(refs.referenceClips.some((c: { url: string }) => c.url.includes('kitchen.mp4')));
    assert.equal(refs.governedByUniverseLock, true);
    assert.ok(refs.characterMemory[0].memoryBlock.includes('Mara'));
  });

  it('builds a dry-run episode package inheriting locked assets', async () => {
    const { PATCH } = await import('../app/api/universes/[id]/route');
    const res = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'produce_package' }, token, 'PATCH'), ctx(universeId));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    const pkg = data.package;
    assert.equal(pkg.dispatched, false);
    assert.equal(pkg.dryRun, true);
    assert.equal(pkg.creditsCharged, 0);
    assert.ok(pkg.scenes.length >= 3);
    assert.ok(pkg.inherited.characters.some((c: { name: string }) => c.name === 'Mara'));
    assert.ok(pkg.inherited.locations.some((c: { name: string }) => c.name === 'Kitchen'));
    assert.ok(pkg.inherited.rules.length >= 1);
    assert.ok(pkg.inherited.timeline.length >= 1);
    assert.ok(pkg.inherited.referenceClips.length >= 1);
    assert.ok(pkg.bridges.length >= 1, 'expected bridge cues');
    assert.ok(pkg.bridges.every((b: { brief: string }) => typeof b.brief === 'string' && b.brief.length > 0));
    const kitchenScene = pkg.scenes.find((s: { location: { name: string } | null }) => s.location?.name === 'Kitchen');
    assert.equal(kitchenScene.location.locked, true);
    assert.ok(kitchenScene.promptContextBlock.includes('UNIVERSE LOCK'));
  });

  it('saves the universe package into the owner private lab and hides it from non-owners', async () => {
    const { PATCH, GET } = await import('../app/api/universes/[id]/route');
    const { GET: LIST } = await import('../app/api/universes/route');
    const res = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'save_to_lab' }, token, 'PATCH'), ctx(universeId));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.ok(data.labPlan.id);
    assert.equal(data.labPlan.visibility, 'private');
    const lab = await LabPlan.findById(data.labPlan.id);
    assert.ok(lab);
    assert.equal(lab!.seasons.length, 1);
    assert.ok((lab!.seasons[0].seasonCast || []).includes('Mara'));
    // creator tier unlocks 1 season
    assert.equal(lab!.seasons[0].locked, false);

    // non-owner: 404 everywhere
    assert.equal((await GET(getReq('/api/universes/' + universeId, otherToken), ctx(universeId))).status, 404);
    assert.equal((await GET(getReq('/api/universes/' + universeId + '?resolve=refs', otherToken), ctx(universeId))).status, 404);
    assert.equal((await GET(getReq('/api/universes/' + universeId + '?export=bible', otherToken), ctx(universeId))).status, 404);
    for (const action of ['add_asset', 'update_asset', 'set_lock', 'promote_clip', 'ingest', 'set_consent', 'produce_package', 'save_to_lab']) {
      const r = await PATCH(jsonReq('/api/universes/' + universeId, { action, assetId: 'x', allowTrainingLog: true, sourceText: 'x' }, otherToken, 'PATCH'), ctx(universeId));
      assert.equal(r.status, 404, action);
    }
    const otherList = await (await LIST(getReq('/api/universes', otherToken))).json();
    assert.equal(otherList.universes.length, 0);
    // unauthenticated
    assert.equal((await GET(getReq('/api/universes/' + universeId, null), ctx(universeId))).status, 401);
    assert.equal((await PATCH(jsonReq('/api/universes/' + universeId, { action: 'produce_package' }, null, 'PATCH'), ctx(universeId))).status, 401);
    assert.equal((await LIST(getReq('/api/universes', null))).status, 401);
    assert.equal((await GET(getReq('/api/universes/not-an-id'), ctx('not-an-id'))).status, 404);
  });

  it('exports the bible as json and markdown', async () => {
    const { GET } = await import('../app/api/universes/[id]/route');
    const j = await GET(getReq('/api/universes/' + universeId + '?export=bible&format=json'), ctx(universeId));
    const jd = await j.json();
    assert.equal(j.status, 200);
    assert.equal(jd.format, 'json');
    assert.ok(jd.bible.assets.character.some((a: { name: string }) => a.name === 'Mara'));
    const m = await GET(getReq('/api/universes/' + universeId + '?export=bible&format=markdown'), ctx(universeId));
    const md = await m.text();
    assert.equal(m.status, 200);
    assert.ok(md.includes('# The Last Key'));
    assert.ok(md.includes('Locked (Canonical v'));
    assert.ok(md.includes('Draft (Unlocked)'));
    const bad = await GET(getReq('/api/universes/' + universeId + '?export=bible&format=pdf'), ctx(universeId));
    assert.equal(bad.status, 400);

    const u = createUniverseFromInput({ sourceText: SCRIPT });
    assert.ok(u.ok);
    if (u.ok) assert.equal(exportUniverseBible(u.universe, 'markdown').ok, true);
  });

  it('consent-gated logging is off by default', async () => {
    const { PATCH } = await import('../app/api/universes/[id]/route');
    const doc = await Universe.findById(universeId);
    assert.equal(doc!.allowTrainingLog, false);
    const u = { allowTrainingLog: false, title: 'x', sourceType: 'script' as const };
    assert.equal(maybeBuildTrainingEvent(u, 'lock', { input: { a: 1 } }), null);
    const on = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'set_consent', allowTrainingLog: true }, token, 'PATCH'), ctx(universeId));
    const onData = await on.json();
    assert.equal(on.status, 200);
    assert.equal(onData.universe.allowTrainingLog, true);
    assert.ok(onData.trainingEvent);
    assert.equal(onData.trainingEvent.schemaVersion, '1.0');
    assert.ok(onData.trainingEvent.mode.startsWith('universe_builder:'));
    const rec = maybeBuildTrainingEvent({ ...u, allowTrainingLog: true }, 'ingest', { input: { email: 'someone@example.com', apiKey: 'x' }, userId: 'abc' });
    assert.ok(rec);
    assert.ok(!JSON.stringify(rec).includes('someone@example.com'));
    const off = await PATCH(jsonReq('/api/universes/' + universeId, { action: 'set_consent', allowTrainingLog: false }, token, 'PATCH'), ctx(universeId));
    assert.equal((await off.json()).trainingEvent, null);
  });

  it('library helpers behave on pure data', () => {
    const built = createUniverseFromInput({ sourceText: SCRIPT });
    assert.ok(built.ok);
    if (!built.ok) return;
    let u: UniverseData = built.universe;
    const mara = u.assets.find((a) => a.name === 'Mara')!;
    const locked = lockUniverseAsset(u, mara.id, true);
    assert.ok(locked.ok);
    if (locked.ok) u = locked.universe;
    const upd = updateUniverseAsset(u, mara.id, { name: 'Mara X' });
    assert.equal(upd.ok, false);
    const ing = ingestIntoUniverse(u, { sourceText: INGEST });
    assert.ok(ing.ok);
    if (ing.ok) assert.equal(ing.universe.assets.find((a) => a.id === mara.id)!.name, 'Mara');
    const clip = promoteClipToAssetReference(u, { assetId: mara.id, url: 'https://cdn.example.com/m.mp4' });
    assert.ok(clip.ok);
    const refs = resolveUniverseReferences(clip.ok ? clip.universe : u);
    assert.equal(refs.lockedCharacters.length, 1);
    const pkg = buildUniverseEpisodePackage(u, {});
    assert.ok(pkg.ok);
  });
});

describe('MCP universe tools', () => {
  let nextId = 1;
  async function rpc(method: string, params?: unknown, bearer: string | null = token) {
    const { POST } = await import('../app/api/mcp/route');
    const res = await POST(jsonReq('/api/mcp', { jsonrpc: '2.0', id: nextId++, method, ...(params !== undefined ? { params } : {}) }, bearer));
    return { res, data: await res.json() };
  }
  async function callTool(name: string, args: Record<string, unknown>) {
    const { data } = await rpc('tools/call', { name, arguments: args });
    return data.result?.structuredContent ?? data;
  }

  it('tools/list returns 11 tools', async () => {
    const { data } = await rpc('tools/list');
    assert.equal(data.result.tools.length, 11);
    assert.equal(MCP_TOOLS.length, 11);
    const card = readFileSync(new URL('../components/McpConnectCard.tsx', import.meta.url), 'utf8');
    for (const n of ['create_universe_dry_run', 'resolve_universe_refs', 'generate_universe_package_dry_run']) assert.ok(card.includes("name: '" + n + "'"));
  });

  it('create_universe_dry_run extracts without persisting', async () => {
    const beforeCount = await Universe.countDocuments({});
    const r = await callTool('create_universe_dry_run', { sourceText: SCRIPT, sourceType: 'script' });
    assert.equal(r.ok, true);
    assert.equal(r.persisted, false);
    assert.equal(r.dispatched, false);
    assert.equal(r.creditsCharged, 0);
    assert.ok(r.counts.character >= 2);
    assert.equal(await Universe.countDocuments({}), beforeCount);
  });

  it('resolve_universe_refs and generate_universe_package_dry_run enforce ownership', async () => {
    const refs = await callTool('resolve_universe_refs', { universeId });
    assert.equal(refs.ok, true);
    assert.equal(refs.dispatched, false);
    assert.deepEqual(refs.references.lockedCharacters.map((c: { name: string }) => c.name), ['Mara']);
    const pkg = await callTool('generate_universe_package_dry_run', { universeId });
    assert.equal(pkg.ok, true);
    assert.equal(pkg.dispatched, false);
    assert.equal(pkg.creditsCharged, 0);
    assert.equal(pkg.package.dispatched, false);

    const deniedRefs = await callTool('resolve_universe_refs', { universeId });
    void deniedRefs;
    const { data } = await rpc('tools/call', { name: 'resolve_universe_refs', arguments: { universeId } }, otherToken);
    assert.equal(data.result.structuredContent.ok, false);
    assert.equal(data.result.structuredContent.status, 404);
    const { data: d2 } = await rpc('tools/call', { name: 'generate_universe_package_dry_run', arguments: { universeId } }, otherToken);
    assert.equal(d2.result.structuredContent.ok, false);
    assert.equal(d2.result.structuredContent.status, 404);

    const inline = await callTool('resolve_universe_refs', {
      universe: { title: 'Inline', assets: [{ id: 'c1', category: 'character', name: 'Ada', locked: true }, { id: 'c2', category: 'character', name: 'Bo', locked: false }] },
    });
    assert.equal(inline.ok, true);
    assert.deepEqual(inline.references.lockedCharacters.map((c: { name: string }) => c.name), ['Ada']);
    const inlinePkg = await callTool('generate_universe_package_dry_run', { universe: { title: 'Inline', sourceText: SCRIPT, assets: [] } });
    assert.equal(inlinePkg.package.creditsCharged, 0);
  });
});

describe('guardrails', () => {
  it('makes zero network calls', () => {
    assert.equal(networkCalls, 0);
  });

  it('has zero banned-word hits on added lines and touches no billing files', () => {
    const diff = execFileSync('git', ['diff', 'cbe1100', '--', '.'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' })
      .split('\n')
      .filter((f) => f && !f.startsWith('node_modules'));
    let added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'));
    for (const f of untracked) added = added.concat(readFileSync(new URL('../' + f, import.meta.url), 'utf8').split('\n'));
    const banned = new RegExp('\\b' + 'ind' + 'ie\\b', 'i');
    assert.equal(added.filter((l) => banned.test(l)).length, 0);
    const names = execFileSync('git', ['diff', '--name-only', 'cbe1100'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
    assert.ok(!/(billing|plans|stripe|cost)/i.test(names + untracked.join('\n')));
  });
});
