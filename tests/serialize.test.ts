import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { serializeFeedItem, formatDate } from '../lib/serialize';

describe('formatDate', () => {
  it('returns ISO strings for valid dates', () => {
    assert.equal(formatDate(new Date('2026-01-02T00:00:00.000Z')), '2026-01-02T00:00:00.000Z');
  });

  it('does not throw on Invalid Date', () => {
    assert.equal(formatDate(new Date('not-a-date')), undefined);
  });
});

describe('serializeFeedItem', () => {
  it('serializes a partial record with missing counters and dates', () => {
    const item = serializeFeedItem({
      _id: { toString: () => 'abc123' },
      title: 'Partial film',
    });
    assert.equal(item.id, 'abc123');
    assert.equal(item.likeCount, 0);
    assert.equal(item.commentCount, 0);
    assert.equal(item.ratingAvg, 0);
    assert.equal(item.watchCount, 0);
    assert.equal(item.publishedAt, undefined);
  });

  it('does not throw when lastWatchedAt is an Invalid Date', () => {
    const item = serializeFeedItem({
      _id: 'film1',
      creatorUsername: 'ada',
      lastWatchedAt: new Date('nope'),
      publishedAt: new Date('also-nope'),
    });
    assert.equal(item.id, 'film1');
    assert.equal(item.creator, 'ada');
    assert.equal(item.lastWatchedAt, undefined);
    assert.equal(item.publishedAt, undefined);
  });
});
