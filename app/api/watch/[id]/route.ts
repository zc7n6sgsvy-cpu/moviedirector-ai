import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import Project from '@/models/Project';
import Commercial from '@/models/Commercial';
import { serializeFeedItem } from '@/lib/serialize';
import { buildWatchPlaylist, sponsorCreditsFromBreaks, type CommercialSpot } from '@/lib/commercials';
import { isValidObjectId } from '@/lib/ids';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: 'Film not found' }, { status: 404 });
  }

  try {
    await dbConnect();
    const item = await FeedItem.findByIdAndUpdate(
      id,
      { $inc: { impressionCount: 1, watchCount: 1 }, $set: { lastWatchedAt: new Date() } },
      { new: true }
    );
    if (!item) return NextResponse.json({ error: 'Film not found' }, { status: 404 });

    const project = await Project.findById(item.projectId).lean();
    const shots = ((project as { shots?: unknown[] } | null)?.shots || []) as Array<{
      id: string;
      number?: number;
      description?: string;
      duration?: number;
      videoUrl?: string;
      imageUrl?: string;
      sceneId?: string;
    }>;
    const breaks = (project as { commercialBreaks?: unknown } | null)?.commercialBreaks;
    const commercialIds = Array.isArray(breaks)
      ? [...new Set(breaks.map((b) => String((b as { commercialId?: string }).commercialId || '')).filter(Boolean))]
      : [];
    const commercialDocs = commercialIds.length
      ? await Commercial.find({ _id: { $in: commercialIds } }).lean()
      : [];
    const commercials: CommercialSpot[] = commercialDocs.map((doc) => ({
      id: String((doc as { _id: { toString: () => string } })._id),
      title: String((doc as { title?: string }).title || 'Sponsor spot'),
      sponsorName: String((doc as { sponsorName?: string }).sponsorName || 'Sponsor'),
      tagline: (doc as { tagline?: string }).tagline,
      ctaUrl: (doc as { ctaUrl?: string }).ctaUrl,
      durationSec: Number((doc as { durationSec?: number }).durationSec) || 15,
      videoUrl: String((doc as { videoUrl?: string }).videoUrl || ''),
      posterUrl: (doc as { posterUrl?: string }).posterUrl,
    }));

    return NextResponse.json({
      ...serializeFeedItem(item.toObject()),
      format: (project as { format?: string } | null)?.format || item.format || 'movie',
      projectType: (project as { type?: string } | null)?.type,
      logline: item.logline,
      shots,
      scenes: (project as { scenes?: unknown[] } | null)?.scenes || [],
      episodes: (project as { episodes?: unknown[] } | null)?.episodes || [],
      playlist: buildWatchPlaylist({
        title: item.title,
        shots,
        breaks,
        commercials,
      }),
      sponsors: sponsorCreditsFromBreaks(breaks, commercials),
    });
  } catch (err) {
    console.error('GET /api/watch/[id]', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json({ ...dbUnavailablePayload('open this screening'), id }, { status: 200 });
    }
    return NextResponse.json({ error: 'Could not open this screening' }, { status: 500 });
  }
}
