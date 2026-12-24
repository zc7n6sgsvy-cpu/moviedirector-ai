/** Server-only helpers for the social layer routes. */
import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { requireAuth, type AuthUser } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-log';
import { isDbUnavailable } from '@/lib/db-errors';
import Follow from '@/models/Follow';
import SocialLike from '@/models/SocialLike';
import Notification, { type NotificationType } from '@/models/Notification';
import User from '@/models/User';
import { previewText, USERNAME_RE } from '@/lib/social';

export function jsonError(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(extra || {}) }, { status });
}

export function serverError(route: string, err: unknown) {
  console.error(route, err instanceof Error ? err.message : 'unknown error');
  if (isDbUnavailable(err)) return jsonError('Database unavailable. Try again in a moment.', 503);
  return jsonError('Something went wrong. Please try again.', 500);
}

export function authOr401(req: NextRequest): AuthUser | NextResponse {
  const auth = requireAuth(req);
  if ('error' in auth) {
    logSecurityEvent('auth_missing', { route: req.nextUrl?.pathname, ip: clientIp(req) });
    return jsonError('Sign in to continue', 401);
  }
  return auth;
}

export async function limitOr429(req: NextRequest, scope: string, key: string, limit: number, windowMs: number) {
  const result = await rateLimit(`${scope}:${key}`, limit, windowMs);
  if (result.ok) return null;
  logSecurityEvent('rate_limited', { route: req.nextUrl?.pathname, ip: clientIp(req) });
  return NextResponse.json(
    { error: 'Too many requests. Try again shortly.' },
    { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } }
  );
}

const HOUR = 60 * 60 * 1000;
export { HOUR };

/** Reads a JSON object body with a hard byte cap. */
export async function readJsonBody(
  req: NextRequest,
  maxBytes = 16 * 1024
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > maxBytes) return { ok: false, response: jsonError('Request body too large', 413) };
  let text = '';
  try {
    text = await req.text();
  } catch {
    return { ok: false, response: jsonError('Could not read request body', 400) };
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return { ok: false, response: jsonError('Request body too large', 413) };
  if (!text.trim()) return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: jsonError('Invalid JSON body', 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: jsonError('Invalid JSON body', 400) };
  }
}

export function isDuplicateKey(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: number }).code === 11000);
}

export function oid(id: string) {
  return new mongoose.Types.ObjectId(id);
}

