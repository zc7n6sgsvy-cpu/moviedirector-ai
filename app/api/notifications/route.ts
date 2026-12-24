import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/ids';
import Notification from '@/models/Notification';
import Follow from '@/models/Follow';
import { authOr401, jsonError, oid, readJsonBody, serverError } from '@/lib/social-server';

export async function GET(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limit = Math.min(50, Math.max(1, Math.floor(Number(req.nextUrl.searchParams.get('limit') || 30)) || 30));
  const countOnly = req.nextUrl.searchParams.get('countOnly') === '1';
  try {
    await dbConnect();
    const recipientId = oid(auth.userId);
    const unreadCount = await Notification.countDocuments({ recipientId, read: false });
    if (countOnly) return NextResponse.json({ items: [], unreadCount });

    const rows = await Notification.find({ recipientId }).sort({ createdAt: -1 }).limit(limit).lean();
    const followActors = rows.filter((n) => n.type === 'follow').map((n) => n.actorId);
    const followedBack = new Set<string>();
    if (followActors.length) {
      const mine = await Follow.find({ followerId: recipientId, followingId: { $in: followActors } }).select('followingId');
      for (const f of mine) followedBack.add(f.followingId.toString());
    }

    return NextResponse.json({
      unreadCount,
      items: rows.map((n) => {
        const postId = n.postId ? n.postId.toString() : null;
        const replyId = n.replyId ? n.replyId.toString() : null;
        const href =
          n.type === 'follow'
            ? `/u/${encodeURIComponent(n.actorUsername)}`
            : postId
              ? `/feed/${postId}${replyId ? `#reply-${replyId}` : ''}`
              : `/u/${encodeURIComponent(n.actorUsername)}`;
        return {
          id: n._id.toString(),
          type: n.type,
          actorId: n.actorId.toString(),
          actorUsername: n.actorUsername,
          postId,
          replyId,
          message: n.message || '',
          read: Boolean(n.read),
          createdAt: n.createdAt.toISOString(),
          href,
          ...(n.type === 'follow' ? { isFollowing: followedBack.has(n.actorId.toString()) } : {}),
        };
      }),
    });
  } catch (err) {
    return serverError('GET /api/notifications', err);
  }
}

async function parseTarget(req: NextRequest) {
  const parsed = await readJsonBody(req, 4 * 1024);
  if (!parsed.ok) return parsed;
  const { id, all } = parsed.body;
  if (all === true) return { ok: true as const, all: true, id: null };
  if (typeof id === 'string' && isValidObjectId(id)) return { ok: true as const, all: false, id };
  return { ok: false as const, response: jsonError('Provide a notification id or all: true', 400) };
}

export async function POST(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const target = await parseTarget(req);
  if (!target.ok) return target.response;
  try {
    await dbConnect();
    const recipientId = oid(auth.userId);
    const filter = target.all ? { recipientId, read: false } : { recipientId, _id: oid(target.id!) };
    const result = await Notification.updateMany(filter, { $set: { read: true } });
    if (!target.all && result.matchedCount === 0) return jsonError('Notification not found', 404);
    const unreadCount = await Notification.countDocuments({ recipientId, read: false });
    return NextResponse.json({ ok: true, unreadCount });
  } catch (err) {
    return serverError('POST /api/notifications/read', err);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const target = await parseTarget(req);
  if (!target.ok) return target.response;
  try {
    await dbConnect();
    const recipientId = oid(auth.userId);
    const filter = target.all ? { recipientId } : { recipientId, _id: oid(target.id!) };
    const result = await Notification.deleteMany(filter);
    if (!target.all && result.deletedCount === 0) return jsonError('Notification not found', 404);
    const unreadCount = await Notification.countDocuments({ recipientId, read: false });
    return NextResponse.json({ ok: true, deleted: result.deletedCount, unreadCount });
  } catch (err) {
    return serverError('DELETE /api/notifications', err);
  }
}
