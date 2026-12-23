import {
  FEED_ALGORITHM_META,
  rankFeedItems,
  type FeedRankInput,
} from '@/lib/feed-algorithm';
import { idToString, serializeFeedItem } from '@/lib/serialize';

export type FeedQuery = {
  limit: number;
  offset: number;
  cursor: string | null;
  mode: string;
  sort: string;
};

export const LATEST_FEED_MAX_LIMIT = 24;

export function clampFeedLimit(rawLimit: number, max: number, fallback: number): number {
  if (!Number.isFinite(rawLimit)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(rawLimit)));
}

export function parseFeedQuery(searchParams: URLSearchParams): FeedQuery {
  const sort = (searchParams.get('sort') || '').trim().toLowerCase();
  const latest = sort === 'latest';
  const rawLimit = Number(searchParams.get('limit') || 24);
  const rawOffset = Number(searchParams.get('offset') || 0);
  const limit = latest
    ? clampFeedLimit(rawLimit, LATEST_FEED_MAX_LIMIT, 24)
    : clampFeedLimit(rawLimit, 50, 24);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  return {
    limit,
    offset,
    cursor: searchParams.get('cursor'),
    mode: searchParams.get('mode') || 'repertoire',
    sort: latest ? 'latest' : '',
  };
}

export function rankPoolSize(offset: number, limit: number): number {
  return Math.min(400, Math.max(80, (offset + limit) * 4));
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function asDateOrEpoch(value: unknown): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(0);
}

function asOptionalDate(value: unknown): Date | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/** Map a lean/partial FeedItem document into a rankable row. Never throws. */
export function toFeedRankInput(doc: Record<string, unknown>): (FeedRankInput & Record<string, unknown>) | null {
  const id = idToString(doc._id) || (typeof doc.id === 'string' ? doc.id : '');
  if (!id) return null;
  const impressionCount = asCount(doc.impressionCount);
  return {
    ...doc,
    id,
    publishedAt: asDateOrEpoch(doc.publishedAt),
    likeCount: asCount(doc.likeCount),
    commentCount: asCount(doc.commentCount),
    ratingAvg: asCount(doc.ratingAvg),
    ratingCount: asCount(doc.ratingCount),
    impressionCount,
    watchCount: asCount(doc.watchCount) || impressionCount,
    lastWatchedAt: asOptionalDate(doc.lastWatchedAt),
  };
}

export function serializeRankedFeedRow(row: FeedRankInput & Record<string, unknown> & {
  feedScore: number;
  feedLane: string;
  feedReasons: string[];
}) {
  const { feedScore, feedLane, feedReasons, id, ...rest } = row;
  const serialized = serializeFeedItem({
    ...rest,
    _id: id,
    feedScore,
    feedLane,
    feedReasons,
  });
  return {
    ...serialized,
    id,
    feedScore,
    feedLane,
    feedReasons,
  };
}

export function buildRepertoireFeed(
  raw: unknown[],
  offset: number,
  limit: number
) {
  const inputs = raw
    .map((doc) => (doc && typeof doc === 'object' ? toFeedRankInput(doc as Record<string, unknown>) : null))
    .filter((row): row is FeedRankInput & Record<string, unknown> => row != null);

  const ranked = rankFeedItems(inputs);
  const pageSlice = ranked.slice(offset, offset + limit);
  const hasMore = offset + limit < ranked.length;
  const nextOffset = hasMore ? offset + limit : null;

  const items = [];
  for (const row of pageSlice) {
    try {
      items.push(serializeRankedFeedRow(row));
    } catch (err) {
      console.error('Skipping unserializable feed item', row.id, err);
    }
  }

  return {
    items,
    hasMore,
    nextOffset,
    nextCursor: nextOffset != null ? `offset:${nextOffset}` : null,
    offset,
    algorithm: {
      ...FEED_ALGORITHM_META,
      mode: 'repertoire' as const,
      poolSize: ranked.length,
    },
  };
}

export function publishedAtCursor(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

export function serializeLatestFeedItems(raw: unknown[]) {
  const items = [];
  for (const doc of raw) {
    if (!doc || typeof doc !== 'object') continue;
    try {
      items.push(serializeFeedItem(doc as object));
    } catch (err) {
      console.error('Skipping unserializable latest feed item', err);
    }
  }
  return items;
}

export function emptyFeedPayload(mode: string, offset: number, sort = '') {
  if (sort === 'latest') {
    return {
      items: [] as unknown[],
      nextCursor: null,
      hasMore: false,
      offset,
      algorithm: { ...FEED_ALGORITHM_META, mode: 'latest' as const },
    };
  }
  if (mode === 'chrono') {
    return {
      items: [] as unknown[],
      nextCursor: null,
      hasMore: false,
      offset: null,
      algorithm: { ...FEED_ALGORITHM_META, mode: 'chrono' as const },
    };
  }
  return {
    items: [] as unknown[],
    hasMore: false,
    nextOffset: null,
    nextCursor: null,
    offset,
    algorithm: {
      ...FEED_ALGORITHM_META,
      mode: 'repertoire' as const,
      poolSize: 0,
    },
  };
}
