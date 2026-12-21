import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedanceInput, SeedanceConstraintError, validateSeedanceRequest } from '../lib/video/seedance-payload';
import { listVideoEngines } from '../lib/video/catalog';

describe('Seedance constraints', () => {
  it('rejects combining first/last frame pins with reference images', () => {
    assert.throws(
      () =>
        validateSeedanceRequest({
          prompt: 'two-hander',
          imageUrl: 'https://cdn.example/first.jpg',
          referenceImageUrls: ['https://cdn.example/cast.jpg'],
        }),
      SeedanceConstraintError
    );
  });

  it('requires a first frame when a last frame is pinned', () => {
    assert.throws(
      () =>
        validateSeedanceRequest({
          prompt: 'land on the end plate',
          lastFrameUrl: 'https://cdn.example/last.jpg',
        }),
      SeedanceConstraintError
    );
  });

  it('builds a 30s-capped reference payload without frame pins', () => {
    const input = buildSeedanceInput({
      prompt: 'dialogue scene',
      duration: 42,
      referenceImageUrls: ['https://cdn.example/cast.jpg'],
    });
    assert.equal(input.duration, 30);
    assert.deepEqual(input.reference_images, ['https://cdn.example/cast.jpg']);
    assert.equal(input.image, undefined);
  });

  it('lists Seedance as disabled until REPLICATE_API_TOKEN is set', () => {
    const engines = listVideoEngines();
    const seedance = engines.find((e) => e.id === 'bytedance/seedance-2.5');
    assert.ok(seedance);
    if (!process.env.REPLICATE_API_TOKEN) {
      assert.equal(seedance?.enabled, false);
      assert.match(seedance?.disabledReason || '', /REPLICATE_API_TOKEN/);
    }
  });
});
