import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { getUserFromToken } from '@/lib/auth';
import User from '@/models/User';
import Follow from '@/models/Follow';
import { jsonError, normalizeHandle, serverError } from '@/lib/social-server';

export async function GET(req: NextRequest, { params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const handle = normalizeHandle(username);
  if (!handle) return jsonError('User not found', 404);
  const kind = req.nextUrl.searchParams.get('kind') === 'following' ? 'following' : 'followers';
  const limit = Math.min(50, Math.max(1, Math.floor(Number(req.nextUrl.searchParams.get('limit') || 30)) || 30));

  try {
    await dbConnect();
    const owner = await User.findOne({ username: handle }).select('_id');
    if (!owner) return jsonError('User not found', 404);

    const rows =
      kind === 'followers'
        ? await Follow.find({ followingId: owner._id }).sort({ createdAt: -1 }).limit(limit).select('followerId')
        : await Follow.find({ followerId: owner._id }).sort({ createdAt: -1 }).limit(limit).select('followingId');
    const ids = rows.map((r) => (kind === 'followers' ? r.followerId : r.followingId));

    const viewer = getUserFromToken(req);
    const [users, viewerFollows, followerCount, followingCount] = await Promise.all([
      User.find({ _id: { $in: ids } }).select('username displayName studioName avatarUrl bio'),
      viewer && ids.length
        ? Follow.find({ followerId: viewer.userId, followingId: { $in: ids } }).select('followingId')
        : Promise.resolve([]),
      Follow.countDocuments({ followingId: owner._id }),
      Follow.countDocuments({ followerId: owner._id }),
    ]);
    const map = new Map(users.map((u) => [u._id.toString(), u]));
    const followingSet = new Set(viewerFollows.map((f) => f.followingId.toString()));

    return NextResponse.json({
      kind,
      followerCount,
      followingCount,
      items: ids
        .map((id) => id.toString())
        .filter((id) => map.has(id))
        .map((id) => {
          const u = map.get(id)!;
          return {
            id,
            username: u.username,
            displayName: u.studioName || u.displayName || u.username,
            avatarUrl: u.avatarUrl,
            bio: (u.bio || '').slice(0, 160),
            isFollowing: followingSet.has(id),
            isSelf: Boolean(viewer && viewer.userId === id),
          };
        }),
    });
  } catch (err) {
    return serverError('GET /api/users/[username]/follows', err);
  }
}
