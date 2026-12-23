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
  'META_MUSE_API_KEY',
  'MODEL_API_KEY',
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

  it('keeps Grok as the default when late-2026 vendor keys are unset', () => {
    delete process.env.REPLICATE_API_TOKEN;
    delete process.env.DASHSCOPE_API_KEY;
    delete process.env.META_MUSE_API_KEY;
    delete process.env.MODEL_API_KEY;
    process.env.XAI_API_KEY = 'test-xai';
    const flash = resolveEngine('bytedance/seedance-2.6-flash', { trialEligible: false, paidAccess: true });
    assert.equal(flash.used, 'grok-imagine-video-1.5');
    assert.equal(flash.fallback?.reason, 'not_configured');
    const muse = resolveEngine('meta/muse-video-2', { trialEligible: false, paidAccess: true });
    assert.equal(muse.used, 'grok-imagine-video-1.5');
    const wan = resolveEngine('wan/3.0-prime', { trialEligible: false, paidAccess: true });
    assert.equal(wan.used, 'grok-imagine-video-1.5');
    const grok = resolveEngine(undefined, { trialEligible: false, paidAccess: true });
    assert.equal(grok.used, 'grok-imagine-video-1.5');
  });

  it('routes configured late-2026 engines to their providers', () => {
    process.env.REPLICATE_API_TOKEN = 'rep-test';
    process.env.DASHSCOPE_API_KEY = 'ds-test';
    process.env.META_MUSE_API_KEY = 'muse-test';
    assert.equal(resolveVideoProvider('bytedance/seedance-2.6').id, 'replicate');
    assert.equal(resolveVideoProvider('bytedance/seedance-2.6-flash').id, 'replicate');
    assert.equal(resolveVideoProvider('wan/3.0-prime').id, 'dashscope');
    assert.equal(resolveVideoProvider('meta/muse-video-2').id, 'muse');
    const flash = resolveEngine('bytedance/seedance-2.6-flash', { trialEligible: false, paidAccess: true });
    assert.equal(flash.used, 'bytedance/seedance-2.6-flash');
    const muse = resolveEngine('meta/muse-video-2', { trialEligible: false, paidAccess: true });
    assert.equal(muse.used, 'meta/muse-video-2');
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
    for (const key of ['xai', 'replicate', 'runway', 'minimax', 'ltx', 'pixverse', 'dashscope', 'muse']) {
      assert.equal(typeof body.videoEngines[key], 'boolean');
    }
    assert.ok(Array.isArray(body.videoEngines.enabled));
    assert.equal(JSON.stringify(body.videoEngines).includes('REPLICATE_API_TOKEN'), false);
  });
});
