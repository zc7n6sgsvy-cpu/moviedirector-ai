/**
 * 5-Season Private Lab — deterministic season roadmap from a script / premise / show bible.
 *
 * Every season is a PRIVATE editable draft owned by the caller. Tier unlock caps live in
 * PRIVATE_LAB_SEASON_LIMITS below: this is PROPOSED, read-only, non-billing configuration
 * awaiting owner approval. It does not read or change lib/plans.ts, Stripe, or credits.
 *
 * No LLM, no network, no paid calls.
 */

import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { SEASON_EPISODE_CAP, rotateSeasonEndingShapes, type EpisodeDraft } from '@/lib/script-draft';
import { ENDING_SHAPES, type EndingShape } from '@/lib/script-presets';
import { parseScript, producePackage, extractCast, type ProducePackageResult } from '@/lib/script-intake';

export const PRIVATE_LAB_MAX_SEASONS = 5;
export const PRIVATE_LAB_MAX_PLANS_PER_USER = 50;
export const LAB_TITLE_MAX = 120;
export const LAB_ARC_MAX = 2000;
export const LAB_NOTE_MAX = 2000;
export const LAB_SOURCE_MAX = 250_000;

export type LabTier = 'free' | 'creator' | 'pro' | 'studio';
export const LAB_TIERS: LabTier[] = ['free', 'creator', 'pro', 'studio'];

/**
 * PROPOSED tier unlock caps for the Private Lab. Non-billing config, awaiting approval.
 * The free tier gets 0 unlocked seasons plus a 1-season read-only preview teaser (locked: true).
 */
export const PRIVATE_LAB_SEASON_LIMITS: Readonly<Record<LabTier, number>> = Object.freeze({
  free: 0,
  creator: 1,
  pro: 3,
  studio: 5,
});

export const PRIVATE_LAB_LIMITS_STATUS = 'proposed_awaiting_approval' as const;

export function normalizeLabTier(value: unknown): LabTier {
  return typeof value === 'string' && (LAB_TIERS as string[]).includes(value) ? (value as LabTier) : 'free';
}

export type LabEpisode = {
  number: number;
  title: string;
  premise: string;
  cliffhangerHook: string;
  endingShape: EndingShape;
  sceneCount: number;
  estimatedRuntimeSec: number;
  note?: string;
};

export type LabSeason = {
  seasonNumber: number;
  title: string;
  seasonArc: string;
  visibility: 'private';
  status: 'draft';
  savedToLab: boolean;
  locked: boolean;
  previewOnly: boolean;
  episodes: LabEpisode[];
  episodeCount: number;
  estimatedRuntimeSec: number;
};

export type LabAccess = {
  tier: LabTier;
  unlockedSeasonCount: number;
  limits: Record<LabTier, number>;
  limitsStatus: typeof PRIVATE_LAB_LIMITS_STATUS;
  upgradeHint: string | null;
};

export type PrivateLabPlan = {
  title: string;
  requestedSeasons: number;
  episodesPerSeason: number;
  sourceKind: 'script' | 'premise' | 'show_bible';
  seasons: LabSeason[];
  unlockedSeasons: number[];
  lockedSeasons: number[];
  access: LabAccess;
  visibility: 'private';
  status: 'draft';
  savedToLab: boolean;
  dispatched: false;
  dryRun: true;
  charged: false;
  creditsCharged: 0;
};

export type LabSource = {
  script?: string;
  premise?: string;
  showBible?: string;
  title?: string;
};

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max);
}

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const SEASON_MOVES = [
  'introduces the world and the central want',
  'widens the conflict and tests every alliance',
  'forces a reversal that changes who holds power',
  'raises the cost of winning and splits the group',
  'brings every thread to a final reckoning',
];

const EPISODE_TITLES = [
  'The Setup', 'First Fracture', 'Wrong Turn', 'The Offer', 'Pressure Point', 'Crossed Lines',
  'The Reveal', 'Fallout', 'Last Stand', 'Breaking Point', 'The Reckoning', 'New Normal',
];