export function normalizeHandle(value: unknown): string | null {
  const handle = String(value || '').trim().replace(/^@/, '').toLowerCase();
  return USERNAME_RE.test(handle) ? handle : null;
}

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}_${id}`).toString('base64url');
}

export function decodeCursor(cursor: string | null): { createdAt: Date; id: mongoose.Types.ObjectId } | null {
  if (!cursor || cursor.length > 120) return null;
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const [iso, id] = raw.split('_');
    const date = new Date(iso);
    if (Number.isNaN(date.getTime()) || !/^[a-f\d]{24}$/i.test(id || '')) return null;
    return { createdAt: date, id: oid(id) };
  } catch {
    return null;
  }
}

export type NotificationInput = {
  recipientId: string;
  actorId: string;
  actorUsername: string;
  type: NotificationType;
  postId?: string;
  replyId?: string;
  message?: string;
};

/**
 * Creates notifications without ever failing the parent action.
 * Skips self-notifications and de-dupes identical recipient/actor/type/target
 * entries within the same batch and unread duplicates already stored.
 */
export async function createNotificationsBestEffort(inputs: NotificationInput[]): Promise<number> {
  try {
    const seen = new Set<string>();
    const candidates: NotificationInput[] = [];
    for (const n of inputs) {
      if (!n.recipientId || !n.actorId || n.recipientId === n.actorId) continue;
      const key = [n.recipientId, n.actorId, n.type, n.postId || '', n.replyId || ''].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(n);
    }
    let created = 0;
    for (const n of candidates) {
      const filter = {
        recipientId: oid(n.recipientId),
        actorId: oid(n.actorId),
        type: n.type,
        read: false,
        postId: n.postId ? oid(n.postId) : { $exists: false },
        replyId: n.replyId ? oid(n.replyId) : { $exists: false },
      };
      const exists = await Notification.exists(filter);
      if (exists) continue;
      await Notification.create({
        recipientId: oid(n.recipientId),
        actorId: oid(n.actorId),
        actorUsername: n.actorUsername,
        type: n.type,
        ...(n.postId ? { postId: oid(n.postId) } : {}),
        ...(n.replyId ? { replyId: oid(n.replyId) } : {}),
        message: previewText(n.message || '', 160),
        read: false,
      });
      created += 1;
    }
    return created;
  } catch (err) {
    console.error('[social] notification write failed', err instanceof Error ? err.message : 'unknown');
    return 0;
  }
}

/** Resolves @handles to user ids (unknown handles are ignored). */
export async function resolveMentionRecipients(handles: string[]): Promise<Array<{ id: string; username: string }>> {
  if (!handles.length) return [];
  const users = await User.find({ username: { $in: handles } }).select('_id username').limit(10);
  return users.map((u) => ({ id: u._id.toString(), username: u.username }));
}

type PostDoc = {
  _id: mongoose.Types.ObjectId;
  authorId: mongoose.Types.ObjectId;
  authorUsername: string;
  authorDisplayName?: string;
  content?: string;
  media?: unknown[];
  mentions?: string[];
  sharedFilmId?: mongoose.Types.ObjectId;
  sharedChannelId?: mongoose.Types.ObjectId;
  likeCount?: number;
  replyCount?: number;
  createdAt: Date;
};

/** Serializes posts and attaches viewer-specific isLiked / isFollowingAuthor. */
export async function serializePosts(posts: PostDoc[], viewerId: string | null) {
  const ids = posts.map((p) => p._id);
  const authorIds = [...new Set(posts.map((p) => p.authorId.toString()))];
  const [likes, follows, authors] = await Promise.all([
    viewerId && ids.length
      ? SocialLike.find({ userId: viewerId, targetType: 'post', targetId: { $in: ids } }).select('targetId')
      : Promise.resolve([]),
    viewerId && authorIds.length
      ? Follow.find({ followerId: viewerId, followingId: { $in: authorIds } }).select('followingId')
      : Promise.resolve([]),
    authorIds.length
      ? User.find({ _id: { $in: authorIds } }).select('avatarUrl displayName username')
      : Promise.resolve([]),
  ]);
  const liked = new Set(likes.map((l) => l.targetId.toString()));
  const following = new Set(follows.map((f) => f.followingId.toString()));
  const authorMap = new Map(authors.map((a) => [a._id.toString(), a]));

  const filmIds = posts.map((p) => p.sharedFilmId).filter(Boolean) as mongoose.Types.ObjectId[];
  const channelIds = posts.map((p) => p.sharedChannelId).filter(Boolean) as mongoose.Types.ObjectId[];
  const FeedItem = (await import('@/models/FeedItem')).default;
  const Channel = (await import('@/models/Channel')).default;
  const [films, channels] = await Promise.all([
    filmIds.length ? FeedItem.find({ _id: { $in: filmIds } }).select('title') : Promise.resolve([]),
    channelIds.length ? Channel.find({ _id: { $in: channelIds } }).select('name') : Promise.resolve([]),
  ]);
  const filmMap = new Map(films.map((f) => [f._id.toString(), f.title]));
  const channelMap = new Map(channels.map((c) => [c._id.toString(), c.name]));

  return posts.map((p) => {
    const authorId = p.authorId.toString();
    const author = authorMap.get(authorId);
    return {
      id: p._id.toString(),
      authorId,
      authorUsername: author?.username || p.authorUsername,
      authorDisplayName: p.authorDisplayName || author?.displayName || p.authorUsername,
      authorAvatarUrl: author?.avatarUrl,
      content: p.content || '',
      media: Array.isArray(p.media) ? p.media : [],
      mentions: p.mentions || [],
      sharedFilm: p.sharedFilmId
        ? { id: p.sharedFilmId.toString(), title: filmMap.get(p.sharedFilmId.toString()) || 'Film' }
        : null,
      sharedChannel: p.sharedChannelId
        ? { id: p.sharedChannelId.toString(), name: channelMap.get(p.sharedChannelId.toString()) || 'Channel' }
        : null,
      likeCount: p.likeCount || 0,
      replyCount: p.replyCount || 0,
      createdAt: p.createdAt.toISOString(),
      isLiked: liked.has(p._id.toString()),
      isFollowingAuthor: following.has(authorId),
      isOwn: Boolean(viewerId && viewerId === authorId),
    };
  });
}

export type CreatorSuggestion = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  followerCount: number;
  isFollowing: boolean;
};

/** Compact "creators to follow" list: most-followed first, then recent active posters. */
export async function suggestCreators(viewerId: string | null, limit = 6): Promise<CreatorSuggestion[]> {
  const exclude = new Set<string>();
  if (viewerId) {
    exclude.add(viewerId);
    const mine = await Follow.find({ followerId: viewerId }).select('followingId').limit(500);
    for (const f of mine) exclude.add(f.followingId.toString());
  }
  const top = await Follow.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    { $group: { _id: '$followingId', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 40 },
  ]);
  const counts = new Map(top.map((t) => [t._id.toString(), t.count]));
  const ordered: string[] = top.map((t) => t._id.toString()).filter((id) => !exclude.has(id));

  if (ordered.length < limit) {
    const SocialPost = (await import('@/models/SocialPost')).default;
    const recent = await SocialPost.find({}).sort({ createdAt: -1 }).limit(60).select('authorId');
    for (const p of recent) {
      const id = p.authorId.toString();
      if (!exclude.has(id) && !ordered.includes(id)) ordered.push(id);
    }
  }
  if (ordered.length < limit) {
    const FeedItem = (await import('@/models/FeedItem')).default;
    const films = await FeedItem.find({}).sort({ publishedAt: -1 }).limit(60).select('creatorId');
    for (const f of films) {
      const id = f.creatorId.toString();
      if (!exclude.has(id) && !ordered.includes(id)) ordered.push(id);
    }
  }
  if (ordered.length < limit) {
    const users = await User.find({}).sort({ createdAt: -1 }).limit(30).select('_id');
    for (const u of users) {
      const id = u._id.toString();
      if (!exclude.has(id) && !ordered.includes(id)) ordered.push(id);
    }
  }

  const pick = ordered.slice(0, limit * 2);
  const users = await User.find({ _id: { $in: pick } }).select('username displayName studioName avatarUrl');
  const map = new Map(users.map((u) => [u._id.toString(), u]));
  return pick
    .filter((id) => map.has(id))
    .slice(0, limit)
    .map((id) => {
      const u = map.get(id)!;
      return {
        id,
        username: u.username,
        displayName: u.studioName || u.displayName || u.username,
        avatarUrl: u.avatarUrl,
        followerCount: counts.get(id) || 0,
        isFollowing: false,
      };
    });
}
