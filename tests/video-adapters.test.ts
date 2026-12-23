import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runwayVideoProvider, buildRunwayPayload } from '../lib/video/runway-provider';
import { minimaxVideoProvider, buildMinimaxPayload } from '../lib/video/minimax-provider';
import { ltxVideoProvider, buildLtxPayload } from '../lib/video/ltx-provider';
import { pixverseVideoProvider, buildPixversePayload } from '../lib/video/pixverse-provider';
import { dashscopeVideoProvider, buildDashscopePayload } from '../lib/video/dashscope-provider';
import { museVideoProvider, buildMusePayload } from '../lib/video/muse-provider';
import { listVideoEngines } from '../lib/video/catalog';

const ORIGINAL_FETCH = globalThis.fetch;
const ENV_KEYS = [
  'RUNWAYML_API_SECRET',
  'MINIMAX_API_KEY',
  'LTX_API_KEY',
  'PIXVERSE_API_KEY',
  'DASHSCOPE_API_KEY',
  'DASHSCOPE_BASE_URL',
  'META_MUSE_API_KEY',
  'MODEL_API_KEY',
  'META_MUSE_BASE_URL',
] as const;
const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('runway adapter', () => {
  it('maps gen4.5 payloads, clamps duration, and parses SUCCEEDED', async () => {
    process.env.RUNWAYML_API_SECRET = 'rw-test';
    const payload = buildRunwayPayload({
      prompt: 'x'.repeat(1200),
      model: 'runway/gen-4.5',
      duration: 42,
      aspectRatio: '9:16',
      imageUrl: 'https://cdn.example/first.jpg',
    });
    assert.equal(payload.path, '/image_to_video');
    assert.equal(payload.body.model, 'gen4.5');
    assert.equal(payload.body.duration, 10);
    assert.equal(String(payload.body.promptText).length, 1000);
    assert.equal(payload.body.ratio, '720:1280');

    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      calls.push({ url: href, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (href.endsWith('/image_to_video')) return jsonResponse({ id: 'task-1' });
      return jsonResponse({ status: 'SUCCEEDED', output: ['https://cdn.example/runway.mp4'] });
    }) as typeof fetch;

    const result = await runwayVideoProvider.generate({
      prompt: 'slow push in',
      model: 'runway/gen-4.5',
      duration: 1,
      imageUrl: 'https://cdn.example/first.jpg',
    });
    assert.equal(result.url, 'https://cdn.example/runway.mp4');
    assert.equal(result.provider, 'runway');
    assert.equal(calls[0].body?.duration, 2);
  });
});

describe('minimax adapter', () => {
  it('maps H3 content roles, clamps duration, and parses succeeded', async () => {
    process.env.MINIMAX_API_KEY = 'mm-test';
    const body = buildMinimaxPayload({
      prompt: 'hold on the captain',
      duration: 2,
      imageUrl: 'https://cdn.example/first.jpg',
      lastFrameUrl: 'https://cdn.example/last.jpg',
      resolution: '2K',
    });
    assert.equal(body.model, 'MiniMax-H3');
    assert.equal(body.duration, 4);
    assert.equal(body.resolution, '2K');
    const content = body.content as Array<{ role?: string }>;
    assert.equal(content[1].role, 'first_frame');
    assert.equal(content[2].role, 'last_frame');

    let postedDuration: unknown;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith('/v2/video_generation')) {
        postedDuration = JSON.parse(String(init?.body || '{}')).duration;
        return jsonResponse({ task_id: 'mm-1' });
      }
      return jsonResponse({ task: { status: 'succeeded', duration: 15, content: { url: 'https://cdn.example/h3.mp4' } } });
    }) as typeof fetch;

    const result = await minimaxVideoProvider.generate({
      prompt: 'hold on the captain',
      duration: 20,
      model: 'minimax/h3',
    });
    assert.equal(postedDuration, 15);
    assert.equal(result.url, 'https://cdn.example/h3.mp4');
    assert.equal(result.duration, 15);
  });
});

