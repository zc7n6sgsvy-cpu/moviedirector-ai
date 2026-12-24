/**
 * Season hierarchy helpers: Season -> Episode -> Scene -> Shot.
 *
 * Additive rollout and migration-free compatibility:
 * - `Project.seasons` is a new optional array. Existing documents simply have no
 *   seasons, and existing readers that only know `format`, `episodes`, and
 *   `scenes` keep working unchanged.
 * - `EpisodeBeat.seasonId` is optional. Episodes written before seasons existed
 *   have no seasonId and are treated as orphans until grouped.
 * - Nothing here writes to the database. `normalizeSeasonHierarchy` is a pure,
 *   non-destructive read-time view: for a 'show' that has episodes but no
 *   seasons it synthesizes a virtual "Season 1" that wraps orphan episodes,
 *   while episodes that already carry a seasonId keep that link untouched.
 *   Callers may persist the result later, but are never required to.
 * - Movies (format 'movie' or unset) never get a synthesized season.
 */

import type { EpisodeBeat, SceneBeat, SeasonBeat } from '@/lib/types';

export type { SeasonBeat };

export const SEASON_STATUSES = ['planning', 'in_production', 'locked', 'released'] as const;
export type SeasonStatus = (typeof SEASON_STATUSES)[number];

export const MAX_SEASONS = 50;
export const SYNTHESIZED_SEASON_ID = 'season-1';

type ShotRef = { id?: string };

export type SeasonHierarchyInput = {
  format?: 'movie' | 'show';
  seasons?: SeasonBeat[];
  episodes?: EpisodeBeat[];
  scenes?: SceneBeat[];
  shots?: Array<ShotRef>;
};

export type NormalizedSeasonHierarchy = {
  seasons: SeasonBeat[];
  episodes: EpisodeBeat[];
  scenes: SceneBeat[];
  orphanEpisodeIds: string[];
  orphanSceneIds: string[];
  /** True when Season 1 was synthesized for a legacy show without seasons. */
  synthesizedSeason: boolean;
};

export type SeasonSummaryRow = {
  seasonId: string;
  number: number;
  title: string;
  status?: SeasonStatus;
  episodeCount: number;
  sceneCount: number;
  shotCount: number;
  episodeIds: string[];
};

