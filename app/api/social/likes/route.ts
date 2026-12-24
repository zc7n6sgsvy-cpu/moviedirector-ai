import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/ids';
import SocialPost from '@/models/SocialPost';
import SocialReply from '@/models/SocialReply';
import SocialLike from '@/models/SocialLike';
import User from '@/models/User';
import {
  authOr401,
  createNotificationsBestEffort,
  HOUR,
  isDuplicateKey,
  jsonError,
  limitOr429,
  oid,
  readJsonBody,
  serverError,
} from '@/lib/social-server';
import { previewText } from '@/lib/social';

export async function POST(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limited = await limitOr429(req, 'social-like', auth.userId, 120, HOUR);
  if (limited) return limited;

  const parsed = await readJsonBody(req, 4 * 1024);
  if (!parsed.ok) return parsed.response;
  const { targetType, targetId } = parsed.body;
  if (targetType !== 'post' && targetType !== 'reply') return jsonError('targetType must be post or reply', 400);
  if (typeof targetId !== 'string' || !isValidObjectId(targetId)) return jsonError('Invalid target id', 400);

  try {
    await dbConnect();
    const target =
      targetType === 'post'
        ? await SocialPost.findById(targetId).select('authorId content')
        : await SocialReply.findById(targetId).select('authorId content postId');
    if (!target) return jsonError(targetType === 'post' ? 'Post not found' : 'Reply not found', 404);

    const key = { userId: oid(auth.userId), targetType: targetType as 'post' | 'reply', targetId: oid(targetId) };
    let liked: boolean;
    const removed = await SocialLike.findOneAndDelete(key);
    if (removed) {
      liked = false;
    } else {
      try {
        await SocialLike.create(key);
        liked = true;
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        // Concurrent like already inserted; treat as liked without double counting.
        const current =
          targetType === 'post'
            ? await SocialPost.findById(targetId).select('likeCount')
            : await SocialReply.findById(targetId).select('likeCount');
        return NextResponse.json({ liked: true, likeCount: current?.likeCount || 0 });
      }
    }

    const countFilter = liked ? { _id: targetId } : { _id: targetId, likeCount: { $gt: 0 } };
    const countUpdate = { $inc: { likeCount: liked ? 1 : -1 } };
    const updated =
      targetType === 'post'
        ? await SocialPost.findOneAndUpdate(countFilter, countUpdate, { returnDocument: 'after' }).select('likeCount')
        : await SocialReply.findOneAndUpdate(countFilter, countUpdate, { returnDocument: 'after' }).select('likeCount');
    const likeCount = updated?.likeCount ?? 0;

    if (liked) {
      const actor = await User.findById(auth.userId).select('username');
      const t = target as unknown as { authorId: { toString(): string }; content?: string; postId?: { toString(): string } };
      void t;
      await createNotificationsBestEffort([
        {
          recipientId: t.authorId.toString(),
          actorId: auth.userId,
          actorUsername: actor?.username || auth.username,
          type: 'like',
          postId: targetType === 'post' ? targetId : t.postId?.toString(),
          replyId: targetType === 'reply' ? targetId : undefined,
          message: previewText(t.content || `Liked your ${targetType}`),
        },
      ]);
    }

    return NextResponse.json({ liked, likeCount });
  } catch (err) {
    return serverError('POST /api/social/likes', err);
  }
}