const HOOKS: Record<EndingShape, string> = {
  revelation: 'A hidden truth surfaces in the final beat and reorders what everyone believed.',
  reversal: 'The winner of the episode turns out to have lost something bigger.',
  deadline: 'A clock starts that the characters cannot stop before the next episode.',
  intrusion: 'An unexpected arrival interrupts the resolution and changes the plan.',
  payoff: 'An earlier setup pays off, and the payoff opens a new question.',
  cta: 'The episode closes by inviting the audience to pick a side before the next one.',
  button: 'A short comic or emotional button lands, hinting the conflict is not over.',
  tag: 'A tag scene after the ending shows a consequence nobody in the story saw.',
};

export type PlanLabInput = LabSource & {
  requestedSeasons?: unknown;
  episodesPerSeason?: unknown;
  tier?: unknown;
  savedToLab?: boolean;
};

export type PlanLabError = { ok: false; error: string; status: number };

export function planPrivateLabSeasons(input: PlanLabInput): PrivateLabPlan | PlanLabError {
  const script = typeof input.script === 'string' ? input.script : '';
  const premise = typeof input.premise === 'string' ? input.premise : '';
  const showBible = typeof input.showBible === 'string' ? input.showBible : '';
  if (script.length > LAB_SOURCE_MAX || premise.length > LAB_SOURCE_MAX || showBible.length > LAB_SOURCE_MAX) {
    return { ok: false, error: 'source exceeds ' + LAB_SOURCE_MAX + ' characters', status: 413 };
  }
  const source = script.trim() || showBible.trim() || premise.trim();
  if (!source) return { ok: false, error: 'Provide script, premise, or showBible text', status: 400 };
  const sourceKind: PrivateLabPlan['sourceKind'] = script.trim() ? 'script' : showBible.trim() ? 'show_bible' : 'premise';

  let requested = 5;
  if (input.requestedSeasons !== undefined && input.requestedSeasons !== null && input.requestedSeasons !== '') {
    const n = Number(input.requestedSeasons);
    if (!Number.isInteger(n) || n < 1 || n > PRIVATE_LAB_MAX_SEASONS) {
      return { ok: false, error: 'requestedSeasons must be an integer from 1 to ' + PRIVATE_LAB_MAX_SEASONS, status: 400 };
    }
    requested = n;
  }
  let episodesPerSeason = 6;
  if (input.episodesPerSeason !== undefined && input.episodesPerSeason !== null && input.episodesPerSeason !== '') {
    const n = Number(input.episodesPerSeason);
    if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'episodesPerSeason must be a positive integer', status: 400 };
    episodesPerSeason = Math.min(SEASON_EPISODE_CAP, n);
  }

  const tier = normalizeLabTier(input.tier);
  const parsed = parseScript(source);
  const pkg: ProducePackageResult = producePackage(parsed);
  const cast = extractCast(parsed).slice(0, 3).map((c) => titleCase(c.name));
  const lead = cast[0] || 'the lead';
  const foil = cast[1] || 'a rival';
  const location = pkg.locations[0]?.name ? titleCase(pkg.locations[0].name) : 'the main setting';
  const title =
    clip(input.title, LAB_TITLE_MAX) ||
    clip(parsed.title, LAB_TITLE_MAX) ||
    (sourceKind === 'premise' ? clip(premise, 60) : 'Untitled Private Lab Series');
  const premiseLine = clip(premise, 300) || clip(source.split(/\n+/).find((l) => l.trim().length > 20) || source, 200);
  const episodeMarkers = Math.max(1, parsed.episodeMarkers.length || 1);
  const baseScenes = pkg.scenes.length ? Math.max(3, Math.min(12, Math.round(pkg.scenes.length / episodeMarkers))) : 6;
  const baseRuntime = pkg.scenes.length ? Math.max(300, Math.round(pkg.totals.estimatedRuntimeSec / episodeMarkers)) : 660;
  const seed = hashString(source);

  const unlockedCount = PRIVATE_LAB_SEASON_LIMITS[tier];
  const saved = input.savedToLab === true;
  const seasons: LabSeason[] = [];

  for (let s = 1; s <= requested; s++) {
    const drafts: EpisodeDraft[] = Array.from({ length: episodesPerSeason }, (_, i) => ({ number: i + 1, title: '' }));
    const rotation = ENDING_SHAPES.map((_, i, arr) => arr[(i + s + (seed % arr.length)) % arr.length]);
    const rotated = rotateSeasonEndingShapes(drafts, rotation);
    const episodes: LabEpisode[] = rotated.map((d, i) => {
      const shape = d.endingShape || ENDING_SHAPES[i % ENDING_SHAPES.length];
      const isFinale = i === episodesPerSeason - 1;
      const sceneCount = Math.max(3, Math.min(14, baseScenes + ((i + s) % 3) - 1));
      return {
        number: i + 1,
        title: 'S' + s + 'E' + (i + 1) + ' · ' + (isFinale ? 'Season Finale: ' : '') + EPISODE_TITLES[(i + s - 1) % EPISODE_TITLES.length],
        premise:
          lead + ' faces ' + (i % 2 === 0 ? foil : 'a new complication') + ' in ' + location + ' as season ' + s + ' ' + SEASON_MOVES[s - 1] + '.',
        cliffhangerHook: isFinale && s < requested ? 'Season ' + s + ' finale hook into season ' + (s + 1) + ': ' + HOOKS[shape] : HOOKS[shape],
        endingShape: shape,
        sceneCount,
        estimatedRuntimeSec: Math.round(baseRuntime * (0.9 + ((i + s) % 3) * 0.05)),
      };
    });
    const unlocked = s <= unlockedCount;
    const previewOnly = !unlocked && tier === 'free' && s === 1;
    seasons.push({
      seasonNumber: s,
      title: title + ' — Season ' + s,
      seasonArc: 'Season ' + s + ' ' + SEASON_MOVES[s - 1] + '. Premise: ' + premiseLine,
      visibility: 'private',
      status: 'draft',
      savedToLab: saved,
      locked: !unlocked,
      previewOnly,
      episodes,
      episodeCount: episodes.length,
      estimatedRuntimeSec: episodes.reduce((a, e) => a + e.estimatedRuntimeSec, 0),
    });
  }

  const unlockedSeasons = seasons.filter((s) => !s.locked).map((s) => s.seasonNumber);
  const lockedSeasons = seasons.filter((s) => s.locked).map((s) => s.seasonNumber);
  let upgradeHint: string | null = null;
  if (lockedSeasons.length) {
    const covering = LAB_TIERS.find((t) => PRIVATE_LAB_SEASON_LIMITS[t] > unlockedCount && PRIVATE_LAB_SEASON_LIMITS[t] >= requested);
    const nextTier = tier === 'free' ? LAB_TIERS.find((t) => PRIVATE_LAB_SEASON_LIMITS[t] > unlockedCount) : covering || LAB_TIERS.find((t) => PRIVATE_LAB_SEASON_LIMITS[t] > unlockedCount);
    upgradeHint =
      tier === 'free'
        ? 'Season 1 is shown as a locked read-only preview. Unlocking Private Lab seasons is a proposed paid feature awaiting approval' +
          (nextTier ? ' (proposed tier: ' + nextTier + ').' : '.')
        : 'Your ' + tier + ' tier is proposed to unlock ' + unlockedCount + ' Private Lab season' + (unlockedCount === 1 ? '' : 's') + '. ' +
          lockedSeasons.length + ' season' + (lockedSeasons.length === 1 ? ' is' : 's are') + ' locked' +
          (nextTier ? '; the proposed ' + nextTier + ' tier unlocks up to ' + PRIVATE_LAB_SEASON_LIMITS[nextTier] + '.' : '.');
  }

  return {
    title,
    requestedSeasons: requested,
    episodesPerSeason,
    sourceKind,
    seasons,
    unlockedSeasons,
    lockedSeasons,
    access: {
      tier,
      unlockedSeasonCount: unlockedCount,
      limits: { ...PRIVATE_LAB_SEASON_LIMITS },
      limitsStatus: PRIVATE_LAB_LIMITS_STATUS,
      upgradeHint,
    },
    visibility: 'private',
    status: 'draft',
    savedToLab: saved,
    dispatched: false,
    dryRun: true,
    charged: false,
    creditsCharged: 0,
  };
}