export type SeasonHierarchySummary = {
  seasons: number;
  episodes: number;
  scenes: number;
  shots: number;
  orphanEpisodes: number;
  orphanScenes: number;
  perSeason: SeasonSummaryRow[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function stringList(value: unknown, max = 500): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const s = cleanString(item, 120);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Sanitize an untrusted seasons array into well-formed SeasonBeat rows. */
export function sanitizeSeasons(raw: unknown): SeasonBeat[] {
  let input = raw;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(input)) return [];
  const out: SeasonBeat[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (out.length >= MAX_SEASONS) break;
    if (!isRecord(item)) continue;
    const fallbackNumber = out.length + 1;
    const n = Number(item.number);
    const number = Number.isInteger(n) && n > 0 ? n : fallbackNumber;
    const id = cleanString(item.id, 120) || `season-${number}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const season: SeasonBeat = {
      id,
      number,
      title: cleanString(item.title, 160) || `Season ${number}`,
    };
    const logline = cleanString(item.logline, 400);
    const arc = cleanString(item.arc, 1200);
    if (logline) season.logline = logline;
    if (arc) season.arc = arc;
    if (typeof item.status === 'string' && (SEASON_STATUSES as readonly string[]).includes(item.status)) {
      season.status = item.status as SeasonStatus;
    }
    const episodeIds = stringList(item.episodeIds);
    if (episodeIds) season.episodeIds = episodeIds;
    out.push(season);
  }
  return out;
}

function cloneEpisodes(episodes: EpisodeBeat[] | undefined): EpisodeBeat[] {
  return Array.isArray(episodes)
    ? episodes.filter(isRecord).map((ep) => ({ ...(ep as EpisodeBeat), ...(Array.isArray(ep.sceneIds) ? { sceneIds: [...(ep.sceneIds as string[])] } : {}) }))
    : [];
}

function cloneScenes(scenes: SceneBeat[] | undefined): SceneBeat[] {
  return Array.isArray(scenes)
    ? scenes.filter(isRecord).map((sc) => ({ ...(sc as SceneBeat), ...(Array.isArray(sc.shotIds) ? { shotIds: [...(sc.shotIds as string[])] } : {}) }))
    : [];
}

/**
 * Build a consistent Season -> Episode -> Scene view without mutating the input.
 * Episode.seasonId is authoritative; season.episodeIds is merged in as a secondary link.
 */
export function normalizeSeasonHierarchy(input: SeasonHierarchyInput): NormalizedSeasonHierarchy {
  const seasons = sanitizeSeasons(input.seasons).map((s) => ({ ...s, ...(s.episodeIds ? { episodeIds: [...s.episodeIds] } : {}) }));
  const episodes = cloneEpisodes(input.episodes);
  const scenes = cloneScenes(input.scenes);
  let synthesizedSeason = false;

  const isShow = input.format === 'show';
  if (isShow && seasons.length === 0 && episodes.length > 0) {
    const orphans = episodes.filter((ep) => !ep.seasonId);
    if (orphans.length > 0) {
      const usedIds = new Set(episodes.map((ep) => ep.id));
      let id = SYNTHESIZED_SEASON_ID;
      let suffix = 1;
      while (usedIds.has(id)) id = `${SYNTHESIZED_SEASON_ID}-${++suffix}`;
      seasons.push({ id, number: 1, title: 'Season 1', status: 'planning', episodeIds: [] });
      for (const ep of orphans) ep.seasonId = id;
      synthesizedSeason = true;
    }
  }

  const seasonIds = new Set(seasons.map((s) => s.id));
  // Secondary link: season.episodeIds -> episode.seasonId, only when the episode has no seasonId yet.
  for (const season of seasons) {
    for (const epId of season.episodeIds || []) {
      const ep = episodes.find((row) => row.id === epId);
      if (ep && !ep.seasonId) ep.seasonId = season.id;
    }
  }
  // Rebuild season.episodeIds from episode links, keeping listed ids that still exist.
  for (const season of seasons) {
    const linked = episodes.filter((ep) => ep.seasonId === season.id).map((ep) => ep.id);
    const listed = (season.episodeIds || []).filter((id) => linked.includes(id));
    season.episodeIds = [...listed, ...linked.filter((id) => !listed.includes(id))];
  }

  const episodeIds = new Set(episodes.map((ep) => ep.id));
  const orphanEpisodeIds = episodes.filter((ep) => !ep.seasonId || !seasonIds.has(ep.seasonId)).map((ep) => ep.id);
  const orphanSceneIds = scenes.filter((sc) => !sc.episodeId || !episodeIds.has(sc.episodeId)).map((sc) => sc.id);

  return { seasons, episodes, scenes, orphanEpisodeIds, orphanSceneIds, synthesizedSeason };
}

/** Create the next season after the existing ones (number = max + 1). */
export function createSeason(
  existing: SeasonBeat[],
  opts?: { title?: string; logline?: string; arc?: string }
): SeasonBeat {
  const list = sanitizeSeasons(existing);
  const number = list.reduce((max, s) => Math.max(max, s.number), 0) + 1;
  const ids = new Set(list.map((s) => s.id));
  let id = `season-${number}`;
  let suffix = 1;
  while (ids.has(id)) id = `season-${number}-${++suffix}`;
  const season: SeasonBeat = {
    id,
    number,
    title: cleanString(opts?.title, 160) || `Season ${number}`,
    status: 'planning',
    episodeIds: [],
  };
  const logline = cleanString(opts?.logline, 400);
  const arc = cleanString(opts?.arc, 1200);
  if (logline) season.logline = logline;
  if (arc) season.arc = arc;
  return season;
}

/**
 * Move an episode into a season. Returns new arrays; inputs are not mutated.
 * Unknown episode or season ids leave the hierarchy unchanged.
 */
export function assignEpisodeToSeason(
  seasons: SeasonBeat[],
  episodes: EpisodeBeat[],
  episodeId: string,
  seasonId: string
): { seasons: SeasonBeat[]; episodes: EpisodeBeat[] } {
  const nextSeasons = sanitizeSeasons(seasons).map((s) => ({ ...s, episodeIds: [...(s.episodeIds || [])] }));
  const nextEpisodes = cloneEpisodes(episodes);
  const episode = nextEpisodes.find((ep) => ep.id === episodeId);
  const season = nextSeasons.find((s) => s.id === seasonId);
  if (!episode || !season) return { seasons: nextSeasons, episodes: nextEpisodes };
  episode.seasonId = seasonId;
  for (const s of nextSeasons) {
    s.episodeIds = s.episodeIds.filter((id) => id !== episodeId);
    if (s.id === seasonId) s.episodeIds.push(episodeId);
  }
  return { seasons: nextSeasons, episodes: nextEpisodes };
}

function sceneEpisodeId(scene: SceneBeat, episodes: EpisodeBeat[]): string | undefined {
  if (scene.episodeId) return scene.episodeId;
  return episodes.find((ep) => ep.sceneIds?.includes(scene.id))?.id;
}

/** Count seasons, episodes, scenes, and shots, with a per-season breakdown. */
export function summarizeSeasonHierarchy(input: SeasonHierarchyInput): SeasonHierarchySummary {
  const normalized = normalizeSeasonHierarchy(input);
  const shots = Array.isArray(input.shots) ? input.shots : [];
  const shotIds = new Set(shots.map((s) => s?.id).filter((id): id is string => typeof id === 'string'));
  const scenesByEpisode = new Map<string, SceneBeat[]>();
  for (const scene of normalized.scenes) {
    const epId = sceneEpisodeId(scene, normalized.episodes);
    if (!epId) continue;
    const list = scenesByEpisode.get(epId) || [];
    list.push(scene);
    scenesByEpisode.set(epId, list);
  }
  const perSeason: SeasonSummaryRow[] = normalized.seasons.map((season) => {
    const eps = normalized.episodes.filter((ep) => ep.seasonId === season.id);
    const seasonScenes = eps.flatMap((ep) => scenesByEpisode.get(ep.id) || []);
    const seasonShots = new Set<string>();
    for (const scene of seasonScenes) for (const id of scene.shotIds || []) if (!shotIds.size || shotIds.has(id)) seasonShots.add(id);
    return {
      seasonId: season.id,
      number: season.number,
      title: season.title,
      ...(season.status ? { status: season.status } : {}),
      episodeCount: eps.length,
      sceneCount: seasonScenes.length,
      shotCount: seasonShots.size,
      episodeIds: eps.map((ep) => ep.id),
    };
  });
  return {
    seasons: normalized.seasons.length,
    episodes: normalized.episodes.length,
    scenes: normalized.scenes.length,
    shots: shots.length,
    orphanEpisodes: normalized.orphanEpisodeIds.length,
    orphanScenes: normalized.orphanSceneIds.length,
    perSeason,
  };
}
