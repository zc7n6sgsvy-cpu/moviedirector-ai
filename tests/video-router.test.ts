import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVideoProvider } from '../lib/video';
import { resolveEngine, validateEngineRequest, generateWithEngineRouter } from '../lib/video/router';
import { EngineConstraintError } from '../lib/video/types';
import { GET as healthGet } from '../app/api/health/route';

const ENV_KEYS = [
  'XAI_API_KEY',
  'REPLICATE_API_TOKEN',
  'RUNWAYML_API_SECRET',
  'MINIMAX_API_KEY',
  'LTX_API_KEY',
  'PIXVERSE_API_KEY',
  'DASHSCOPE_API_KEY',
  'VIDEO_FALLBACK_DISABLED',
  'VIDEO_RUNTIME_FALLBACK',
] as const;

const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('video router', () => {
  it('routes runway/seedance-2.5 to runway, not replicate', () => {
    const provider = resolveVideoProvider('runway/seedance-2.5');
    assert.equal(provider.id, 'runway');
    assert.equal(resolveVideoProvider('bytedance/seedance-2.5').id, 'replicate');
  });

  it('falls back to Grok when the requested engine key is missing', () => {
    delete process.env.RUNWAYML_API_SECRET;
    process.env.XAI_API_KEY = 'test-xai';
    const paid = resolveEngine('runway/gen-4.5', { trialEligible: false, paidAccess: true });
    assert.equal(paid.used, 'grok-imagine-video-1.5');
    assert.deepEqual(paid.fallback, { from: 'runway/gen-4.5', reason: 'not_configured' });
  });

  it('keeps the legacy Seedance 503 path when VIDEO_FALLBACK_DISABLED=1', () => {
    delete process.env.REPLICATE_API_TOKEN;
    process.env.VIDEO_FALLBACK_DISABLED = '1';
    const resolved = resolveEngine('bytedance/seedance-2.5', { trialEligible: false, paidAccess: true });
    assert.equal(resolved.legacyDisabled, true);
    assert.equal(resolved.used, 'bytedance/seedance-2.5');
  });

  it('falls unknown engine ids back to Grok', () => {
    const paid = resolveEngine('not-a-real-engine', { trialEligible: false, paidAccess: true });
    assert.equal(paid.used, 'grok-imagine-video-1.5');
    assert.equal(paid.fallback?.reason, 'unknown_engine');
  });

  it('routes trial requests to Lite', () => {
    process.env.XAI_API_KEY = 'test-xai';
    const trial = resolveEngine('grok-imagine-video-1.5-lite', { trialEligible: true, paidAccess: false });
    assert.equal(trial.used, 'grok-imagine-video-1.5-lite');
    const unknownTrial = resolveEngine('mystery-engine', { trialEligible: true, paidAccess: false });
    assert.equal(unknownTrial.used, 'grok-imagine-video-1.5-lite');
  });

  it('does not fall back on pin+refs user validation errors', async () => {
    process.env.RUNWAYML_API_SECRET = 'test-runway';
    assert.throws(
      () =>
        validateEngineRequest('runway/seedance-2.5', {
          prompt: 'two shot',
          imageUrl: 'https://cdn.example/first.jpg',
          referenceImageUrls: ['https://cdn.example/cast.jpg'],
        }),
      EngineConstraintError
    );

    await assert.rejects(
      () =>
        generateWithEngineRouter(
          {
            prompt: 'two shot',
            model: 'runway/seedance-2.5',
            imageUrl: 'https://cdn.example/first.jpg',
            referenceImageUrls: ['https://cdn.example/cast.jpg'],
          },
          { requested: 'runway/seedance-2.5', used: 'runway/seedance-2.5' }
        ),
      EngineConstraintError
    );
  });
});

describe('health videoEngines', () => {
  it('adds videoEngines without changing existing top-level keys', async () => {
    const res = await healthGet();
    const body = await res.json();
    for (const key of ['ok', 'status', 'service', 'checks', 'messages', 'timestamp']) {
      assert.ok(key in body, `missing ${key}`);
    }
    assert.equal(typeof body.checks.mongodb, 'boolean');
    assert.equal(typeof body.checks.xai, 'boolean');
    assert.equal(typeof body.checks.replicate, 'boolean');
    assert.ok(body.videoEngines);
    for (const key of ['xai', 'replicate', 'runway', 'minimax', 'ltx', 'pixverse', 'dashscope']) {
      assert.equal(typeof body.videoEngines[key], 'boolean');
    }
    assert.ok(Array.isArray(body.videoEngines.enabled));
    assert.equal(JSON.stringify(body.videoEngines).includes('REPLICATE_API_TOKEN'), false);
  });
});
