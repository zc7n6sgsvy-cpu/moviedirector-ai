import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { signAuthToken } from '../lib/auth';

// Editor routes require a signed-in director since security-hardening; send a valid bearer token.
function editorAuthHeader(): Record<string, string> {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
  return { Authorization: 'Bearer ' + signAuthToken({ userId: '507f1f77bcf86cd799439011', username: 'director' }) };
}
import { planEditDeterministic } from '../lib/editor/agent-targeter';
import { attachVendorPayload, resolveExecution } from '../lib/editor/v2v-adapters';
import {
  parseCharacterLocks,
  parseEditLayer,
  parseEditorProjectState,
  type EditorCharacterLock,
} from '../lib/editor/types';
import { getSampleAnalysis } from '../lib/editor/sample-analysis';
import {
  deliverEditorOutput,
  streamEditorFileResponse,
  wantsStreamDelivery,
  VERCEL_SAFE_INLINE_BYTES,
  type BlobPutLike,
} from '../lib/editor/media-delivery';
import {
  assignEpisodeToSeason,
  createSeason,
  normalizeSeasonHierarchy,
  sanitizeSeasons,
  summarizeSeasonHierarchy,
} from '../lib/season-hierarchy';
import type { EpisodeBeat, SceneBeat } from '../lib/types';

// Never call live models in tests.
delete process.env.XAI_API_KEY;

const LOCKS: EditorCharacterLock[] = [
  { id: 'c1', name: 'Mara', wardrobe: 'red coat', doNotChange: ['scar on left cheek', 'red coat'] },
  { id: 'c2', name: 'Jules', doNotChange: ['silver glasses'] },
];

