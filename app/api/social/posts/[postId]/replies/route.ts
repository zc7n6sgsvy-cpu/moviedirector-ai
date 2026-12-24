import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/ids';
import SocialPost from '@/models/SocialPost';
import SocialReply from '@/models/SocialReply';
import User from '@/models/User';
import {
  cleanSocialText,
  extractMentions,
  validateMediaItems,
  MAX_REPLY_MEDIA,
  previewText,
} from '@/lib/social';
import {
  authOr401,
  createNotificationsBestEffort,
  HOUR,
  jsonError,
  limitOr429,
  oid,
  readJsonBody,
  resolveMentionRecipients,
  serverError,
  type NotificationInput,
} from '@/lib/social-server';

export async function POST(req: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limited = await limitOr429(req, 'social-reply', auth.userId, 60, HOUR);
  if (limited) return limited;
  const { postId } = await params;
  if (!isValidObjectId(postId)) return jsonError('Invalid post id', 400);

  const parsed = await readJsonBody(req, 24 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const content = cleanSocialText(body.content);
  if (!content.ok) return jsonError(content.error, 400);
  const media = validateMediaItems(body.media, MAX_REPLY_MEDIA);
  if (!media.ok) return jsonError(media.error, 400);
  if (!content.text && media.media.length === 0) return jsonError('Write a reply or attach media', 400);

  let parentReplyId: string | undefined;
  if (body.parentReplyId != null && body.parentReplyId !== '') {
    if (typeof body.parentReplyId !== 'string' || !isValidObjectId(body.parentReplyId)) {
      return jsonError('Invalid parent reply id', 400);
    }
    parentReplyId = body.parentReplyId;
  }

  try {
    await dbConnect();
    const [post, author] = await Promise.all([
      SocialPost.findById(postId).select('authorId'),
      User.findById(auth.userId).select('username'),
    ]);
    if (!post) return jsonError('Post not found', 404);
    if (!author) return jsonError('Account not found', 401);

    let parent: { _id: unknown; authorId: { toString(): string } } | null = null;
    if (parentReplyId) {
      parent = await SocialReply.findOne({ _id: parentReplyId, postId }).select('authorId');
      if (!parent) return jsonError('Parent reply not found on this post', 404);
    }

    const mentions = extractMentions(content.text);
    const reply = await SocialReply.create({
      postId: oid(postId),
      authorId: oid(auth.userId),
      authorUsername: author.username,
      content: content.text,
      media: media.media,
      ...(parentReplyId ? { parentReplyId: oid(parentReplyId) } : {}),
      mentions,
    });
    await SocialPost.updateOne({ _id: postId }, { $inc: { replyCount: 1 } });

    const replyId = reply._id.toString();
    const preview = previewText(content.text || 'Sent a media reply');
    const notes: NotificationInput[] = [
      {
        recipientId: post.authorId.toString(),
        actorId: auth.userId,
        actorUsername: author.username,
        type: 'post_reply',
        postId,
        replyId,
        message: preview,
      },
    ];
    if (parent) {
      notes.push({
        recipientId: parent.authorId.toString(),
        actorId: auth.userId,
        actorUsername: author.username,
        type: 'reply_reply',
        postId,
        replyId,
        message: preview,
      });
    }
    // Direct reply targets win over a generic mention for the same person.
    const direct = new Set(notes.map((n) => n.recipientId));
    for (const r of await resolveMentionRecipients(mentions)) {
      if (direct.has(r.id)) continue;
      notes.push({
        recipientId: r.id,
        actorId: auth.userId,
        actorUsername: author.username,
        type: 'mention',
        postId,
        replyId,
        message: preview,
      });
    }
    await createNotificationsBestEffort(notes);

    return NextResponse.json(
      {
        reply: {
          id: replyId,
          postId,
          authorId: auth.userId,
          authorUsername: author.username,
          content: reply.content || '',
          media: reply.media || [],
          parentReplyId: parentReplyId || null,
          mentions,
          likeCount: 0,
          createdAt: reply.createdAt.toISOString(),
          isLiked: false,
          isFollowingAuthor: false,
          isOwn: true,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return serverError('POST /api/social/posts/[postId]/replies', err);
  }
}
