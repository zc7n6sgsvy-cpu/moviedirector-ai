import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { getUserFromToken } from '@/lib/auth';
import { isValidObjectId } from '@/lib/ids';
import SocialPost from '@/models/SocialPost';
import Follow from '@/models/Follow';
import User from '@/models/User';
import FeedItem from '@/models/FeedItem';
import Channel from '@/models/Channel';
import {
  cleanSocialText,
  extractMentions,
  validateMediaItems,
  MAX_POST_MEDIA,
  previewText,
} from '@/lib/social';
import {
  authOr401,
  createNotificationsBestEffort,
  decodeCursor,
  encodeCursor,
  HOUR,
  jsonError,
  limitOr429,
  normalizeHandle,
  oid,
  readJsonBody,
  resolveMentionRecipients,
  serializePosts,
  serverError,
  suggestCreators,
} from '@/lib/social-server';

export async function GET(req: NextRequest) {
  try {
    const params = req.nextUrl.searchParams;
    const tab = params.get('tab') === 'following' ? 'following' : 'public';
    const limit = Math.min(30, Math.max(1, Math.floor(Number(params.get('limit') || 20)) || 20));
    const cursorRaw = params.get('cursor');
    const cursor = decodeCursor(cursorRaw);
    if (cursorRaw && !cursor) return jsonError('Invalid cursor', 400);
    const usernameParam = params.get('username');
    const handle = usernameParam ? normalizeHandle(usernameParam) : null;
    if (usernameParam && !handle) return jsonError('User not found', 404);

    await dbConnect();
    const viewer = getUserFromToken(req);
    const viewerId = viewer?.userId ?? null;

    const query: Record<string, unknown> = {};
    if (handle) {
      const owner = await User.findOne({ username: handle }).select('_id');
      if (!owner) return jsonError('User not found', 404);
      query.authorId = owner._id;
    } else if (tab === 'following') {
      if (!viewerId) {
        return NextResponse.json({
          items: [],
          nextCursor: null,
          tab,
          requiresAuth: true,
          suggestedCreators: await suggestCreators(null),
        });
      }
      const follows = await Follow.find({ followerId: viewerId }).select('followingId').limit(2000);
      query.authorId = { $in: [...follows.map((f) => f.followingId), oid(viewerId)] };
    }
    if (cursor) {
      query.$or = [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
      ];
    }

    const rows = await SocialPost.find(query).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items = await serializePosts(page as never, viewerId);
    const last = page[page.length - 1];

    const wantSuggestions = tab === 'following' || params.get('suggested') === '1';
    return NextResponse.json({
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id.toString()) : null,
      tab,
      ...(wantSuggestions ? { suggestedCreators: await suggestCreators(viewerId) } : {}),
    });
  } catch (err) {
    return serverError('GET /api/social/posts', err);
  }
}

export async function POST(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limited = await limitOr429(req, 'social-post', auth.userId, 30, HOUR);
  if (limited) return limited;

  const parsed = await readJsonBody(req, 32 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const content = cleanSocialText(body.content);
  if (!content.ok) return jsonError(content.error, 400);
  const media = validateMediaItems(body.media, MAX_POST_MEDIA);
  if (!media.ok) return jsonError(media.error, 400);
  if (!content.text && media.media.length === 0 && !body.sharedFilmId && !body.sharedChannelId) {
    return jsonError('Write something or attach media to post', 400);
  }

  let sharedFilmId: string | undefined;
  if (body.sharedFilmId != null && body.sharedFilmId !== '') {
    if (typeof body.sharedFilmId !== 'string' || !isValidObjectId(body.sharedFilmId)) return jsonError('Invalid film id', 400);
    sharedFilmId = body.sharedFilmId;
  }
  let sharedChannelId: string | undefined;
  if (body.sharedChannelId != null && body.sharedChannelId !== '') {
    if (typeof body.sharedChannelId !== 'string' || !isValidObjectId(body.sharedChannelId)) return jsonError('Invalid channel id', 400);
    sharedChannelId = body.sharedChannelId;
  }

  try {
    await dbConnect();
    const [film, channel, author] = await Promise.all([
      sharedFilmId ? FeedItem.findById(sharedFilmId).select('_id') : Promise.resolve(true),
      sharedChannelId ? Channel.findById(sharedChannelId).select('_id') : Promise.resolve(true),
      User.findById(auth.userId).select('username displayName studioName'),
    ]);
    if (!film) return jsonError('Film not found', 404);
    if (!channel) return jsonError('Channel not found', 404);
    if (!author) return jsonError('Account not found', 401);

    const mentions = extractMentions(content.text);
    const post = await SocialPost.create({
      authorId: oid(auth.userId),
      authorUsername: author.username,
      authorDisplayName: author.studioName || author.displayName || author.username,
      content: content.text,
      media: media.media,
      mentions,
      ...(sharedFilmId ? { sharedFilmId: oid(sharedFilmId) } : {}),
      ...(sharedChannelId ? { sharedChannelId: oid(sharedChannelId) } : {}),
    });

    const recipients = await resolveMentionRecipients(mentions);
    await createNotificationsBestEffort(
      recipients.map((r) => ({
        recipientId: r.id,
        actorId: auth.userId,
        actorUsername: author.username,
        type: 'mention' as const,
        postId: post._id.toString(),
        message: previewText(content.text || 'Mentioned you in a post'),
      }))
    );

    const [serialized] = await serializePosts([post.toObject() as never], auth.userId);
    return NextResponse.json({ post: serialized }, { status: 201 });
  } catch (err) {
    return serverError('POST /api/social/posts', err);
  }
}