describe('Character Lock', () => {
  it('parseCharacterLocks sanitizes, caps, and validates reference images', () => {
    assert.deepEqual(parseCharacterLocks(undefined), []);
    assert.deepEqual(parseCharacterLocks('not json'), []);
    assert.deepEqual(parseCharacterLocks({ nope: true }), []);
    const raw = [
      {
        id: ' a1 ',
        name: '  Mara   Voss ',
        role: ' lead ',
        wardrobe: ' red   coat ',
        doNotChange: [' scar ', '', '   ', 42, ...Array.from({ length: 14 }, (_, i) => `rule ${i}`)],
        referenceImageUrl: 'https://cdn.example.com/mara.png',
      },
      { name: 'Local', referenceImageUrl: '/generated/locks/local.png' },
      { name: 'BadHttp', referenceImageUrl: 'http://example.com/a.png' },
      { name: 'Traversal', referenceImageUrl: '/generated/../secret.png' },
      { name: 'Encoded', referenceImageUrl: '/generated/%2e%2e/secret.png' },
      { name: 'Script', referenceImageUrl: 'javascript:alert(1)' },
      { name: '   ' },
      'garbage',
      ...Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, name: `Extra ${i}` })),
    ];
    const locks = parseCharacterLocks(raw);
    assert.equal(locks.length, 12);
    assert.equal(locks[0].id, 'a1');
    assert.equal(locks[0].name, 'Mara Voss');
    assert.equal(locks[0].role, 'lead');
    assert.equal(locks[0].wardrobe, 'red coat');
    assert.equal(locks[0].doNotChange?.length, 10);
    assert.equal(locks[0].doNotChange?.[0], 'scar');
    assert.equal(locks[0].referenceImageUrl, 'https://cdn.example.com/mara.png');
    assert.equal(locks[1].referenceImageUrl, '/generated/locks/local.png');
    assert.ok(locks[1].id, 'missing id gets a generated id');
    for (const name of ['BadHttp', 'Traversal', 'Encoded', 'Script']) {
      const row = locks.find((lock) => lock.name === name);
      assert.ok(row, name);
      assert.equal(row?.referenceImageUrl, undefined, name);
    }
    assert.equal(locks.some((lock) => !lock.name.trim()), false);
    // JSON string (FormData) input
    assert.equal(parseCharacterLocks(JSON.stringify([{ name: 'Jules' }])).length, 1);
    // API wrapper shape { items: [...] }
    assert.equal(parseCharacterLocks({ items: [{ _id: 'b1', name: 'Bank row' }] })[0].id, 'b1');
  });

  it('parseEditLayer and parseEditorProjectState preserve sanitized lockedCharacters', () => {
    const analysis = getSampleAnalysis();
    const layer = parseEditLayer({
      layerId: 'l1',
      operation: 'relight',
      targetScope: {},
      lockedCharacters: [{ name: ' Mara ', referenceImageUrl: 'http://bad' }, { name: '' }],
    });
    assert.ok(layer.ok);
    assert.equal(layer.ok && layer.value.lockedCharacters?.length, 1);
    assert.equal(layer.ok && layer.value.lockedCharacters?.[0].referenceImageUrl, undefined);
    const plain = parseEditLayer({ layerId: 'l2', operation: 'grade', targetScope: {} });
    assert.ok(plain.ok && !('lockedCharacters' in plain.value));
    const state = parseEditorProjectState({
      source: { clipId: 'c', title: 't', url: '', origin: 'hybrid' },
      analysis,
      editLayers: [],
      lockedCharacters: LOCKS,
    });
    assert.ok(state.ok);
    assert.deepEqual(state.ok && state.value.lockedCharacters, LOCKS);
    const legacy = parseEditorProjectState({ source: {}, analysis, editLayers: [] });
    assert.ok(legacy.ok && !('lockedCharacters' in legacy.value));
  });

  it('planEditDeterministic attaches locks, forces preserveCharacter, and warns on relight/generative edits', () => {
    const analysis = getSampleAnalysis();
    const relight = planEditDeterministic({ prompt: 'relight shot 1 warm golden hour', analysis, lockedCharacters: LOCKS });
    assert.equal(relight.operation, 'relight');
    assert.deepEqual(relight.lockedCharacters, LOCKS);
    assert.equal(relight.preserveCharacter, true);
    const warning = relight.warnings.find((w) => w.startsWith('Character Lock'));
    assert.ok(warning, 'lock summary warning present');
    assert.match(warning!, /Mara/);
    assert.match(warning!, /scar on left cheek/);
    assert.match(warning!, /Jules/);

    const swap = planEditDeterministic({ prompt: 'swap the person in shot 2', analysis, lockedCharacters: LOCKS });
    assert.equal(swap.operation, 'swap_person');
    assert.ok(swap.warnings.some((w) => w.startsWith('Character Lock') && w.includes('silver glasses')));

    const trim = planEditDeterministic({ prompt: 'trim shot 1', analysis, lockedCharacters: LOCKS });
    assert.deepEqual(trim.lockedCharacters, LOCKS);
    assert.equal(trim.preserveCharacter, true);
    assert.equal(trim.warnings.some((w) => w.startsWith('Character Lock')), false, 'no summary for non-generative, non-look ops');

    const unlocked = planEditDeterministic({ prompt: 'relight shot 1 warm golden hour', analysis });
    assert.equal(unlocked.lockedCharacters, undefined);
    assert.equal(unlocked.preserveCharacter, undefined);
  });

  it('resolveExecution and attachVendorPayload add characterLocks and the continuity prompt block', () => {
    const analysis = getSampleAnalysis();
    const plan = planEditDeterministic({ prompt: 'swap the person in shot 2', analysis, lockedCharacters: LOCKS });
    const attached = attachVendorPayload(plan, LOCKS);
    assert.ok(attached.vendorPayload, 'vendor payload exists for generative op');
    const locks = attached.vendorPayload!.characterLocks as Array<Record<string, unknown>>;
    assert.equal(locks.length, 2);
    assert.deepEqual(Object.keys(locks[0]).sort(), ['doNotChange', 'id', 'name', 'wardrobe']);
    assert.equal(locks[0].wardrobe, 'red coat');
    assert.match(String(attached.vendorPayload!.prompt), /CHARACTER LOCK \(preserve exact identity\): Mara/);
    assert.equal(attached.preserveCharacter, true);

    // Falls back to plan.lockedCharacters when no explicit list is passed.
    const fromPlan = attachVendorPayload(plan);
    assert.equal((fromPlan.vendorPayload!.characterLocks as unknown[]).length, 2);

    const resolved = resolveExecution('change_location', 'move to a beach', LOCKS);
    assert.equal((resolved.vendorPayload!.characterLocks as unknown[]).length, 2);
    assert.match(String(resolved.vendorPayload!.characterLockPrompt), /CHARACTER LOCK/);

    const noLocks = resolveExecution('change_location', 'move to a beach');
    assert.equal(noLocks.vendorPayload?.characterLocks, undefined);
  });

  it('/api/editor/plan passes lockedCharacters through to the plan and vendor payload', async () => {
    const { POST } = await import('../app/api/editor/plan/route');
    const req = new NextRequest('http://localhost/api/editor/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.11', ...editorAuthHeader() },
      body: JSON.stringify({
        prompt: 'relight shot 2 cool night',
        analysis: getSampleAnalysis(),
        lockedCharacters: [{ id: 'c1', name: ' Mara ', doNotChange: ['scar', ''] }, { name: '' }],
      }),
    });
    const res = await POST(req);
    assert.equal(res.status, 200);
    const data = (await res.json()) as { plan: { lockedCharacters?: EditorCharacterLock[]; preserveCharacter?: boolean; warnings: string[] } };
    assert.equal(data.plan.lockedCharacters?.length, 1);
    assert.equal(data.plan.lockedCharacters?.[0].name, 'Mara');
    assert.deepEqual(data.plan.lockedCharacters?.[0].doNotChange, ['scar']);
    assert.equal(data.plan.preserveCharacter, true);
    assert.ok(data.plan.warnings.some((w) => w.startsWith('Character Lock')));
  });
});

