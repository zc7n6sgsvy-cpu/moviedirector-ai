import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import Project from '@/models/Project';
import Comment from '@/models/Comment';
import Commercial from '@/models/Commercial';
import { serializeFeedItem } from '@/lib/serialize';
import { sponsorCreditsFromBreaks, type CommercialSpot } from '@/lib/commercials';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await dbConnect();

    const item = await FeedItem.findByIdAndUpdate(
      id,
      {
        $inc: { impressionCount: 1, watchCount: 1 },
        $set: { lastWatchedAt: new Date() },
      },
      { new: true }
    );
    if (!item) return NextResponse.json({ error: 'Film not found' }, { status: 404 });

    const project = await Project.findById(item.projectId).select('title type shots characters format commercialBreaks scenes episodes');
    const recentComments = await Comment.find({ feedItemId: id, parentId: { $exists: false } })
      .sort({ createdAt: -1 })
      .limit(5);

    const breaks = project?.commercialBreaks;
    const commercialIds = Array.isArray(breaks)
      ? [...new Set(breaks.map((b) => String((b as { commercialId?: string }).commercialId || '')).filter(Boolean))]
      : [];
    const commercialDocs = commercialIds.length ? await Commercial.find({ _id: { $in: commercialIds } }).lean() : [];
    const commercials: CommercialSpot[] = commercialDocs.map((doc) => ({
      id: String((doc as { _id: { toString: () => string } })._id),
      title: String((doc as { title?: string }).title || 'Sponsor spot'),
      sponsorName: String((doc as { sponsorName?: string }).sponsorName || 'Sponsor'),
      tagline: (doc as { tagline?: string }).tagline,
      ctaUrl: (doc as { ctaUrl?: string }).ctaUrl,
      durationSec: Number((doc as { durationSec?: number }).durationSec) || 15,
      videoUrl: String((doc as { videoUrl?: string }).videoUrl || ''),
    }));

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
