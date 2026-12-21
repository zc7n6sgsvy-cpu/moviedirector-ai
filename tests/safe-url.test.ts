import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cssUrlValue, isHttpsUrl, sanitizeHttpsUrl, sanitizeHttpsUrlList } from '../lib/safe-url';
import { secretsEqual } from '../lib/input';
import { hashResetToken } from '../lib/reset-token';

describe('safe urls', () => {
  it('accepts public https URLs and rejects dangerous schemes', () => {
    assert.equal(isHttpsUrl('https://cdn.example/clip.mp4'), true);
    assert.equal(isHttpsUrl('http://cdn.example/clip.mp4'), false);
    assert.equal(isHttpsUrl('javascript:alert(1)'), false);
    assert.equal(isHttpsUrl('data:text/html,hi'), false);
    assert.equal(isHttpsUrl('https://localhost/secret'), false);
    assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), undefined);
    assert.equal(sanitizeHttpsUrl('https://sponsor.example/offer'), 'https://sponsor.example/offer');
  });

  it('filters mixed URL lists down to https', () => {
    assert.deepEqual(
      sanitizeHttpsUrlList(['https://a.example/1.jpg', 'javascript:alert(1)', 'http://b.example/2.jpg'], 3),
      ['https://a.example/1.jpg']
    );
  });

  it('escapes css url values', () => {
    assert.equal(cssUrlValue('https://cdn.example/banner.jpg'), 'https://cdn.example/banner.jpg');
    assert.equal(cssUrlValue('javascript:alert(1)'), undefined);
  });
});

describe('secret compare and reset hashing', () => {
  it('compares secrets without leaking length via early return of content', () => {
    assert.equal(secretsEqual('abc', 'abc'), true);
    assert.equal(secretsEqual('abc', 'abd'), false);
    assert.equal(secretsEqual('abc', 'abcd'), false);
  });

  it('hashes reset tokens instead of storing them raw', () => {
    const token = 'a'.repeat(64);
    assert.equal(hashResetToken(token).length, 64);
    assert.notEqual(hashResetToken(token), token);
  });
});
