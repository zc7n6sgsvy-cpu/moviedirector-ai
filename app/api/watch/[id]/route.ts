import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import FeedItem from '@/models/FeedItem';
import Project from '@/models/Project';
import User from '@/models/User';
import { normalizeBrandWatermark } from '@/lib/brand-watermark';
import { serializeFeedItem } from '@/lib/serialize';
import { buildWatchPlaylist, sponsorCreditsFromBreaks } from '@/lib/commercials';
import { commercialIdsFromBreaks, loadOwnedCommercialSpots } from '@/lib/commercial-spots';
import { isValidObjectId } from '@/lib/ids';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';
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
      { $inc: { impressionCount: 1, watchCount: 1 }, $set: { lastWatchedAt: new Date() } },
      RETURN_AFTER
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
    const commercials = await loadOwnedCommercialSpots(
      (project as { userId?: unknown } | null)?.userId || item.creatorId,
      commercialIdsFromBreaks(breaks)
    );
    const creator = await User.findById(item.creatorId).select('brandWatermark');
    const brandWatermark = normalizeBrandWatermark(creator?.brandWatermark);

    return NextResponse.json({
      ...serializeFeedItem(item.toObject()),
      format: (project as { format?: string } | null)?.format || item.format || 'movie',
      projectType: (project as { type?: string } | null)?.type,
      logline: item.logline,
      shots,
      scenes: (project as { scenes?: unknown[] } | null)?.scenes || [],
      episodes: (project as { episodes?: unknown[] } | null)?.episodes || [],
      masterEpisodeUrl: ((project as { masterRenders?: Array<{ url?: string; episodeId?: string }> } | null)?.masterRenders || [])
        .map((row) => row.url)
        .find(Boolean) || null,
      masterRenders: (project as { masterRenders?: unknown[] } | null)?.masterRenders || [],
      aspectRatio: ((project as { generationSettings?: { aspectRatio?: string } } | null)?.generationSettings?.aspectRatio) || '16:9',
      brandWatermark,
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
