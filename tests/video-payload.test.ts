import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildXaiVideoBody, imageTagOffset, resolveVideoModel, snapKeyframeTimestamp } from '../lib/video/xai-payload';

describe('xAI video payload', () => {
  it('routes draft text-to-video to 1.5-lite and continuity work to 1.5', () => {
    assert.equal(resolveVideoModel({ prompt: 'a quiet street', quality: 'draft' }), 'grok-imagine-video-1.5-lite');
    assert.equal(
      resolveVideoModel({
        prompt: 'cast lock',
        quality: 'draft',
        referenceImageUrls: ['https://cdn.example/cast.jpg'],
      }),
      'grok-imagine-video-1.5'
    );
  });

  it('pins first frame as IMAGE_0 and keeps up to 14 reference images', () => {
    const refs = Array.from({ length: 16 }, (_, i) => `https://cdn.example/plate-${i}.jpg`);
    const body = buildXaiVideoBody({
      prompt: 'walk through the locked set',
      quality: 'final',
      imageUrl: 'https://cdn.example/first.jpg',
      lastFrameUrl: 'https://cdn.example/last.jpg',
      referenceImageUrls: refs,
      referenceVoiceIds: ['eve', 'leo', 'rex', 'ara'],
      keyframes: [
        { imageUrl: 'https://cdn.example/k1.jpg', timestampSec: 2.1 },
        { imageUrl: 'https://cdn.example/k2.jpg', timestampSec: 4 },
      ],
      duration: 8,
    });

    assert.equal(body.model, 'grok-imagine-video-1.5');
    assert.deepEqual(body.image, { url: 'https://cdn.example/first.jpg' });
    assert.deepEqual(body.last_frame, { url: 'https://cdn.example/last.jpg' });
    assert.equal((body.reference_images as unknown[]).length, 14);
    assert.equal((body.reference_audios as unknown[]).length, 3);
    assert.equal((body.keyframes as Array<{ timestamp_s: number }>)[0].timestamp_s, 2);
    assert.equal(imageTagOffset(true), 1);
    assert.equal(imageTagOffset(false), 0);
  });

  it('prefers a cached file_id and falls back to https URLs', () => {
    const body = buildXaiVideoBody({
      prompt: 'lock the cast',
      quality: 'final',
      imageFileId: 'file_firstframe01',
      referenceImages: [{ fileId: 'file_castplate01' }, { url: 'http://insecure.example/nope.jpg' }, { url: 'https://cdn.example/set.jpg' }],
    });
    assert.deepEqual(body.image, { file_id: 'file_firstframe01' });
    assert.deepEqual(body.reference_images, [{ file_id: 'file_castplate01' }, { url: 'https://cdn.example/set.jpg' }]);
  });

  it('snaps keyframes onto the 1/3s grid and rejects endpoints', () => {
    assert.equal(snapKeyframeTimestamp(2.1, 8), 2);
    assert.equal(snapKeyframeTimestamp(0, 8), null);
    assert.equal(snapKeyframeTimestamp(8, 8), null);
  });
});
