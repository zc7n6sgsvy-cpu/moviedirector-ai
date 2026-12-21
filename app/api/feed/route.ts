import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import { serializeFeedItem } from '@/lib/serialize';
import { FEED_ALGORITHM_META } from '@/lib/feed-algorithm';
import {
  buildRepertoireFeed,
  emptyFeedPayload,
  parseFeedQuery,
  publishedAtCursor,
  rankPoolSize,
} from '@/lib/feed';

/**
 * GET /api/feed
 *
 * Repertory Rotation (anti-decay): films stay in a living catalog.
 * Not a death-by-recency timeline. See lib/feed-algorithm.ts.
 *
 * Public: authenticated and unauthenticated callers both get 200.
 *
 * Query:
 *  - limit (default 24, max 50)
 *  - offset (default 0) — preferred for ranked catalog pages
 *  - cursor — legacy publishedAt cursor (still works as offset fallback)
 *  - mode=chrono — escape hatch: pure newest-first
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const { limit, offset, cursor, mode } = parseFeedQuery(searchParams);

  try {
    await dbConnect();

    if (mode === 'chrono') {
      const query: Record<string, unknown> = {};
      if (cursor) {
        const cursorDate = new Date(cursor);
        if (!Number.isNaN(cursorDate.getTime())) {
          query.publishedAt = { $lt: cursorDate };
        }
      }
      const items = await FeedItem.find(query)
        .sort({ publishedAt: -1 })
        .limit(limit + 1)
        .lean();
      const hasMore = items.length > limit;
      const page = hasMore ? items.slice(0, limit) : items;
      const serialized = [];
      for (const item of page) {
        try {
          serialized.push(serializeFeedItem(item as object));
        } catch (err) {
          console.error('Skipping unserializable chrono feed item', err);
        }
      }
      const last = page[page.length - 1] as { publishedAt?: unknown } | undefined;
      const nextCursor = hasMore ? publishedAtCursor(last?.publishedAt) : null;
      return NextResponse.json({
        items: serialized,
        nextCursor,
        hasMore,
        offset: null,
        algorithm: { ...FEED_ALGORITHM_META, mode: 'chrono' },
      });
    }

    const raw = await FeedItem.find({})
      .sort({ publishedAt: -1 })
      .limit(rankPoolSize(offset, limit))
      .lean();

    return NextResponse.json(buildRepertoireFeed(raw, offset, limit));
  } catch (err) {
    console.error('GET /api/feed failed:', err);
    // Public catalog should not 500 the homepage for guests or signed-in users.
    return NextResponse.json({
      ...emptyFeedPayload(mode, offset),
      degraded: true,
    });
  }
}
