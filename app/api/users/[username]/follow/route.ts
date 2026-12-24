import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import Follow from '@/models/Follow';
import {
  authOr401,
  createNotificationsBestEffort,
  HOUR,
  isDuplicateKey,
  jsonError,
  limitOr429,
  normalizeHandle,
  oid,
  serverError,
} from '@/lib/social-server';

export async function POST(req: NextRequest, { params }: { params: Promise<{ username: string }> }) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limited = await limitOr429(req, 'social-follow', auth.userId, 60, HOUR);
  if (limited) return limited;
  const { username } = await params;
  const handle = normalizeHandle(username);
  if (!handle) return jsonError('User not found', 404);

  try {
    await dbConnect();
    const target = await User.findOne({ username: handle }).select('_id username');
    if (!target) return jsonError('User not found', 404);
    const targetId = target._id.toString();
    if (targetId === auth.userId) return jsonError('You cannot follow yourself', 400);

    const key = { followerId: oid(auth.userId), followingId: target._id };
    let following: boolean;
    const removed = await Follow.findOneAndDelete(key);
    if (removed) {
      following = false;
    } else {
      try {
        await Follow.create(key);
        following = true;
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        following = true;
      }
    }

    if (following && !removed) {
      const actor = await User.findById(auth.userId).select('username');
      await createNotificationsBestEffort([
        {
          recipientId: targetId,
          actorId: auth.userId,
          actorUsername: actor?.username || auth.username,
          type: 'follow',
          message: 'Started following you',
        },
      ]);
    }

    const [followerCount, followingCount] = await Promise.all([
      Follow.countDocuments({ followingId: target._id }),
      Follow.countDocuments({ followerId: target._id }),
    ]);
    return NextResponse.json({ following, followerCount, followingCount });
  } catch (err) {
    return serverError('POST /api/users/[username]/follow', err);
  }
}