// ---------------------------------------------------------------------------
// Persistence (owner-scoped, private)
// ---------------------------------------------------------------------------

export interface ILabPlan extends Document {
  userId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId | null;
  title: string;
  requestedSeasons: number;
  episodesPerSeason: number;
  sourceKind: string;
  seasons: LabSeason[];
  visibility: 'private';
  status: 'draft';
  createdAt: Date;
  updatedAt: Date;
}

const LabPlanSchema = new Schema<ILabPlan>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
    title: { type: String, required: true, maxlength: LAB_TITLE_MAX },
    requestedSeasons: { type: Number, required: true, min: 1, max: PRIVATE_LAB_MAX_SEASONS },
    episodesPerSeason: { type: Number, required: true, min: 1, max: SEASON_EPISODE_CAP },
    sourceKind: { type: String, default: 'script' },
    seasons: { type: Schema.Types.Mixed, default: [] },
    visibility: { type: String, enum: ['private'], default: 'private' },
    status: { type: String, enum: ['draft'], default: 'draft' },
  },
  { timestamps: true }
);
LabPlanSchema.index({ userId: 1, updatedAt: -1 });

export const LabPlan: Model<ILabPlan> =
  (mongoose.models.LabPlan as Model<ILabPlan>) || mongoose.model<ILabPlan>('LabPlan', LabPlanSchema);