describe('Season hierarchy', () => {
  const episodes: EpisodeBeat[] = [
    { id: 'e1', number: 1, title: 'Pilot', sceneIds: ['sc1'] },
    { id: 'e2', number: 2, title: 'Second', sceneIds: ['sc2'] },
  ];
  const scenes: SceneBeat[] = [
    { id: 'sc1', number: 1, title: 'Open', episodeId: 'e1', shotIds: ['s1', 's2'] },
    { id: 'sc2', number: 2, title: 'Next', episodeId: 'e2', shotIds: ['s3'] },
    { id: 'sc3', number: 3, title: 'Loose', shotIds: ['s4'] },
  ];
  const shots = [{ id: 's1' }, { id: 's2' }, { id: 's3' }, { id: 's4' }];

  it('sanitizeSeasons cleans untrusted input', () => {
    const seasons = sanitizeSeasons([
      { id: 'sA', number: 1, title: ' Origins ', logline: ' x ', arc: 'rise', status: 'locked', episodeIds: ['e1', 'e1', 3] },
      { id: 'sA', number: 2, title: 'Duplicate id' },
      { number: '2', status: 'bogus' },
      null,
      'nope',
    ]);
    assert.equal(seasons.length, 2);
    assert.deepEqual(seasons[0], { id: 'sA', number: 1, title: 'Origins', logline: 'x', arc: 'rise', status: 'locked', episodeIds: ['e1'] });
    assert.equal(seasons[1].number, 2);
    assert.equal(seasons[1].title, 'Season 2');
    assert.equal(seasons[1].status, undefined);
    assert.deepEqual(sanitizeSeasons('[]'), []);
    assert.deepEqual(sanitizeSeasons({}), []);
  });

  it('normalizes a legacy show without seasons into a synthesized Season 1 (non-destructive)', () => {
    const input = { format: 'show' as const, episodes, scenes, shots };
    const snapshot = JSON.stringify(input);
    const result = normalizeSeasonHierarchy(input);
    assert.equal(JSON.stringify(input), snapshot, 'input not mutated');
    assert.equal(result.synthesizedSeason, true);
    assert.equal(result.seasons.length, 1);
    assert.equal(result.seasons[0].title, 'Season 1');
    assert.deepEqual(result.seasons[0].episodeIds, ['e1', 'e2']);
    assert.ok(result.episodes.every((ep) => ep.seasonId === result.seasons[0].id));
    assert.deepEqual(result.orphanEpisodeIds, []);
    assert.deepEqual(result.orphanSceneIds, ['sc3']);

    const movie = normalizeSeasonHierarchy({ format: 'movie', episodes, scenes });
    assert.equal(movie.seasons.length, 0);
    assert.equal(movie.synthesizedSeason, false);
  });

  it('keeps explicit multi-season links intact', () => {
    const seasons = [
      { id: 'S1', number: 1, title: 'Season 1', episodeIds: ['e1'] },
      { id: 'S2', number: 2, title: 'Season 2' },
    ];
    const eps: EpisodeBeat[] = [
      { id: 'e1', number: 1, title: 'Pilot' },
      { id: 'e2', number: 2, title: 'Return', seasonId: 'S2' },
      { id: 'e3', number: 3, title: 'Unassigned' },
    ];
    const result = normalizeSeasonHierarchy({ format: 'show', seasons, episodes: eps, scenes });
    assert.equal(result.synthesizedSeason, false);
    assert.equal(result.episodes.find((ep) => ep.id === 'e1')?.seasonId, 'S1');
    assert.equal(result.episodes.find((ep) => ep.id === 'e2')?.seasonId, 'S2');
    assert.deepEqual(result.seasons[1].episodeIds, ['e2']);
    assert.deepEqual(result.orphanEpisodeIds, ['e3']);
  });

  it('createSeason and assignEpisodeToSeason build and move episodes', () => {
    const first = createSeason([], { title: 'Origins', logline: 'A start' });
    assert.equal(first.number, 1);
    assert.equal(first.title, 'Origins');
    assert.equal(first.logline, 'A start');
    const second = createSeason([first]);
    assert.equal(second.number, 2);
    assert.equal(second.title, 'Season 2');
    assert.notEqual(second.id, first.id);

    const moved = assignEpisodeToSeason([first, second], episodes, 'e2', second.id);
    assert.equal(moved.episodes.find((ep) => ep.id === 'e2')?.seasonId, second.id);
    assert.deepEqual(moved.seasons[1].episodeIds, ['e2']);
    const back = assignEpisodeToSeason(moved.seasons, moved.episodes, 'e2', first.id);
    assert.deepEqual(back.seasons[1].episodeIds, []);
    assert.deepEqual(back.seasons[0].episodeIds, ['e2']);
    assert.equal(episodes[1].seasonId, undefined, 'inputs not mutated');
    const unknown = assignEpisodeToSeason([first], episodes, 'missing', first.id);
    assert.equal(unknown.episodes.some((ep) => ep.seasonId), false);
  });

  it('summarizeSeasonHierarchy counts seasons, episodes, scenes, shots, and per-season rows', () => {
    const legacy = summarizeSeasonHierarchy({ format: 'show', episodes, scenes, shots });
    assert.equal(legacy.seasons, 1);
    assert.equal(legacy.episodes, 2);
    assert.equal(legacy.scenes, 3);
    assert.equal(legacy.shots, 4);
    assert.equal(legacy.orphanScenes, 1);
    assert.equal(legacy.perSeason[0].episodeCount, 2);
    assert.equal(legacy.perSeason[0].sceneCount, 2);
    assert.equal(legacy.perSeason[0].shotCount, 3);

    const multi = summarizeSeasonHierarchy({
      format: 'show',
      seasons: [
        { id: 'S1', number: 1, title: 'Season 1' },
        { id: 'S2', number: 2, title: 'Season 2' },
      ],
      episodes: [
        { ...episodes[0], seasonId: 'S1' },
        { ...episodes[1], seasonId: 'S2' },
      ],
      scenes,
      shots,
    });
    assert.equal(multi.seasons, 2);
    assert.deepEqual(
      multi.perSeason.map((row) => [row.seasonId, row.episodeCount, row.sceneCount, row.shotCount]),
      [
        ['S1', 1, 1, 2],
        ['S2', 1, 1, 1],
      ]
    );
  });
});

