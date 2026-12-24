import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { getUserFromToken } from '@/lib/auth';
import { isValidObjectId } from '@/lib/ids';
import { logSecurityEvent } from '@/lib/security-log';
import SocialPost from '@/models/SocialPost';
import SocialReply from '@/models/SocialReply';
import SocialLike from '@/models/SocialLike';
import Notification from '@/models/Notification';
import Follow from '@/models/Follow';
import { authOr401, jsonError, serializePosts, serverError } from '@/lib/social-server';

type Ctx = { params: Promise<{ postId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const { postId } = await params;
  if (!isValidObjectId(postId)) return jsonError('Invalid post id', 400);
  try {
    await dbConnect();
    const post = await SocialPost.findById(postId).lean();
    if (!post) return jsonError('Post not found', 404);
    const viewer = getUserFromToken(req);
    const viewerId = viewer?.userId ?? null;

    const replies = await SocialReply.find({ postId }).sort({ createdAt: 1 }).limit(500).lean();
    const replyIds = replies.map((r) => r._id);
    const authorIds = [...new Set(replies.map((r) => r.authorId.toString()))];
    const [likedReplies, follows] = await Promise.all([
      viewerId && replyIds.length
        ? SocialLike.find({ userId: viewerId, targetType: 'reply', targetId: { $in: replyIds } }).select('targetId')
        : Promise.resolve([]),
      viewerId && authorIds.length
        ? Follow.find({ followerId: viewerId, followingId: { $in: authorIds } }).select('followingId')
        : Promise.resolve([]),
    ]);
    const liked = new Set(likedReplies.map((l) => l.targetId.toString()));
    const following = new Set(follows.map((f) => f.followingId.toString()));

    const [serialized] = await serializePosts([post as never], viewerId);
    return NextResponse.json({
      post: serialized,
      replies: replies.map((r) => {
        const authorId = r.authorId.toString();
        return {
          id: r._id.toString(),
          postId: r.postId.toString(),
          authorId,
          authorUsername: r.authorUsername,
          content: r.content || '',
          media: r.media || [],
          parentReplyId: r.parentReplyId ? r.parentReplyId.toString() : null,
          mentions: r.mentions || [],
          likeCount: r.likeCount || 0,
          createdAt: r.createdAt.toISOString(),
          isLiked: liked.has(r._id.toString()),
          isFollowingAuthor: following.has(authorId),
          isOwn: Boolean(viewerId && viewerId === authorId),
        };
      }),
    });
  } catch (err) {
    return serverError('GET /api/social/posts/[postId]', err);
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const { postId } = await params;
  if (!isValidObjectId(postId)) return jsonError('Invalid post id', 400);
  try {
    await dbConnect();
    const post = await SocialPost.findById(postId).select('authorId');
    if (!post) return jsonError('Post not found', 404);
    if (post.authorId.toString() !== auth.userId) {
      logSecurityEvent('ownership_denied', { route: '/api/social/posts/[postId]', userId: auth.userId });
      return jsonError('You can only delete your own posts', 403);
    }
    const replies = await SocialReply.find({ postId }).select('_id');
    const replyIds = replies.map((r) => r._id);
    await Promise.all([
      SocialLike.deleteMany({
        $or: [
          { targetType: 'post', targetId: post._id },
          { targetType: 'reply', targetId: { $in: replyIds } },
        ],
      }),
      Notification.deleteMany({ postId: post._id }),
      SocialReply.deleteMany({ postId: post._id }),
    ]);
    await SocialPost.deleteOne({ _id: post._id });
    return NextResponse.json({ deleted: true, id: postId });
  } catch (err) {
    return serverError('DELETE /api/social/posts/[postId]', err);
  }
}
