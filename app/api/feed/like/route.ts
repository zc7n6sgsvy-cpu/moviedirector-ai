import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import Like from '@/models/Like';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { readJsonObject } from '@/lib/request-json';

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`like:${auth.userId}:${clientIp(req)}`, 120, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const rawId = parsed.data.feedItemId;
  const feedItemId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!feedItemId) return NextResponse.json({ error: 'feedItemId required' }, { status: 400 });
  if (!isValidObjectId(feedItemId)) {
    return NextResponse.json({ error: 'Invalid feedItemId' }, { status: 400 });
  }

  await dbConnect();
  const targetExists = await FeedItem.exists({ _id: feedItemId });
  if (!targetExists) {
    return NextResponse.json({ error: 'Feed item not found' }, { status: 404 });
  }

  const existing = await Like.findOne({ userId: auth.userId, feedItemId });
  if (existing) {
    await existing.deleteOne();
    await FeedItem.findByIdAndUpdate(feedItemId, { $inc: { likeCount: -1 } });
    return NextResponse.json({ liked: false });
  }

  try {
    await Like.create({ userId: auth.userId, feedItemId });
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === 11000) {
      const item = await FeedItem.findById(feedItemId).select('likeCount');
      return NextResponse.json({ liked: true, likeCount: item?.likeCount ?? 1 });
    }
    throw err;
  }
  const item = await FeedItem.findByIdAndUpdate(feedItemId, { $inc: { likeCount: 1 } }, RETURN_AFTER);
  return NextResponse.json({ liked: true, likeCount: item?.likeCount ?? 1 });
}