describe('ltx adapter', () => {
  it('maps ltx-2-5-fast payloads, clamps duration, and parses completed', async () => {
    process.env.LTX_API_KEY = 'ltx-test';
    const built = buildLtxPayload({
      prompt: 'previz walkthrough',
      duration: 7,
      imageUrl: 'https://cdn.example/first.jpg',
      lastFrameUrl: 'https://cdn.example/last.jpg',
      aspectRatio: '16:9',
    });
    assert.equal(built.endpoint, 'image-to-video');
    assert.equal(built.body.model, 'ltx-2-5-fast');
    assert.equal(built.body.duration, 8);
    assert.equal(built.body.image_uri, 'https://cdn.example/first.jpg');
    assert.equal(built.body.last_frame_uri, 'https://cdn.example/last.jpg');

    globalThis.fetch = (async (url: string | URL) => {
      const href = String(url);
      if (href.endsWith('/v2/image-to-video')) return jsonResponse({ id: 'ltx-1' }, 202);
      return jsonResponse({ status: 'completed', result: { video_url: 'https://cdn.example/ltx.mp4' } });
    }) as typeof fetch;

    const result = await ltxVideoProvider.generate({
      prompt: 'previz walkthrough',
      duration: 7,
      imageUrl: 'https://cdn.example/first.jpg',
      model: 'ltx/2.5-fast',
    });
    assert.equal(result.url, 'https://cdn.example/ltx.mp4');
  });
});

describe('pixverse adapter', () => {
  it('maps v7 payloads, clamps duration, and parses status 1', async () => {
    process.env.PIXVERSE_API_KEY = 'pv-test';
    const built = buildPixversePayload({
      prompt: 'stylized alley',
      duration: 1,
      aspectRatio: '9:16',
    });
    assert.equal(built.path, '/openapi/v2/video/text/generate');
    assert.equal(built.body.model, 'v7');
    assert.equal(built.body.duration, 3);
    assert.equal(built.body.aspect_ratio, '9:16');

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('API-KEY'), 'pv-test');
      assert.ok(headers.get('Ai-trace-id'));
      if (href.includes('/video/text/generate')) return jsonResponse({ ErrCode: 0, Resp: { video_id: 99 } });
      return jsonResponse({ ErrCode: 0, Resp: { status: 1, url: 'https://cdn.example/pv.mp4' } });
    }) as typeof fetch;

    const result = await pixverseVideoProvider.generate({
      prompt: 'stylized alley',
      duration: 1,
      model: 'pixverse/v7',
    });
    assert.equal(result.url, 'https://cdn.example/pv.mp4');
  });
});

describe('dashscope adapter', () => {
  it('maps wan2.7 t2v/i2v payloads, clamps duration, and parses SUCCEEDED', async () => {
    process.env.DASHSCOPE_API_KEY = 'ds-test';
    delete process.env.DASHSCOPE_BASE_URL;
    const t2v = buildDashscopePayload({ prompt: 'rain on neon', duration: 1, aspectRatio: '16:9' });
    assert.equal(t2v.model, 'wan2.7-t2v');
    assert.equal((t2v.parameters as { duration: number }).duration, 2);

    const i2v = buildDashscopePayload({
      prompt: 'land the look',
      duration: 40,
      imageUrl: 'https://cdn.example/first.jpg',
      lastFrameUrl: 'https://cdn.example/last.jpg',
    });
    assert.equal(i2v.model, 'wan2.7-i2v');
    assert.equal((i2v.parameters as { duration: number }).duration, 15);

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.includes('/video-synthesis')) {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('X-DashScope-Async'), 'enable');
        assert.match(href, /^https:\/\/dashscope-intl\.aliyuncs\.com\/api\/v1\//);
        return jsonResponse({ output: { task_id: 'wan-1', task_status: 'PENDING' } });
      }
      return jsonResponse({ output: { task_status: 'SUCCEEDED', video_url: 'https://cdn.example/wan.mp4' } });
    }) as typeof fetch;

    const result = await dashscopeVideoProvider.generate({
      prompt: 'rain on neon',
      duration: 1,
      model: 'wan/2.7',
    });
    assert.equal(result.url, 'https://cdn.example/wan.mp4');
  });

  it('maps wan3.0-video-prime payloads and keeps wan 2.7 as the legacy path', async () => {
    process.env.DASHSCOPE_API_KEY = 'ds-test';
    const prime = buildDashscopePayload({
      prompt: 'night market',
      model: 'wan/3.0-prime',
      duration: 40,
      imageUrl: 'https://cdn.example/first.jpg',
    });
    assert.equal(prime.model, 'wan3.0-video-prime');
    assert.equal((prime.parameters as { duration: number }).duration, 30);
    const media = (prime.input as { media: Array<{ type: string }> }).media;
    assert.equal(media[0].type, 'first_frame');

    globalThis.fetch = (async (url: string | URL) => {
      const href = String(url);
      if (href.includes('/video-synthesis')) {
        return jsonResponse({ output: { task_id: 'wan-3', task_status: 'PENDING' } });
      }
      return jsonResponse({ output: { task_status: 'SUCCEEDED', video_url: 'https://cdn.example/wan3.mp4' } });
    }) as typeof fetch;

    const result = await dashscopeVideoProvider.generate({
      prompt: 'night market',
      duration: 5,
      model: 'wan/3.0-prime',
    });
    assert.equal(result.url, 'https://cdn.example/wan3.mp4');
    assert.equal(result.model, 'wan/3.0-prime');
  });
});

