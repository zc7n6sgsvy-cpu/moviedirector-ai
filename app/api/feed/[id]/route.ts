import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import Project from '@/models/Project';
import Comment from '@/models/Comment';
import { serializeFeedItem } from '@/lib/serialize';
import { sponsorCreditsFromBreaks } from '@/lib/commercials';
import { commercialIdsFromBreaks, loadOwnedCommercialSpots } from '@/lib/commercial-spots';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: 'Film not found' }, { status: 404 });
  }
  try {
    await dbConnect();

    const item = await FeedItem.findByIdAndUpdate(
      id,
      {
        $inc: { impressionCount: 1, watchCount: 1 },
        $set: { lastWatchedAt: new Date() },
      },
      RETURN_AFTER
    );
    if (!item) return NextResponse.json({ error: 'Film not found' }, { status: 404 });

    const project = await Project.findById(item.projectId).select('userId title type shots characters format commercialBreaks scenes episodes');
    const recentComments = await Comment.find({ feedItemId: id, parentId: { $exists: false } })
      .sort({ createdAt: -1 })
      .limit(5);

    const breaks = project?.commercialBreaks;
    const commercials = await loadOwnedCommercialSpots(
      project?.userId || item.creatorId,
      commercialIdsFromBreaks(breaks)
    );

    return NextResponse.json({
      ...serializeFeedItem(item.toObject()),
      project: project ? {
        id: project._id.toString(),
        type: project.type,
        format: project.format || (project.type === 'sitcom' ? 'show' : 'movie'),
        shotCount: project.shots?.length ?? 0,
        clipCount: (project.shots || []).filter((s: { videoUrl?: string }) => s.videoUrl).length,
        previewClip: (project.shots || []).find((s: { videoUrl?: string }) => s.videoUrl)?.videoUrl,
        shots: project.shots || [],
      } : null,
      sponsors: sponsorCreditsFromBreaks(breaks, commercials),
      recentComments: recentComments.map((c) => ({
        id: c._id.toString(),
        username: c.username,
        content: c.content,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('GET /api/feed/[id]', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json({ ...dbUnavailablePayload('open this film'), id, degraded: true });
    }
    return NextResponse.json({ error: 'Could not open this film' }, { status: 500 });
  }
}
