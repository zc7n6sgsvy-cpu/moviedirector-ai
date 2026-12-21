import Commercial from '@/models/Commercial';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import type { CommercialSpot } from '@/lib/commercials';
import mongoose from 'mongoose';

export async function loadOwnedCommercialSpots(
  ownerId: unknown,
  commercialIds: string[]
): Promise<CommercialSpot[]> {
  const ids = commercialIds.filter((id) => mongoose.isValidObjectId(id));
  if (!ids.length || !ownerId) return [];

  const docs = await Commercial.find({
    _id: { $in: ids },
    userId: ownerId,
  }).lean();

  return docs.map((doc) => ({
    id: String((doc as { _id: { toString: () => string } })._id),
    title: String((doc as { title?: string }).title || 'Sponsor spot'),
    sponsorName: String((doc as { sponsorName?: string }).sponsorName || 'Sponsor'),
    tagline: (doc as { tagline?: string }).tagline,
    ctaUrl: sanitizeHttpsUrl((doc as { ctaUrl?: string }).ctaUrl, 400),
    durationSec: Number((doc as { durationSec?: number }).durationSec) || 15,
    videoUrl: sanitizeHttpsUrl((doc as { videoUrl?: string }).videoUrl, 2000) || '',
    posterUrl: sanitizeHttpsUrl((doc as { posterUrl?: string }).posterUrl, 2000),
  }));
}

export function commercialIdsFromBreaks(breaks: unknown): string[] {
  if (!Array.isArray(breaks)) return [];
  return [
    ...new Set(
      breaks
        .map((b) => String((b as { commercialId?: string }).commercialId || ''))
        .filter(Boolean)
    ),
  ];
}
