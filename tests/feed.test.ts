import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRepertoireFeed,
  emptyFeedPayload,
  parseFeedQuery,
  publishedAtCursor,
  toFeedRankInput,
} from '../lib/feed';
import { rankFeedItems } from '../lib/feed-algorithm';

describe('parseFeedQuery', () => {
  it('defaults invalid limit/offset instead of producing NaN', () => {
    const q = parseFeedQuery(new URLSearchParams('limit=nope&offset=also-nope'));
    assert.equal(q.limit, 24);
    assert.equal(q.offset, 0);
    assert.equal(q.mode, 'repertoire');
    assert.equal(q.sort, '');
  });
});

describe('toFeedRankInput / buildRepertoireFeed', () => {
  it('returns an empty catalog payload for no documents', () => {
    const payload = buildRepertoireFeed([], 0, 24);
    assert.deepEqual(payload.items, []);
    assert.equal(payload.hasMore, false);
    assert.equal(payload.nextOffset, null);
  });

  it('ranks partial records that are missing counters, dates, and watch fields', () => {
    const payload = buildRepertoireFeed(
      [
        { _id: { toString: () => 'film-a' }, title: 'A' },
        {
          _id: { toString: () => 'film-b' },
          title: 'B',
          publishedAt: new Date('not-a-date'),
          lastWatchedAt: new Date('bad'),
          likeCount: null,
        },
      ],
      0,
      24
    );
    assert.equal(payload.items.length, 2);
    for (const item of payload.items as Array<{ id: string; likeCount: number; feedScore: number }>) {
      assert.ok(item.id);
      assert.equal(item.likeCount, 0);
      assert.equal(typeof item.feedScore, 'number');
      assert.equal(Number.isFinite(item.feedScore), true);
    }
  });

  it('skips documents that have no usable id', () => {
    assert.equal(toFeedRankInput({ title: 'orphan' }), null);
    const payload = buildRepertoireFeed([{ title: 'orphan' }], 0, 24);
    assert.equal(payload.items.length, 0);
  });
});

describe('rankFeedItems', () => {
  it('scores items with epoch publishedAt and zero engagement', () => {
    const ranked = rankFeedItems([
      {
        id: 'x',
        publishedAt: new Date(0),
        likeCount: 0,
        commentCount: 0,
        ratingAvg: 0,
        ratingCount: 0,
      },
    ]);
    assert.equal(ranked.length, 1);
    assert.equal(Number.isFinite(ranked[0].feedScore), true);
  });
});

describe('publishedAtCursor / emptyFeedPayload', () => {
  it('returns null for missing or invalid publishedAt', () => {
    assert.equal(publishedAtCursor(undefined), null);
    assert.equal(publishedAtCursor(new Date('bad')), null);
  });

  it('builds empty chrono and repertoire payloads', () => {
    const chrono = emptyFeedPayload('chrono', 0);
    assert.deepEqual(chrono.items, []);
    const repertoire = emptyFeedPayload('repertoire', 12);
    assert.equal(repertoire.offset, 12);
    const latest = emptyFeedPayload('repertoire', 0, 'latest');
    assert.deepEqual(latest.items, []);
    assert.equal(latest.algorithm.mode, 'latest');
  });
});
