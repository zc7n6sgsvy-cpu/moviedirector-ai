export function serializeDoc(doc: object) {
  const obj = (doc as { toObject?: () => Record<string, unknown> }).toObject?.() ?? (doc as Record<string, unknown>);
  const id = idToString((obj as { _id?: unknown })._id) ?? (typeof (obj as { id?: unknown }).id === 'string' ? (obj as { id: string }).id : undefined);
  const { _id: _unusedId, __v: _unusedV, ...rest } = obj as Record<string, unknown> & {
    _id?: unknown;
    __v?: unknown;
  };
  void _unusedId;
  void _unusedV;
  return {
    ...rest,
    id,
    createdAt: formatDate((obj as { createdAt?: unknown }).createdAt),
    updatedAt: formatDate((obj as { updatedAt?: unknown }).updatedAt),
    publishedAt: formatDate((obj as { publishedAt?: unknown }).publishedAt),
  };
}

export function idToString(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'object' && typeof (value as { toString?: unknown }).toString === 'function') {
    const s = (value as { toString: () => string }).toString();
    if (s && s !== '[object Object]') return s;
  }
  return undefined;
}

export function formatDate(value?: unknown) {
  if (value == null || value === '') return value;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime()) && typeof value === 'number') {
      return parsed.toISOString();
    }
    return value;
  }
  return undefined;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function serializeFeedItem(item: object) {
  const record = item as Record<string, unknown>;
  const base = serializeDoc(record);
  const impressionCount = asNumber(record.impressionCount, 0);
  return {
    ...base,
    creator: (typeof record.creatorUsername === 'string' && record.creatorUsername) || (base as { creator?: string }).creator,
    creatorUsername: record.creatorUsername,
    creatorId: idToString(record.creatorId) ?? record.creatorId,
    projectId: idToString(record.projectId) ?? record.projectId,
    likeCount: asNumber(record.likeCount, 0),
    commentCount: asNumber(record.commentCount, 0),
    ratingAvg: asNumber(record.ratingAvg, 0),
    ratingCount: asNumber(record.ratingCount, 0),
    impressionCount,
    watchCount: asNumber(record.watchCount, impressionCount),
    lastWatchedAt: formatDate(record.lastWatchedAt),
    previewClip: record.previewClip,
    format: record.format,
    projectType: record.projectType,
    // Optional Repertoire ranking fields (set by /api/feed)
    feedScore: record.feedScore,
    feedLane: record.feedLane,
    feedReasons: record.feedReasons,
  };
}
