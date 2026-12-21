export type CommercialSlot = 'preroll' | 'midroll' | 'postroll';

export type CommercialBreak = {
  id: string;
  commercialId: string;
  slot: CommercialSlot;
  afterShotId?: string;
  afterSceneId?: string;
  enabled: boolean;
  order: number;
};

export type CommercialSpot = {
  id: string;
  title: string;
  sponsorName: string;
  tagline?: string;
  ctaUrl?: string;
  durationSec: number;
  videoUrl: string;
  posterUrl?: string;
};

export type ProgramClip = {
  id: string;
  kind: 'program' | 'commercial';
  title: string;
  videoUrl?: string;
  imageUrl?: string;
  durationSec: number;
  shotId?: string;
  sceneId?: string;
  commercial?: CommercialSpot;
  slot?: CommercialSlot;
};

export function normalizeBreaks(raw: unknown): CommercialBreak[] {
  if (!Array.isArray(raw)) return [];
  const breaks: CommercialBreak[] = [];
  raw.forEach((item, idx) => {
    const row = item as Partial<CommercialBreak>;
    if (!row?.commercialId) return;
    const slot: CommercialSlot =
      row.slot === 'preroll' || row.slot === 'postroll' || row.slot === 'midroll' ? row.slot : 'midroll';
    breaks.push({
      id: String(row.id || `break-${idx}`),
      commercialId: String(row.commercialId),
      slot,
      afterShotId: row.afterShotId ? String(row.afterShotId) : undefined,
      afterSceneId: row.afterSceneId ? String(row.afterSceneId) : undefined,
      enabled: row.enabled !== false,
      order: Number.isFinite(row.order) ? Number(row.order) : idx,
    });
  });
  return breaks.sort((a, b) => a.order - b.order);
}

function commercialsFor(
  breaks: CommercialBreak[],
  spots: Map<string, CommercialSpot>,
  slot: CommercialSlot,
  afterShotId?: string
): ProgramClip[] {
  const clips: ProgramClip[] = [];
  for (const b of breaks) {
    if (!b.enabled || b.slot !== slot) continue;
    if (slot === 'midroll' && (b.afterShotId || '') !== (afterShotId || '')) continue;
    const spot = spots.get(b.commercialId);
    if (!spot?.videoUrl) continue;
    clips.push({
      id: `ad-${b.id}`,
      kind: 'commercial',
      title: spot.title,
      videoUrl: spot.videoUrl,
      durationSec: spot.durationSec || 15,
      commercial: spot,
      slot,
    });
  }
  return clips;
}

export function buildWatchPlaylist(opts: {
  title: string;
  shots: Array<{
    id: string;
    number?: number;
    description?: string;
    duration?: number;
    videoUrl?: string;
    imageUrl?: string;
    sceneId?: string;
  }>;
  breaks?: unknown;
  commercials: CommercialSpot[];
}): ProgramClip[] {
  const spots = new Map(opts.commercials.map((c) => [c.id, c]));
  const breaks = normalizeBreaks(opts.breaks);
  const shots = [...(opts.shots || [])].sort((a, b) => (a.number || 0) - (b.number || 0));
  const playlist: ProgramClip[] = [];

  playlist.push(...commercialsFor(breaks, spots, 'preroll'));

  shots.forEach((shot, idx) => {
    playlist.push({
      id: `shot-${shot.id}`,
      kind: 'program',
      title: shot.description || `${opts.title} · Shot ${shot.number || idx + 1}`,
      videoUrl: shot.videoUrl,
      imageUrl: shot.imageUrl,
      durationSec: shot.duration || 8,
      shotId: shot.id,
      sceneId: shot.sceneId,
    });
    const isLast = idx === shots.length - 1;
    if (!isLast) {
      playlist.push(...commercialsFor(breaks, spots, 'midroll', shot.id));
    }
  });

  // Mid-rolls with no afterShotId land before post-roll, after the last program beat.
  playlist.push(...commercialsFor(breaks, spots, 'midroll', undefined).filter((clip) => {
    const br = breaks.find((b) => `ad-${b.id}` === clip.id);
    return !br?.afterShotId;
  }));

  playlist.push(...commercialsFor(breaks, spots, 'postroll'));
  return playlist.filter((clip) => clip.videoUrl || clip.imageUrl || clip.kind === 'commercial');
}

export function sponsorCreditsFromBreaks(
  breaks: unknown,
  commercials: CommercialSpot[]
): Array<{ name: string; tagline?: string; ctaUrl?: string }> {
  const spots = new Map(commercials.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const credits: Array<{ name: string; tagline?: string; ctaUrl?: string }> = [];
  for (const br of normalizeBreaks(breaks)) {
    if (!br.enabled) continue;
    const spot = spots.get(br.commercialId);
    if (!spot) continue;
    const key = spot.sponsorName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    credits.push({ name: spot.sponsorName, tagline: spot.tagline, ctaUrl: spot.ctaUrl });
  }
  return credits;
}