describe('Streaming / Blob delivery', () => {
  const dirs: string[] = [];
  const savedToken = process.env.BLOB_READ_WRITE_TOKEN;
  after(async () => {
    if (savedToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = savedToken;
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function tempFile(bytes: number) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'md-hyperfocus-'));
    dirs.push(dir);
    const filePath = path.join(dir, 'out.mp4');
    await writeFile(filePath, Buffer.alloc(bytes, 7));
    return { dir, filePath };
  }

  it('chooses blob when an uploader is injected', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { filePath } = await tempFile(1024);
    const calls: Array<{ pathname: string; size: number; options: Record<string, unknown> }> = [];
    const blobPut: BlobPutLike = async (pathname, body, options) => {
      calls.push({ pathname, size: body.length, options });
      return { url: 'https://blob.example.com/editor/out.mp4' };
    };
    const delivery = await deliverEditorOutput({ filePath, filenamePrefix: 'editor-apply', blobPut });
    assert.equal(delivery.mode, 'blob');
    assert.equal(delivery.mode === 'blob' && delivery.outputUrl, 'https://blob.example.com/editor/out.mp4');
    assert.equal(delivery.sizeBytes, 1024);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.access, 'public');
    assert.equal(calls[0].options.addRandomSuffix, true);
  });

  it('falls back from a failing blob upload to base64 for small files', async () => {
    const { filePath } = await tempFile(2048);
    const blobPut: BlobPutLike = async () => {
      throw new Error('blob down');
    };
    const delivery = await deliverEditorOutput({ filePath, blobPut });
    assert.equal(delivery.mode, 'base64');
    assert.equal(delivery.mode === 'base64' && Buffer.from(delivery.outputBase64, 'base64').length, 2048);
  });

  it('chooses base64 at or under VERCEL_SAFE_INLINE_BYTES and stream above it without Blob', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const small = await tempFile(VERCEL_SAFE_INLINE_BYTES);
    const inline = await deliverEditorOutput({ filePath: small.filePath });
    assert.equal(inline.mode, 'base64');
    assert.equal(inline.sizeBytes, VERCEL_SAFE_INLINE_BYTES);

    const forced = await deliverEditorOutput({ filePath: small.filePath, preferStream: true });
    assert.equal(forced.mode, 'stream');

    const large = await tempFile(VERCEL_SAFE_INLINE_BYTES + 1);
    const streamed = await deliverEditorOutput({ filePath: large.filePath });
    assert.equal(streamed.mode, 'stream');
    assert.equal(streamed.mode === 'stream' && streamed.filePath, large.filePath);
  });

  it('streams binary video/mp4 with delivery headers and cleans up only after the stream ends', async () => {
    const { dir, filePath } = await tempFile(300_000);
    let cleaned = false;
    const res = streamEditorFileResponse({
      filePath,
      sizeBytes: 300_000,
      meta: { status: 'ok', delivery: 'stream' },
      onDone: async () => {
        await rm(dir, { recursive: true, force: true });
        cleaned = true;
      },
    });
    assert.equal(res.headers.get('content-type'), 'video/mp4');
    assert.equal(res.headers.get('x-editor-delivery'), 'stream');
    assert.deepEqual(JSON.parse(res.headers.get('x-editor-meta') || '{}'), { status: 'ok', delivery: 'stream' });
    assert.equal(cleaned, false, 'work dir kept while streaming');
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(body.length, 300_000);
    for (let i = 0; i < 50 && !cleaned; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(cleaned, true);
    assert.equal(existsSync(dir), false);
  });

  it('cleans up when the client cancels the stream', async () => {
    const { dir, filePath } = await tempFile(2_000_000);
    let cleaned = false;
    const res = streamEditorFileResponse({
      filePath,
      sizeBytes: 2_000_000,
      onDone: async () => {
        await rm(dir, { recursive: true, force: true });
        cleaned = true;
      },
    });
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    for (let i = 0; i < 50 && !cleaned; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(cleaned, true);
    assert.equal(existsSync(dir), false);
  });

  it('detects stream requests via ?delivery=stream or Accept: video/mp4', () => {
    const h = (accept?: string) => new Headers(accept ? { accept } : {});
    assert.equal(wantsStreamDelivery({ url: 'http://x/api/editor/apply?delivery=stream', headers: h() }), true);
    assert.equal(wantsStreamDelivery({ url: 'http://x/api/editor/apply', headers: h('video/mp4') }), true);
    assert.equal(wantsStreamDelivery({ url: 'http://x/api/editor/apply', headers: h('application/json') }), false);
    assert.equal(wantsStreamDelivery({ url: 'http://x/api/editor/apply', headers: h('*/*') }), false);
  });

  it('/api/editor/export returns inline base64 for the small sample and streams when asked', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { POST } = await import('../app/api/editor/export/route');
    const state = { source: {}, analysis: getSampleAnalysis(), editLayers: [], finishing: {} };
    const jsonReq = new NextRequest('http://localhost/api/editor/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.12', ...editorAuthHeader() },
      body: JSON.stringify({ sample: true, state }),
    });
    const jsonRes = await POST(jsonReq);
    assert.equal(jsonRes.status, 200);
    const data = (await jsonRes.json()) as Record<string, unknown>;
    if (data.status === 'client_preview_only') return; // ffmpeg unavailable on this host
    assert.equal(data.delivery, 'base64');
    assert.equal(typeof data.outputBase64, 'string');
    assert.equal(typeof data.sizeBytes, 'number');

    const streamReq = new NextRequest('http://localhost/api/editor/export?delivery=stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.12', ...editorAuthHeader() },
      body: JSON.stringify({ sample: true, state }),
    });
    const streamRes = await POST(streamReq);
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /^video\/mp4/);
    assert.equal(streamRes.headers.get('x-editor-delivery'), 'stream');
    const meta = JSON.parse(streamRes.headers.get('x-editor-meta') || '{}') as Record<string, unknown>;
    assert.equal(meta.delivery, 'stream');
    assert.ok((await streamRes.arrayBuffer()).byteLength > 1000);
  });

  it('/api/editor/apply passes lockedCharacters from FormData-free JSON into the layer response', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { POST } = await import('../app/api/editor/apply/route');
    const analysis = getSampleAnalysis();
    const req = new NextRequest('http://localhost/api/editor/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'video/mp4', 'x-forwarded-for': '10.0.0.13', ...editorAuthHeader() },
      body: JSON.stringify({
        sample: true,
        analysis,
        layer: { layerId: 'l1', operation: 'grade', params: { preset: 'noir' }, targetScope: {} },
        lockedCharacters: [{ name: 'Mara', doNotChange: ['scar'] }],
      }),
    });
    const res = await POST(req);
    assert.equal(res.status, 200);
    if ((res.headers.get('content-type') || '').startsWith('video/')) {
      assert.equal(res.headers.get('x-editor-delivery'), 'stream');
      assert.ok((await res.arrayBuffer()).byteLength > 1000);
      return;
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (data.status === 'client_preview_only') return;
    assert.equal((data.layer as { lockedCharacters?: unknown[] }).lockedCharacters?.length, 1);
  });

  it('upload-token route returns 401 when unauthenticated', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { POST } = await import('../app/api/editor/upload-token/route');
    const res = await POST(
      new NextRequest('http://localhost/api/editor/upload-token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.14' },
        body: JSON.stringify({ type: 'blob.generate-client-token', payload: { pathname: 'clip.mp4', multipart: false, clientPayload: null } }),
      })
    );
    assert.equal(res.status, 401);
  });

  it('upload-token route returns 503 BLOB_MISSING when the token is unset and the caller is signed in', async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { POST } = await import('../app/api/editor/upload-token/route');
    const res = await POST(
      new NextRequest('http://localhost/api/editor/upload-token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.14', ...editorAuthHeader() },
        body: JSON.stringify({ type: 'blob.generate-client-token', payload: { pathname: 'clip.mp4', multipart: false, clientPayload: null } }),
      })
    );
    assert.equal(res.status, 503);
    const data = (await res.json()) as { code?: string; error?: string };
    assert.equal(data.code, 'BLOB_MISSING');
    assert.ok(data.error);
  });
});