export function serializeLabPlan(doc: ILabPlan) {
  return {
    id: String(doc._id),
    projectId: doc.projectId ? String(doc.projectId) : null,
    title: doc.title,
    requestedSeasons: doc.requestedSeasons,
    episodesPerSeason: doc.episodesPerSeason,
    sourceKind: doc.sourceKind,
    seasons: doc.seasons,
    visibility: 'private' as const,
    status: 'draft' as const,
    savedToLab: true,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export type LabEditInput = {
  seasonNumber?: unknown;
  title?: unknown;
  seasonArc?: unknown;
  episodeNumber?: unknown;
  episodeNote?: unknown;
  episodeTitle?: unknown;
};

export function applyLabSeasonEdit(seasons: LabSeason[], edit: LabEditInput): { ok: true; seasons: LabSeason[] } | PlanLabError {
  const seasonNumber = Number(edit.seasonNumber);
  if (!Number.isInteger(seasonNumber)) return { ok: false, error: 'seasonNumber is required', status: 400 };
  const idx = seasons.findIndex((s) => s.seasonNumber === seasonNumber);
  if (idx < 0) return { ok: false, error: 'Season not found', status: 404 };
  const next = seasons.map((s) => ({ ...s, episodes: s.episodes.map((e) => ({ ...e })) }));
  const season = next[idx];
  let changed = false;
  if (edit.title !== undefined) {
    const t = clip(edit.title, LAB_TITLE_MAX);
    if (!t) return { ok: false, error: 'title cannot be empty', status: 400 };
    season.title = t;
    changed = true;
  }
  if (edit.seasonArc !== undefined) {
    season.seasonArc = clip(edit.seasonArc, LAB_ARC_MAX);
    changed = true;
  }
  if (edit.episodeNumber !== undefined || edit.episodeNote !== undefined || edit.episodeTitle !== undefined) {
    const epNum = Number(edit.episodeNumber);
    const ep = season.episodes.find((e) => e.number === epNum);
    if (!ep) return { ok: false, error: 'Episode not found', status: 404 };
    if (edit.episodeNote !== undefined) {
      ep.note = clip(edit.episodeNote, LAB_NOTE_MAX);
      changed = true;
    }
    if (edit.episodeTitle !== undefined) {
      const t = clip(edit.episodeTitle, LAB_TITLE_MAX);
      if (!t) return { ok: false, error: 'episodeTitle cannot be empty', status: 400 };
      ep.title = t;
      changed = true;
    }
  }
  if (!changed) return { ok: false, error: 'Nothing to update', status: 400 };
  return { ok: true, seasons: next };
}