describe('muse adapter', () => {
  it('maps Muse Video 2 payloads, clamps duration, and reads a completed job', async () => {
    process.env.META_MUSE_API_KEY = 'muse-test';
    delete process.env.META_MUSE_BASE_URL;
    const body = buildMusePayload({
      prompt: 'two-hander at the diner',
      duration: 2,
      aspectRatio: '9:16',
      imageUrl: 'https://cdn.example/first.jpg',
      referenceImageUrls: ['https://cdn.example/cast.jpg'],
    });
    assert.equal(body.model, 'muse-video-2.0');
    assert.equal(body.duration, 4);
    assert.equal(body.ratio, '9:16');
    assert.equal(Array.isArray(body.reference_images), true);

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('Authorization'), 'Bearer muse-test');
      if (href.endsWith('/videos') && init?.method === 'POST') {
        return jsonResponse({
          id: 'video_abc123',
          status: 'completed',
          url: 'https://cdn.example/muse.mp4',
        });
      }
      return jsonResponse({ status: 'completed', url: 'https://cdn.example/muse.mp4' });
    }) as typeof fetch;

    const result = await museVideoProvider.generate({
      prompt: 'two-hander at the diner',
      duration: 8,
      model: 'meta/muse-video-2',
    });
    assert.equal(result.url, 'https://cdn.example/muse.mp4');
    assert.equal(result.provider, 'muse');
  });
});

describe('generate engines API', () => {
  it('returns the refreshed catalog without exposing vendor secrets', async () => {
    const { GET } = await import('../app/api/generate/engines/route');
    const res = await GET();
    const body = await res.json();
    const ids = (body.engines || []).map((engine: { id: string }) => engine.id);
    assert.ok(ids.includes('grok-imagine-video-1.5'));
    assert.ok(ids.includes('bytedance/seedance-2.6'));
    assert.ok(ids.includes('bytedance/seedance-2.6-flash'));
    assert.ok(ids.includes('meta/muse-video-2'));
    assert.ok(ids.includes('wan/3.0-prime'));
    assert.equal(JSON.stringify(body).includes('REPLICATE_API_TOKEN'), false);
    assert.equal(JSON.stringify(body).includes('META_MUSE_API_KEY'), false);
  });
});

describe('late-2026 engine catalog', () => {
  it('lists Seedance 2.6 Flash, Muse Video 2, and Wan 3.0 Prime as env-gated engines', () => {
    const engines = listVideoEngines();
    const flash = engines.find((engine) => engine.id === 'bytedance/seedance-2.6-flash');
    const muse = engines.find((engine) => engine.id === 'meta/muse-video-2');
    const wan = engines.find((engine) => engine.id === 'wan/3.0-prime');
    const flagship = engines.find((engine) => engine.id === 'bytedance/seedance-2.6');
    assert.ok(flash);
    assert.ok(muse);
    assert.ok(wan);
    assert.match(flagship?.notes || '', /Flagship cinematic/);
    assert.match(flash?.notes || '', /Fast iteration/);
    assert.match(muse?.notes || '', /Dialogue plus synced/);
    assert.match(wan?.label || '', /Wan 3.0 Prime/);
    if (!process.env.REPLICATE_API_TOKEN) assert.equal(flash?.enabled, false);
    if (!process.env.META_MUSE_API_KEY && !process.env.MODEL_API_KEY) assert.equal(muse?.enabled, false);
    if (!process.env.DASHSCOPE_API_KEY) assert.equal(wan?.enabled, false);
  });
});
