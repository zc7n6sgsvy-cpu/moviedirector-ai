/**
 * Universe Builder — a private, persistent, editable world for a creator.
 *
 * Characters, locations, props, rules and timelines live as structured assets. Each asset
 * can be locked so it becomes the canonical reference that new scenes and episodes inherit.
 * Ingesting new script pages only adds new assets or updates unlocked drafts: locked
 * canonical assets are never overwritten or deleted by ingest.
 *
 * Deterministic: no LLM, no network, no paid calls. Every generated package is a dry run
 * (dispatched: false, dryRun: true, creditsCharged: 0).
 *
 * UNIVERSE_LIMITS is PROPOSED, read-only, non-billing configuration awaiting owner approval.
 * It does not read or change lib/plans.ts, Stripe, or credits.
 */

import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { parseScript, producePackage, type ProducePackageResult } from '@/lib/script-intake';
import { characterMemoryBlock } from '@/lib/character-memory';
import {
  CHARACTER_REFERENCE_SHEET_RULES,
  lockedCastSideDetailsRestatement,
} from '@/lib/character-sheet-rules';
import { MAX_CONTINUITY_REFS } from '@/lib/continuity-refs';
import { scanBridgePair } from '@/lib/bridge-scanner';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import {
  TRAINING_SCHEMA_VERSION,
  sanitizeTrainingValue,
  sessionHashForUser,
  type TrainingEventRecord,
} from '@/lib/training-data';
import type { Character, EnvironmentLocation, Project, Shot } from '@/lib/types';
import {
  PRIVATE_LAB_SEASON_LIMITS,
  planPrivateLabSeasons,
  type LabTier,
  type PrivateLabPlan,
} from '@/lib/private-lab';

export const UNIVERSE_CATEGORIES = ['character', 'location', 'prop', 'rule', 'timeline'] as const;
export type UniverseCategory = (typeof UNIVERSE_CATEGORIES)[number];

export const UNIVERSE_SOURCE_TYPES = ['script', 'premise', 'freeform', 'project'] as const;
export type UniverseSourceType = (typeof UNIVERSE_SOURCE_TYPES)[number];

export const UNIVERSE_TITLE_MAX = 120;
export const UNIVERSE_NAME_MAX = 120;
export const UNIVERSE_SUMMARY_MAX = 2000;
export const UNIVERSE_SOURCE_MAX = 250_000;
export const UNIVERSE_CONSTRAINT_MAX = 300;
export const UNIVERSE_CONSTRAINTS_MAX = 20;
export const UNIVERSE_REFERENCE_CLIPS_MAX = 12;
export const UNIVERSE_EXTRACT_MAX_PER_CATEGORY = 40;

export type UniverseTier = LabTier;
export const UNIVERSE_TIERS: UniverseTier[] = ['free', 'creator', 'pro', 'studio'];

/**
 * PROPOSED Universe Builder tier caps. Non-billing config, awaiting approval.
 */
export const UNIVERSE_LIMITS: Readonly<Record<UniverseTier, { maxUniverses: number; maxAssets: number }>> = Object.freeze({
  free: Object.freeze({ maxUniverses: 1, maxAssets: 25 }),
  creator: Object.freeze({ maxUniverses: 3, maxAssets: 75 }),
  pro: Object.freeze({ maxUniverses: 10, maxAssets: 250 }),
  studio: Object.freeze({ maxUniverses: 50, maxAssets: 1000 }),
});

export const UNIVERSE_LIMITS_STATUS = 'proposed_awaiting_approval' as const;

/**
 * High-agency note: Universe Lock and the native studio tools work on every tier without an
 * outside AI. Proposed caps only scale how many universes and assets can be saved.
 */
export const UNIVERSE_TIER_NOTE =
  'Universe Lock, script intake, Private Lab planning, and the Smart Editor Quality Report work natively on every tier without needing an outside AI. ' +
  'Proposed tier caps only scale saved universe and asset volume and are awaiting approval.';

export function normalizeUniverseTier(value: unknown): UniverseTier {
  return typeof value === 'string' && (UNIVERSE_TIERS as string[]).includes(value) ? (value as UniverseTier) : 'free';
}

export function isUniverseCategory(value: unknown): value is UniverseCategory {
  return typeof value === 'string' && (UNIVERSE_CATEGORIES as readonly string[]).includes(value);
}

export function isUniverseSourceType(value: unknown): value is UniverseSourceType {
  return typeof value === 'string' && (UNIVERSE_SOURCE_TYPES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export type UniverseReferenceClip = {
  clipId?: string;
  url: string;
  note?: string;
  promotedAt: string;
};

export type UniverseVisualAnchor = {
  description: string;
  /** Only a creator-supplied https URL. Never invented by the system. */
  imageUrl: string | null;
  placeholder: boolean;
};

export type UniverseAsset = {
  id: string;
  category: UniverseCategory;
  name: string;
  summary: string;
  visualAnchor: UniverseVisualAnchor;
  bankRefId?: string;
  locked: boolean;
  canonicalVersion: number;
  referenceClips: UniverseReferenceClip[];
  constraints: string[];
  isPocketDimension?: boolean;
  updatedAt: string;
};

export type UniverseData = {
  id?: string;
  title: string;
  sourceType: UniverseSourceType;
  sourceText: string;
  projectId?: string | null;
  assets: UniverseAsset[];
  allowTrainingLog: boolean;
  visibility: 'private';
  status: 'draft';
};

export type UniverseError = { ok: false; error: string; status: number };

const DRY_RUN = { dispatched: false as const, dryRun: true as const, creditsCharged: 0 as const, charged: false as const };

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

function nameKey(category: UniverseCategory, name: string): string {
  return category + ':' + name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function slug(category: UniverseCategory, name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'asset';
  return category + '-' + s;
}

function uniqueAssetId(assets: UniverseAsset[], category: UniverseCategory, name: string): string {
  const base = slug(category, name);
  const ids = new Set(assets.map((a) => a.id));
  if (!ids.has(base)) return base;
  let n = 2;
  while (ids.has(base + '-' + n)) n += 1;
  return base + '-' + n;
}

function nowIso(): string {
  return new Date().toISOString();
}

function cleanConstraints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const c = clip(item, UNIVERSE_CONSTRAINT_MAX);
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
    if (out.length >= UNIVERSE_CONSTRAINTS_MAX) break;
  }
  return out;
}

function cleanBankRef(value: unknown): string | undefined {
  const v = clip(value, 64);
  return /^[a-f0-9]{24}$/i.test(v) ? v : undefined;
}

function anchorFor(category: UniverseCategory, name: string, description?: string, imageUrl?: unknown): UniverseVisualAnchor {
  const url = sanitizeHttpsUrl(imageUrl, 2000) ?? null;
  const desc =
    clip(description, UNIVERSE_SUMMARY_MAX) ||
    'Placeholder visual anchor for ' + category + ' "' + name + '". Add a reference image or promote a generated clip.';
  return { description: desc, imageUrl: url, placeholder: !url };
}

function makeAsset(
  assets: UniverseAsset[],
  input: {
    category: UniverseCategory;
    name: string;
    summary?: string;
    constraints?: string[];
    bankRefId?: string;
    anchorDescription?: string;
    anchorImageUrl?: unknown;
    isPocketDimension?: boolean;
    locked?: boolean;
  }
): UniverseAsset {
  const asset: UniverseAsset = {
    id: uniqueAssetId(assets, input.category, input.name),
    category: input.category,
    name: input.name,
    summary: clip(input.summary, UNIVERSE_SUMMARY_MAX),
    visualAnchor: anchorFor(input.category, input.name, input.anchorDescription, input.anchorImageUrl),
    locked: input.locked === true,
    canonicalVersion: 1,
    referenceClips: [],
    constraints: cleanConstraints(input.constraints),
    updatedAt: nowIso(),
  };
  if (input.bankRefId) asset.bankRefId = input.bankRefId;
  if ((input.category === 'timeline' || input.category === 'rule') && input.isPocketDimension === true) asset.isPocketDimension = true;
  return asset;
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

const PROSE_LOCATION_RE =
  /\b(?:in|at|inside|within|near|across|through|beneath|above|under)\s+(?:the\s+|a\s+|an\s+)?((?:[A-Z][\w'-]+(?:\s+(?:of|the)\s+|\s+)){0,3}[A-Z][\w'-]*(?:\s+[A-Z][\w'-]+){0,2})/g;
const PROSE_NAME_RE = /\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\b/g;
const PROSE_STOP = new Set([
  'The', 'A', 'An', 'In', 'At', 'On', 'When', 'Then', 'But', 'And', 'She', 'He', 'They', 'It', 'Her', 'His', 'Their', 'After',
  'Before', 'Meanwhile', 'Later', 'Suddenly', 'One', 'Every', 'Each', 'This', 'That', 'There', 'Here', 'Now', 'As', 'If', 'While',
  'With', 'From', 'Into', 'For', 'To', 'Of', 'By', 'So', 'Yet', 'Or', 'Nor', 'Once', 'Until', 'Because', 'Though', 'Although',
  'Title', 'Episode', 'Scene', 'Int', 'Ext', 'Day', 'Night', 'Fade', 'Cut', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
  'Saturday', 'Sunday', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December', 'Earth',
]);

const RULE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(magic|spell|sorcer\w*|witch\w*|wizard\w*|enchant\w*|curse\w*)\b/i, label: 'Magic system' },
  { re: /\b(technology|machine\w*|robot\w*|android\w*|\bai\b|computer\w*|cyber\w*|hologram\w*)\b/i, label: 'Technology' },
  { re: /\b(time travel|timeline|parallel|alternate (?:universe|reality|timeline)|multiverse|portal\w*|dimension\w*)\b/i, label: 'Time and dimensions' },
  { re: /\b(rule|law|laws|forbidden|must never|cannot|can never|taboo)\b/i, label: 'World rules' },
  { re: /\b(gravity|physics|atmosphere|orbit)\b/i, label: 'Physics' },
];

export type ExtractedAssetSeed = {
  category: UniverseCategory;
  name: string;
  summary: string;
  constraints: string[];
  bankRefId?: string;
  anchorDescription?: string;
  anchorImageUrl?: string;
  isPocketDimension?: boolean;
};

export type ProjectSnapshot = {
  title?: string;
  script?: string;
  logline?: string;
  concept?: string;
  synopsis?: string;
  characters?: unknown[];
  environments?: unknown[];
  props?: unknown[];
};

function proseLocations(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PROSE_LOCATION_RE)) {
    const name = m[1].trim().replace(/\s+/g, ' ');
    if (!name || PROSE_STOP.has(name.split(' ')[0])) continue;
    if (!out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY);
}

function proseCharacters(text: string, exclude: Set<string>): string[] {
  const counts = new Map<string, number>();
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const words = sentence.trim().split(/\s+/);
    words.forEach((w, idx) => {
      const clean = w.replace(/[^A-Za-z'-]/g, '');
      // Sentence-initial names count only when clearly a subject: "Mara and Jonah ...", or the name recurs mid-sentence elsewhere.
      if (idx === 0 && !(words[1] === 'and' && /^[A-Z][a-z]/.test(words[2] || '')) && !(clean && new RegExp('\s' + clean + '\b').test(text))) return;
      if (!clean || !/^[A-Z][a-z]{2,}$/.test(clean) || PROSE_STOP.has(clean)) return;
      if (exclude.has(clean.toLowerCase())) return;
      counts.set(clean, (counts.get(clean) || 0) + 1);
    });
  }
  void PROSE_NAME_RE;
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([n]) => n);
}

function sentenceWith(text: string, term: string): string {
  const lower = term.toLowerCase();
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (s.toLowerCase().includes(lower)) return clip(s, 400);
  }
  return '';
}

function snapshotSeeds(snapshot: ProjectSnapshot | undefined): ExtractedAssetSeed[] {
  if (!snapshot) return [];
  const seeds: ExtractedAssetSeed[] = [];
  const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  for (const raw of (snapshot.characters || []).slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    const c = rec(raw);
    const name = c ? clip(c.name, UNIVERSE_NAME_MAX) : '';
    if (!c || !name) continue;
    const constraints = [
      clip(c.wardrobe, UNIVERSE_CONSTRAINT_MAX) ? 'Wardrobe: ' + clip(c.wardrobe, UNIVERSE_CONSTRAINT_MAX - 10) : '',
      clip(c.faceNotes, UNIVERSE_CONSTRAINT_MAX) ? 'Face: ' + clip(c.faceNotes, UNIVERSE_CONSTRAINT_MAX - 6) : '',
      ...(Array.isArray(c.memoryFacts) ? c.memoryFacts.map((f) => clip(f, UNIVERSE_CONSTRAINT_MAX)) : []),
    ].filter(Boolean);
    seeds.push({
      category: 'character',
      name,
      summary: [clip(c.role, 80), clip(c.description, UNIVERSE_SUMMARY_MAX)].filter(Boolean).join(' — '),
      constraints,
      anchorDescription: clip(c.description, UNIVERSE_SUMMARY_MAX) || undefined,
      anchorImageUrl: typeof c.referenceImageUrl === 'string' ? c.referenceImageUrl : undefined,
    });
  }
  for (const raw of (snapshot.environments || []).slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    const e = rec(raw);
    const name = e ? clip(e.name, UNIVERSE_NAME_MAX) : '';
    if (!e || !name) continue;
    seeds.push({
      category: 'location',
      name,
      summary: [clip(e.placeType, 80), clip(e.description, UNIVERSE_SUMMARY_MAX)].filter(Boolean).join(' — '),
      constraints: [clip(e.lighting, UNIVERSE_CONSTRAINT_MAX) ? 'Lighting: ' + clip(e.lighting, UNIVERSE_CONSTRAINT_MAX - 10) : '', clip(e.architecture, UNIVERSE_CONSTRAINT_MAX) ? 'Architecture: ' + clip(e.architecture, UNIVERSE_CONSTRAINT_MAX - 14) : ''].filter(Boolean),
      anchorDescription: clip(e.description, UNIVERSE_SUMMARY_MAX) || undefined,
      anchorImageUrl: typeof e.referenceImageUrl === 'string' ? e.referenceImageUrl : undefined,
    });
  }
  for (const raw of (snapshot.props || []).slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    const p = rec(raw);
    const name = p ? clip(p.name, UNIVERSE_NAME_MAX) : typeof raw === 'string' ? clip(raw, UNIVERSE_NAME_MAX) : '';
    if (!name) continue;
    seeds.push({
      category: 'prop',
      name,
      summary: p ? clip(p.description, UNIVERSE_SUMMARY_MAX) : '',
      constraints: [],
      anchorImageUrl: p && typeof p.referenceImageUrl === 'string' ? p.referenceImageUrl : undefined,
    });
  }
  return seeds;
}

/**
 * Deterministic asset extraction from script / premise / freeform text (and an optional
 * project snapshot) using the Script Intake produce_package extraction.
 */
export function extractUniverseSeeds(
  sourceText: string,
  sourceType: UniverseSourceType,
  snapshot?: ProjectSnapshot
): { seeds: ExtractedAssetSeed[]; pkg: ProducePackageResult; parsedTitle: string | null } {
  const parsed = parseScript(sourceText);
  const pkg = producePackage(parsed);
  const seeds: ExtractedAssetSeed[] = [];
  const push = (s: ExtractedAssetSeed) => {
    if (!s.name) return;
    if (!seeds.some((x) => nameKey(x.category, x.name) === nameKey(s.category, s.name))) seeds.push(s);
  };

  for (const s of snapshotSeeds(snapshot)) push(s);

  for (const c of pkg.cast.slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    const name = titleCase(c.name);
    push({
      category: 'character',
      name,
      summary: c.dialogueSample ? 'Speaks in ' + c.lineCount + ' line' + (c.lineCount === 1 ? '' : 's') + '. First line: "' + c.dialogueSample + '"' : 'Appears in scene ' + c.firstAppearanceScene + '.',
      constraints: ['Keep ' + name + "'s face, wardrobe, and voice consistent across every scene."],
    });
  }
  for (const l of pkg.locations.slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    push({
      category: 'location',
      name: titleCase(l.name),
      summary: (l.interior === 'UNSPECIFIED' ? '' : l.interior + ' ') + titleCase(l.name) + (l.timesOfDay.length ? ' — ' + l.timesOfDay.join(', ').toLowerCase() : '') + '. Scenes: ' + l.sceneNumbers.join(', ') + '.',
      constraints: ['Keep the layout, palette, and signature set dressing of ' + titleCase(l.name) + ' consistent.'],
    });
  }
  for (const p of pkg.props.slice(0, UNIVERSE_EXTRACT_MAX_PER_CATEGORY)) {
    push({
      category: 'prop',
      name: titleCase(p.name),
      summary: 'Mentioned ' + p.mentions + ' time' + (p.mentions === 1 ? '' : 's') + ' in scene' + (p.sceneNumbers.length === 1 ? ' ' : 's ') + p.sceneNumbers.join(', ') + '.',
      constraints: ['Keep ' + titleCase(p.name) + ' visually identical whenever it appears.'],
    });
  }

  // Premise / freeform prose rarely has screenplay cues: pull proper-noun places and names.
  const hasLocations = seeds.some((s) => s.category === 'location');
  const proseLocs = sourceType !== 'script' || !hasLocations ? proseLocations(sourceText) : [];
  for (const name of proseLocs) {
    push({
      category: 'location',
      name,
      summary: sentenceWith(sourceText, name) || 'Location referenced in the source text.',
      constraints: ['Keep the layout, palette, and signature set dressing of ' + name + ' consistent.'],
    });
  }
  if (!seeds.some((s) => s.category === 'character')) {
    const exclude = new Set<string>();
    for (const s of seeds.filter((x) => x.category === 'location')) for (const w of s.name.split(/\s+/)) exclude.add(w.toLowerCase());
    for (const name of proseCharacters(sourceText, exclude)) {
      push({
        category: 'character',
        name,
        summary: sentenceWith(sourceText, name) || 'Character referenced in the source text.',
        constraints: ['Keep ' + name + "'s face, wardrobe, and voice consistent across every scene."],
      });
    }
  }

  // Starter rules
  for (const rp of RULE_PATTERNS) {
    if (rp.re.test(sourceText)) {
      const m = sourceText.match(rp.re);
      push({
        category: 'rule',
        name: rp.label,
        summary: m ? sentenceWith(sourceText, m[0]) || 'Detected ' + rp.label.toLowerCase() + ' language in the source.' : '',
        constraints: [],
        isPocketDimension: rp.label === 'Time and dimensions' && /dimension|portal|pocket/i.test(sourceText) ? true : undefined,
      });
    }
  }
  const worldName = clip(parsed.title, 80) || clip(snapshot?.title, 80) || 'this world';
  push({
    category: 'rule',
    name: 'Continuity rule',
    summary: 'Locked characters, locations, and props in ' + worldName + ' are canonical. New scenes inherit their locked look, wardrobe, and set dressing unless the creator intentionally updates them.',
    constraints: ['Locked assets are authoritative references for generation.'],
  });

  // Starter timeline
  const timelineNames = new Set<string>();
  if (parsed.episodeMarkers.length) {
    for (const ep of parsed.episodeMarkers.slice(0, 20)) {
      const name = 'Episode ' + ep.episode;
      if (timelineNames.has(name)) continue;
      timelineNames.add(name);
      const first = parsed.scenes.find((s) => s.episode === ep.episode);
      push({ category: 'timeline', name, summary: (ep.label || name) + (first ? '. Opens at ' + first.heading + '.' : '.'), constraints: [] });
    }
  } else {
    parsed.scenes.slice(0, 20).forEach((s) => {
      const tod = s.location?.timeOfDay ? ' (' + s.location.timeOfDay.toLowerCase() + ')' : '';
      push({ category: 'timeline', name: 'Scene ' + s.number, summary: s.heading + tod + '.', constraints: [] });
    });
  }
  if (!seeds.some((s) => s.category === 'timeline')) {
    push({ category: 'timeline', name: 'Main timeline', summary: clip(sourceText.split(/(?<=[.!?])\s+/)[0], 400) || 'Primary timeline of the universe.', constraints: [] });
  }
  if (/\b(pocket dimension|alternate (?:universe|reality|timeline)|parallel (?:universe|world)|other universe)\b/i.test(sourceText)) {
    push({
      category: 'timeline',
      name: 'Alternate timeline',
      summary: sentenceWith(sourceText, 'dimension') || sentenceWith(sourceText, 'alternate') || sentenceWith(sourceText, 'parallel') || 'Alternate version of the world.',
      constraints: [],
      isPocketDimension: /pocket|dimension/i.test(sourceText) ? true : undefined,
    });
  }

  return { seeds, pkg, parsedTitle: parsed.title };
}

// ---------------------------------------------------------------------------
// Create / mutate
// ---------------------------------------------------------------------------

export type CreateUniverseInput = {
  title?: unknown;
  sourceType?: unknown;
  sourceText?: unknown;
  projectSnapshot?: ProjectSnapshot;
  projectId?: string | null;
  maxAssets?: number;
};

export function createUniverseFromInput(input: CreateUniverseInput): { ok: true; universe: UniverseData } | UniverseError {
  const sourceType: UniverseSourceType = input.sourceType === undefined || input.sourceType === null || input.sourceType === '' ? 'script' : (input.sourceType as UniverseSourceType);
  if (!isUniverseSourceType(sourceType)) return { ok: false, error: 'sourceType must be one of: ' + UNIVERSE_SOURCE_TYPES.join(', '), status: 400 };
  let sourceText = typeof input.sourceText === 'string' ? input.sourceText : '';
  const snap = input.projectSnapshot;
  if (!sourceText.trim() && sourceType === 'project' && snap) {
    sourceText = [snap.script, snap.logline, snap.concept, snap.synopsis].filter((x) => typeof x === 'string' && x.trim()).join('\n\n');
  }
  if (sourceText.length > UNIVERSE_SOURCE_MAX) return { ok: false, error: 'sourceText exceeds ' + UNIVERSE_SOURCE_MAX + ' characters', status: 413 };
  const hasSnapshotAssets = !!snap && ((snap.characters?.length || 0) + (snap.environments?.length || 0) + (snap.props?.length || 0) > 0);
  if (!sourceText.trim() && !hasSnapshotAssets) return { ok: false, error: 'Provide sourceText (script, premise, or description) or a project with assets', status: 400 };

  const { seeds, parsedTitle } = extractUniverseSeeds(sourceText, sourceType, snap);
  const title = clip(input.title, UNIVERSE_TITLE_MAX) || clip(parsedTitle, UNIVERSE_TITLE_MAX) || clip(snap?.title, UNIVERSE_TITLE_MAX) || 'Untitled Universe';
  const maxAssets = input.maxAssets ?? Number.POSITIVE_INFINITY;
  const assets: UniverseAsset[] = [];
  for (const seed of seeds) {
    if (assets.length >= maxAssets) break;
    assets.push(makeAsset(assets, seed));
  }
  return {
    ok: true,
    universe: {
      title,
      sourceType,
      sourceText,
      projectId: input.projectId ?? null,
      assets,
      allowTrainingLog: false,
      visibility: 'private',
      status: 'draft',
    },
  };
}

export type IngestDiff = {
  added: Array<{ id: string; category: UniverseCategory; name: string }>;
  updated: Array<{ id: string; category: UniverseCategory; name: string }>;
  preservedLocked: Array<{ id: string; category: UniverseCategory; name: string; canonicalVersion: number }>;
  skippedForLimit: number;
};

/**
 * Push new script pages / descriptions into an existing universe.
 * Only adds new assets or refreshes unlocked drafts. Locked canonical assets are never
 * overwritten or deleted.
 */
export function ingestIntoUniverse(
  universe: UniverseData,
  input: { sourceText?: unknown; sourceType?: unknown; projectSnapshot?: ProjectSnapshot; maxAssets?: number }
): { ok: true; universe: UniverseData; diff: IngestDiff } | UniverseError {
  const sourceText = typeof input.sourceText === 'string' ? input.sourceText : '';
  if (sourceText.length > UNIVERSE_SOURCE_MAX) return { ok: false, error: 'sourceText exceeds ' + UNIVERSE_SOURCE_MAX + ' characters', status: 413 };
  const snap = input.projectSnapshot;
  const hasSnapshotAssets = !!snap && ((snap.characters?.length || 0) + (snap.environments?.length || 0) + (snap.props?.length || 0) > 0);
  if (!sourceText.trim() && !hasSnapshotAssets) return { ok: false, error: 'Provide sourceText or a project with assets to ingest', status: 400 };
  const sourceType: UniverseSourceType = isUniverseSourceType(input.sourceType) ? input.sourceType : universe.sourceType;
  const { seeds } = extractUniverseSeeds(sourceText, sourceType, snap);
  const maxAssets = input.maxAssets ?? Number.POSITIVE_INFINITY;

  const assets = universe.assets.map((a) => ({ ...a, referenceClips: [...a.referenceClips], constraints: [...a.constraints], visualAnchor: { ...a.visualAnchor } }));
  const diff: IngestDiff = { added: [], updated: [], preservedLocked: [], skippedForLimit: 0 };
  for (const seed of seeds) {
    const key = nameKey(seed.category, seed.name);
    const existing = assets.find((a) => nameKey(a.category, a.name) === key);
    if (existing) {
      if (existing.locked) {
        diff.preservedLocked.push({ id: existing.id, category: existing.category, name: existing.name, canonicalVersion: existing.canonicalVersion });
        continue;
      }
      const summary = clip(seed.summary, UNIVERSE_SUMMARY_MAX);
      const merged = cleanConstraints([...existing.constraints, ...seed.constraints]);
      if ((summary && summary !== existing.summary) || merged.length !== existing.constraints.length) {
        if (summary) existing.summary = summary;
        existing.constraints = merged;
        existing.updatedAt = nowIso();
        diff.updated.push({ id: existing.id, category: existing.category, name: existing.name });
      }
      continue;
    }
    if (assets.length >= maxAssets) {
      diff.skippedForLimit += 1;
      continue;
    }
    const created = makeAsset(assets, seed);
    assets.push(created);
    diff.added.push({ id: created.id, category: created.category, name: created.name });
  }
  const appended = sourceText.trim() ? clip(universe.sourceText + '\n\n' + sourceText, UNIVERSE_SOURCE_MAX) : universe.sourceText;
  return { ok: true, universe: { ...universe, assets, sourceText: appended }, diff };
}

function findAsset(universe: UniverseData, assetId: unknown): UniverseAsset | undefined {
  const id = typeof assetId === 'string' ? assetId.trim() : '';
  return id ? universe.assets.find((a) => a.id === id) : undefined;
}

export function addUniverseAsset(
  universe: UniverseData,
  input: Record<string, unknown>,
  opts?: { maxAssets?: number }
): { ok: true; universe: UniverseData; asset: UniverseAsset } | UniverseError {
  if (!isUniverseCategory(input.category)) return { ok: false, error: 'category must be one of: ' + UNIVERSE_CATEGORIES.join(', '), status: 400 };
  const name = clip(input.name, UNIVERSE_NAME_MAX);
  if (!name) return { ok: false, error: 'name is required', status: 400 };
  if (universe.assets.some((a) => nameKey(a.category, a.name) === nameKey(input.category as UniverseCategory, name))) {
    return { ok: false, error: 'An asset with this name already exists in ' + input.category, status: 409 };
  }
  if (opts?.maxAssets !== undefined && universe.assets.length >= opts.maxAssets) {
    return { ok: false, error: 'Universe asset limit reached (' + opts.maxAssets + ') for your tier', status: 403 };
  }
  if (input.bankRefId !== undefined && input.bankRefId !== null && input.bankRefId !== '' && !cleanBankRef(input.bankRefId)) {
    return { ok: false, error: 'bankRefId must be a valid bank id', status: 400 };
  }
  const assets = universe.assets.map((a) => ({ ...a }));
  const asset = makeAsset(assets, {
    category: input.category,
    name,
    summary: clip(input.summary, UNIVERSE_SUMMARY_MAX),
    constraints: cleanConstraints(input.constraints),
    bankRefId: cleanBankRef(input.bankRefId),
    anchorDescription: typeof input.visualAnchor === 'string' ? input.visualAnchor : isRecord(input.visualAnchor) && typeof input.visualAnchor.description === 'string' ? input.visualAnchor.description : undefined,
    anchorImageUrl: isRecord(input.visualAnchor) ? input.visualAnchor.imageUrl : input.visualAnchorUrl,
    isPocketDimension: input.isPocketDimension === true,
  });
  assets.push(asset);
  return { ok: true, universe: { ...universe, assets }, asset };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Edit an asset. A locked asset can only change with intentionalOverride: true, which bumps
 * canonicalVersion (an intentional new canonical version).
 */
export function updateUniverseAsset(
  universe: UniverseData,
  assetId: unknown,
  patch: Record<string, unknown>,
  opts?: { intentionalOverride?: boolean }
): { ok: true; universe: UniverseData; asset: UniverseAsset } | UniverseError {
  const target = findAsset(universe, assetId);
  if (!target) return { ok: false, error: 'Asset not found', status: 404 };
  if (target.locked && opts?.intentionalOverride !== true) {
    return { ok: false, error: 'Asset is locked (canonical v' + target.canonicalVersion + '). Pass intentionalOverride: true to update it intentionally.', status: 409 };
  }
  if (patch.bankRefId !== undefined && patch.bankRefId !== null && patch.bankRefId !== '' && !cleanBankRef(patch.bankRefId)) {
    return { ok: false, error: 'bankRefId must be a valid bank id', status: 400 };
  }
  let changed = false;
  const next: UniverseAsset = { ...target, constraints: [...target.constraints], referenceClips: [...target.referenceClips], visualAnchor: { ...target.visualAnchor } };
  if (patch.name !== undefined) {
    const name = clip(patch.name, UNIVERSE_NAME_MAX);
    if (!name) return { ok: false, error: 'name cannot be empty', status: 400 };
    if (universe.assets.some((a) => a.id !== target.id && nameKey(a.category, a.name) === nameKey(target.category, name))) {
      return { ok: false, error: 'An asset with this name already exists in ' + target.category, status: 409 };
    }
    next.name = name;
    changed = true;
  }
  if (patch.summary !== undefined) {
    next.summary = clip(patch.summary, UNIVERSE_SUMMARY_MAX);
    changed = true;
  }
  if (patch.constraints !== undefined) {
    if (!Array.isArray(patch.constraints)) return { ok: false, error: 'constraints must be an array of strings', status: 400 };
    next.constraints = cleanConstraints(patch.constraints);
    changed = true;
  }
  if (patch.visualAnchor !== undefined || patch.visualAnchorUrl !== undefined) {
    const va = patch.visualAnchor;
    const desc = typeof va === 'string' ? va : isRecord(va) && typeof va.description === 'string' ? va.description : next.visualAnchor.description;
    const url = isRecord(va) ? va.imageUrl : patch.visualAnchorUrl !== undefined ? patch.visualAnchorUrl : next.visualAnchor.imageUrl;
    if (url !== undefined && url !== null && url !== '' && !sanitizeHttpsUrl(url, 2000)) return { ok: false, error: 'visualAnchor imageUrl must be a safe https URL', status: 400 };
    next.visualAnchor = anchorFor(target.category, next.name, desc, url);
    changed = true;
  }
  if (patch.bankRefId !== undefined) {
    const ref = cleanBankRef(patch.bankRefId);
    if (ref) next.bankRefId = ref;
    else delete next.bankRefId;
    changed = true;
  }
  if (patch.isPocketDimension !== undefined && (target.category === 'timeline' || target.category === 'rule')) {
    if (typeof patch.isPocketDimension !== 'boolean') return { ok: false, error: 'isPocketDimension must be a boolean', status: 400 };
    if (patch.isPocketDimension) next.isPocketDimension = true;
    else delete next.isPocketDimension;
    changed = true;
  }
  if (!changed) return { ok: false, error: 'Nothing to update', status: 400 };
  if (target.locked) next.canonicalVersion = target.canonicalVersion + 1;
  next.updatedAt = nowIso();
  const assets = universe.assets.map((a) => (a.id === target.id ? next : a));
  return { ok: true, universe: { ...universe, assets }, asset: next };
}

/** Lock (canonical) or unlock an asset. Locking bumps canonicalVersion when it was unlocked. */
export function lockUniverseAsset(
  universe: UniverseData,
  assetId: unknown,
  locked: unknown = true
): { ok: true; universe: UniverseData; asset: UniverseAsset } | UniverseError {
  const target = findAsset(universe, assetId);
  if (!target) return { ok: false, error: 'Asset not found', status: 404 };
  if (typeof locked !== 'boolean') return { ok: false, error: 'locked must be a boolean', status: 400 };
  const next: UniverseAsset = { ...target };
  if (locked && !target.locked) next.canonicalVersion = target.canonicalVersion + 1;
  next.locked = locked;
  next.updatedAt = nowIso();
  const assets = universe.assets.map((a) => (a.id === target.id ? next : a));
  return { ok: true, universe: { ...universe, assets }, asset: next };
}

/** Promote a generated clip to a character or location reference. Validates https, never downloads. */
export function promoteClipToAssetReference(
  universe: UniverseData,
  input: { assetId?: unknown; url?: unknown; clipId?: unknown; note?: unknown }
): { ok: true; universe: UniverseData; asset: UniverseAsset; clip: UniverseReferenceClip } | UniverseError {
  const target = findAsset(universe, input.assetId);
  if (!target) return { ok: false, error: 'Asset not found', status: 404 };
  if (target.category !== 'character' && target.category !== 'location') {
    return { ok: false, error: 'Clips can only be promoted to character or location references', status: 400 };
  }
  const url = sanitizeHttpsUrl(input.url, 2000);
  if (!url) return { ok: false, error: 'url must be a safe https URL', status: 400 };
  if (target.referenceClips.length >= UNIVERSE_REFERENCE_CLIPS_MAX) {
    return { ok: false, error: 'Reference clip limit reached (' + UNIVERSE_REFERENCE_CLIPS_MAX + ')', status: 409 };
  }
  const clipId = clip(input.clipId, 120) || undefined;
  if (target.referenceClips.some((c) => c.url === url && (c.clipId || undefined) === clipId)) {
    return { ok: false, error: 'This clip is already a reference for the asset', status: 409 };
  }
  const ref: UniverseReferenceClip = { url, promotedAt: nowIso() };
  if (clipId) ref.clipId = clipId;
  const note = clip(input.note, 300);
  if (note) ref.note = note;
  const next: UniverseAsset = { ...target, referenceClips: [...target.referenceClips, ref], updatedAt: nowIso() };
  if (!next.visualAnchor.imageUrl) next.visualAnchor = { ...next.visualAnchor, imageUrl: url, placeholder: false };
  const assets = universe.assets.map((a) => (a.id === target.id ? next : a));
  return { ok: true, universe: { ...universe, assets }, clip: ref, asset: next };
}

// ---------------------------------------------------------------------------
// Resolve references
// ---------------------------------------------------------------------------

export type UniverseRefAsset = {
  id: string;
  name: string;
  summary: string;
  canonicalVersion: number;
  constraints: string[];
  bankRefId?: string;
  visualAnchor: UniverseVisualAnchor;
  referenceClips: UniverseReferenceClip[];
  memoryBlock: string;
  isPocketDimension?: boolean;
};

export type UniverseReferenceBundle = {
  universeId: string | null;
  title: string;
  lockedCharacters: UniverseRefAsset[];
  lockedLocations: UniverseRefAsset[];
  lockedProps: UniverseRefAsset[];
  activeRules: UniverseRefAsset[];
  activeTimeline: UniverseRefAsset[];
  referenceClips: Array<UniverseReferenceClip & { assetId: string; assetName: string; category: UniverseCategory }>;
  continuityRefUrls: string[];
  maxContinuityRefs: number;
  draftAssetCount: number;
  promptContextBlock: string;
  characterMemory: Array<{ id: string; name: string; memoryBlock: string }>;
  governedByUniverseLock: boolean;
};

function toRef(a: UniverseAsset): UniverseRefAsset {
  const memoryBlock =
    a.category === 'character'
      ? characterMemoryBlock({
          id: a.id,
          name: a.name,
          role: '',
          description: a.summary,
          memoryFacts: a.constraints,
          referenceImageUrl: a.visualAnchor.imageUrl || undefined,
        } as Character)
      : [a.name, a.summary, a.constraints.length ? 'constraints: ' + a.constraints.join('; ') : ''].filter(Boolean).join(' — ');
  const ref: UniverseRefAsset = {
    id: a.id,
    name: a.name,
    summary: a.summary,
    canonicalVersion: a.canonicalVersion,
    constraints: [...a.constraints],
    visualAnchor: { ...a.visualAnchor },
    referenceClips: a.referenceClips.map((c) => ({ ...c })),
    memoryBlock,
  };
  if (a.bankRefId) ref.bankRefId = a.bankRefId;
  if (a.isPocketDimension) ref.isPocketDimension = true;
  return ref;
}

/**
 * Authoritative canonical reference bundle. Only locked assets govern generation; unlocked
 * drafts are excluded from the locked lists. Designed to inject into character-memory,
 * continuity-refs, and shot generation payloads.
 */
export function resolveUniverseReferences(
  universe: UniverseData,
  opts?: { categories?: UniverseCategory[]; includeUnlockedRules?: boolean }
): UniverseReferenceBundle {
  const locked = universe.assets.filter((a) => a.locked);
  const byCat = (c: UniverseCategory) => locked.filter((a) => a.category === c).map(toRef);
  const lockedCharacters = byCat('character');
  const lockedLocations = byCat('location');
  const lockedProps = byCat('prop');
  const activeRules = universe.assets.filter((a) => a.category === 'rule' && (a.locked || opts?.includeUnlockedRules === true)).map(toRef);
  const activeTimeline = universe.assets.filter((a) => a.category === 'timeline' && (a.locked || opts?.includeUnlockedRules === true)).map(toRef);

  const referenceClips: UniverseReferenceBundle['referenceClips'] = [];
  for (const a of locked) {
    for (const c of a.referenceClips) referenceClips.push({ ...c, assetId: a.id, assetName: a.name, category: a.category });
  }
  const urls: string[] = [];
  for (const a of [...locked.filter((x) => x.category === 'character'), ...locked.filter((x) => x.category === 'location'), ...locked.filter((x) => x.category === 'prop')]) {
    for (const u of [a.visualAnchor.imageUrl, ...a.referenceClips.map((c) => c.url)]) {
      if (u && sanitizeHttpsUrl(u, 2000) && !urls.includes(u)) urls.push(u);
    }
  }

  const lines: string[] = ['UNIVERSE LOCK — "' + universe.title + '" (canonical references; maintain exact continuity):'];
  if (lockedCharacters.length) {
    lines.push('LOCKED CAST: ' + lockedCharacters.map((c) => c.name + ' (v' + c.canonicalVersion + '): ' + c.memoryBlock).join(' | '));
    lines.push(CHARACTER_REFERENCE_SHEET_RULES);
    const sideDetails = lockedCastSideDetailsRestatement(
      lockedCharacters.map((c) => ({ name: c.name, description: c.memoryBlock, memoryNotes: c.summary }))
    );
    if (sideDetails) lines.push(sideDetails);
  }
  if (lockedLocations.length) lines.push('LOCKED LOCATIONS: ' + lockedLocations.map((l) => l.name + ' (v' + l.canonicalVersion + '): ' + l.memoryBlock).join(' | '));
  if (lockedProps.length) lines.push('LOCKED PROPS: ' + lockedProps.map((p) => p.name + ' (v' + p.canonicalVersion + '): ' + p.memoryBlock).join(' | '));
  if (activeRules.length) lines.push('WORLD RULES: ' + activeRules.map((r) => r.name + ': ' + r.summary).join(' | '));
  if (activeTimeline.length) lines.push('TIMELINE: ' + activeTimeline.map((t) => t.name + (t.isPocketDimension ? ' [pocket dimension]' : '') + ': ' + t.summary).join(' | '));
  if (referenceClips.length) lines.push('REFERENCE CLIPS: ' + referenceClips.map((c) => c.assetName + ' -> ' + c.url).join(' | '));
  const governed = lockedCharacters.length + lockedLocations.length + lockedProps.length > 0;
  if (!governed) lines.push('No locked cast, locations, or props yet. Lock assets so they govern generation.');
  else lines.push('Same faces, wardrobe, sets, and props as the locked canonical versions. Do not introduce unlocked drafts as canon.');

  return {
    universeId: universe.id ?? null,
    title: universe.title,
    lockedCharacters,
    lockedLocations,
    lockedProps,
    activeRules,
    activeTimeline,
    referenceClips,
    continuityRefUrls: urls.slice(0, Math.max(MAX_CONTINUITY_REFS, urls.length)),
    maxContinuityRefs: MAX_CONTINUITY_REFS,
    draftAssetCount: universe.assets.filter((a) => !a.locked).length,
    promptContextBlock: lines.join('\n'),
    characterMemory: lockedCharacters.map((c) => ({ id: c.id, name: c.name, memoryBlock: c.memoryBlock })),
    governedByUniverseLock: governed,
  };
}

// ---------------------------------------------------------------------------
// Episode package
// ---------------------------------------------------------------------------

export type UniversePackageScene = {
  id: string;
  number: number;
  heading: string;
  location: { name: string; assetId: string | null; locked: boolean } | null;
  cast: Array<{ name: string; assetId: string | null; locked: boolean }>;
  props: Array<{ name: string; assetId: string | null; locked: boolean }>;
  estimatedDurationSec: number;
  promptContextBlock: string;
  referenceClipUrls: string[];
  editable: true;
};

export type UniverseEpisodePackage = {
  mode: 'universe_episode_package';
  universeId: string | null;
  title: string;
  episodeTitle: string;
  scenes: UniversePackageScene[];
  bridges: Array<{
    fromSceneNumber: number;
    toSceneNumber: number;
    reason: string;
    brief: string;
    castNames: string[];
    environmentName: string | null;
    suggestedBridgeDurationSec: number;
  }>;
  inherited: {
    characters: UniverseRefAsset[];
    locations: UniverseRefAsset[];
    props: UniverseRefAsset[];
    rules: UniverseRefAsset[];
    timeline: UniverseRefAsset[];
    referenceClips: UniverseReferenceBundle['referenceClips'];
  };
  references: UniverseReferenceBundle;
  sourceScript: string;
  editable: true;
  dispatched: false;
  dryRun: true;
  creditsCharged: 0;
  charged: false;
  nativeStudioAvailable: true;
  outsideAiRequired: false;
};

function assetByName(universe: UniverseData, category: UniverseCategory, name: string): UniverseAsset | undefined {
  const key = nameKey(category, name);
  return universe.assets.find((a) => nameKey(a.category, a.name) === key);
}

function synthProject(universe: UniverseData, refs: UniverseReferenceBundle, scenes: UniversePackageScene[]): { project: Project; shots: Shot[] } {
  const characters: Character[] = refs.lockedCharacters.map(
    (c) => ({ id: c.id, name: c.name, role: '', description: c.summary, memoryFacts: c.constraints, referenceImageUrl: c.visualAnchor.imageUrl || undefined }) as Character
  );
  const environments: EnvironmentLocation[] = refs.lockedLocations.map(
    (l) => ({ id: l.id, name: l.name, placeType: '', description: l.summary, referenceImageUrl: l.visualAnchor.imageUrl || undefined }) as EnvironmentLocation
  );
  const shots: Shot[] = scenes.map((s) => {
    const castIds = s.cast.map((c) => c.assetId).filter((x): x is string => !!x && characters.some((ch) => ch.id === x));
    const envId = s.location?.assetId && environments.some((e) => e.id === s.location?.assetId) ? s.location.assetId : undefined;
    return {
      id: s.id,
      number: s.number,
      description: s.heading,
      camera: 'Wide',
      duration: s.estimatedDurationSec,
      characterIds: castIds,
      ...(envId ? { environmentId: envId } : {}),
    } as Shot;
  });
  const project = {
    id: universe.id || 'universe',
    title: universe.title,
    type: 'film',
    logline: '',
    berserker: false,
    shots,
    characters,
    environments,
    script: universe.sourceText.slice(0, 4000),
  } as Project;
  return { project, shots };
}

/**
 * Dry-run editable scene/episode package that inherits the universe's locked cast, locations,
 * props, rules, timeline and reference clips, with Bridge Creator continuity cues at scene jumps.
 */
export function buildUniverseEpisodePackage(
  universe: UniverseData,
  input: { script?: unknown; title?: unknown; episodeTitle?: unknown } = {}
): { ok: true; package: UniverseEpisodePackage } | UniverseError {
  const script = typeof input.script === 'string' && input.script.trim() ? input.script : universe.sourceText;
  if (script.length > UNIVERSE_SOURCE_MAX) return { ok: false, error: 'script exceeds ' + UNIVERSE_SOURCE_MAX + ' characters', status: 413 };
  const refs = resolveUniverseReferences(universe);
  const parsed = parseScript(script);
  const pkg = producePackage(parsed);

  const tag = <T extends { name: string; assetId: string | null; locked: boolean }>(x: T) => x;
  void tag;
  const scenes: UniversePackageScene[] = pkg.scenes.map((s) => {
    const locAsset = s.location ? assetByName(universe, 'location', s.location) : undefined;
    const cast = s.cast.map((name) => {
      const a = assetByName(universe, 'character', name);
      return { name: a?.name ?? titleCase(name), assetId: a?.id ?? null, locked: a?.locked === true };
    });
    const sceneProps = pkg.props
      .filter((p) => p.sceneNumbers.includes(s.number))
      .map((p) => {
        const a = assetByName(universe, 'prop', p.name);
        return { name: a?.name ?? titleCase(p.name), assetId: a?.id ?? null, locked: a?.locked === true };
      });
    const clipUrls = [
      ...(locAsset?.locked ? locAsset.referenceClips.map((c) => c.url) : []),
      ...cast.flatMap((c) => {
        const a = c.assetId ? universe.assets.find((x) => x.id === c.assetId) : undefined;
        return a?.locked ? a.referenceClips.map((r) => r.url) : [];
      }),
    ];
    return {
      id: s.id,
      number: s.number,
      heading: s.heading,
      location: s.location ? { name: locAsset?.name ?? titleCase(s.location), assetId: locAsset?.id ?? null, locked: locAsset?.locked === true } : null,
      cast,
      props: sceneProps,
      estimatedDurationSec: s.estimatedDurationSec,
      promptContextBlock: refs.promptContextBlock,
      referenceClipUrls: [...new Set(clipUrls)],
      editable: true as const,
    };
  });

  // Prose universes without screenplay scenes: synthesize one scene per locked location (or one scene).
  if (!scenes.length || (scenes.length === 1 && !parsed.scenes[0]?.location && !scenes[0].cast.length)) {
    const locs = refs.lockedLocations.length ? refs.lockedLocations : universe.assets.filter((a) => a.category === 'location').map(toRef);
    const castAll = (refs.lockedCharacters.length ? refs.lockedCharacters : universe.assets.filter((a) => a.category === 'character').map(toRef)).map((c) => ({
      name: c.name,
      assetId: c.id,
      locked: refs.lockedCharacters.some((x) => x.id === c.id),
    }));
    scenes.length = 0;
    (locs.length ? locs : [null]).forEach((l, i) => {
      scenes.push({
        id: 'scene-' + (i + 1),
        number: i + 1,
        heading: l ? 'SCENE ' + (i + 1) + ' — ' + l.name.toUpperCase() : 'SCENE ' + (i + 1),
        location: l ? { name: l.name, assetId: l.id, locked: refs.lockedLocations.some((x) => x.id === l.id) } : null,
        cast: castAll,
        props: [],
        estimatedDurationSec: 30,
        promptContextBlock: refs.promptContextBlock,
        referenceClipUrls: l ? l.referenceClips.map((c) => c.url) : [],
        editable: true as const,
      });
    });
  }

  const { project, shots } = synthProject(universe, refs, scenes);
  const bridges: UniverseEpisodePackage['bridges'] = [];
  for (let i = 1; i < scenes.length; i++) {
    const from = scenes[i - 1];
    const to = scenes[i];
    const jump = (from.location?.name || '') !== (to.location?.name || '');
    const bp = pkg.bridgePoints.find((b) => b.fromSceneNumber === from.number && b.toSceneNumber === to.number);
    if (!jump && !bp && pkg.scenes.length) continue;
    const scan = scanBridgePair(project, shots[i - 1], shots[i]);
    bridges.push({
      fromSceneNumber: from.number,
      toSceneNumber: to.number,
      reason: bp?.reason ?? (jump ? 'location_change' : 'scene_change'),
      brief: clip(scan.continuityBrief ?? bp?.bridgeConcept ?? 'Bridge Creator transition carrying locked cast and set continuity.', 1200),
      castNames: scan.castNames || [],
      environmentName: scan.environmentName ?? from.location?.name ?? null,
      suggestedBridgeDurationSec: bp?.suggestedBridgeDurationSec ?? 4,
    });
  }

  const lockedOrAll = <T,>(locked: T[], all: UniverseAsset[], cat: UniverseCategory) => (locked.length ? locked : all.filter((a) => a.category === cat).map(toRef));
  return {
    ok: true,
    package: {
      mode: 'universe_episode_package',
      universeId: universe.id ?? null,
      title: clip(input.title, UNIVERSE_TITLE_MAX) || universe.title,
      episodeTitle: clip(input.episodeTitle, UNIVERSE_TITLE_MAX) || parsed.title || universe.title + ' — Episode 1',
      scenes,
      bridges,
      inherited: {
        characters: lockedOrAll(refs.lockedCharacters, universe.assets, 'character'),
        locations: lockedOrAll(refs.lockedLocations, universe.assets, 'location'),
        props: lockedOrAll(refs.lockedProps, universe.assets, 'prop'),
        rules: refs.activeRules.length ? refs.activeRules : universe.assets.filter((a) => a.category === 'rule').map(toRef),
        timeline: refs.activeTimeline.length ? refs.activeTimeline : universe.assets.filter((a) => a.category === 'timeline').map(toRef),
        referenceClips: refs.referenceClips,
      },
      references: refs,
      sourceScript: script,
      editable: true,
      ...DRY_RUN,
      nativeStudioAvailable: true,
      outsideAiRequired: false,
    },
  };
}

/**
 * Maps a universe-derived episode package into a private LabPlan draft (1 season),
 * respecting the proposed PRIVATE_LAB_SEASON_LIMITS for the caller's stored tier.
 */
export function universePackageToLabPlan(
  pkg: UniverseEpisodePackage,
  tier: LabTier
): { ok: true; plan: PrivateLabPlan } | UniverseError {
  const castLine = pkg.inherited.characters.length ? 'CAST: ' + pkg.inherited.characters.map((c) => c.name).join(', ') : '';
  const locLine = pkg.inherited.locations.length ? 'LOCATIONS: ' + pkg.inherited.locations.map((l) => l.name).join(', ') : '';
  const script = [pkg.sourceScript, castLine, locLine].filter(Boolean).join('\n\n');
  const plan = planPrivateLabSeasons({ script, title: pkg.title, requestedSeasons: 1, tier, savedToLab: true });
  if ('error' in plan) return { ok: false, error: plan.error, status: plan.status };
  const unlocked = PRIVATE_LAB_SEASON_LIMITS[tier];
  plan.seasons = plan.seasons.map((s) => ({
    ...s,
    locked: s.seasonNumber > unlocked,
    previewOnly: s.seasonNumber > unlocked && tier === 'free' && s.seasonNumber === 1,
    seasonCast: pkg.inherited.characters.map((c) => c.name).slice(0, 40),
    castNotes: clip('Inherited from Universe "' + pkg.title + '". ' + pkg.references.promptContextBlock.replace(/\n/g, ' '), 2000),
  }));
  return { ok: true, plan };
}

// ---------------------------------------------------------------------------
// Bible export
// ---------------------------------------------------------------------------

export function exportUniverseBible(
  universe: UniverseData,
  format: 'json' | 'markdown' = 'json'
): { ok: true; format: 'json' | 'markdown'; content: string; bible?: Record<string, unknown> } | UniverseError {
  if (format !== 'json' && format !== 'markdown') return { ok: false, error: 'format must be json or markdown', status: 400 };
  const labels: Record<UniverseCategory, string> = { character: 'Characters', location: 'Locations', prop: 'Props', rule: 'Rules & Systems', timeline: 'Timelines & Alternate Versions' };
  const bible = {
    title: universe.title,
    subtitle: 'The Studio For Movie Directors',
    sourceType: universe.sourceType,
    visibility: 'private' as const,
    allowTrainingLog: universe.allowTrainingLog === true,
    assets: Object.fromEntries(UNIVERSE_CATEGORIES.map((c) => [c, universe.assets.filter((a) => a.category === c)])),
    counts: Object.fromEntries(UNIVERSE_CATEGORIES.map((c) => [c, universe.assets.filter((a) => a.category === c).length])),
    lockedCount: universe.assets.filter((a) => a.locked).length,
  };
  if (format === 'json') return { ok: true, format, content: JSON.stringify(bible, null, 2), bible };
  const md: string[] = ['# ' + universe.title + ' — Universe Bible', '', '_The Studio For Movie Directors · Private_', ''];
  for (const c of UNIVERSE_CATEGORIES) {
    const list = universe.assets.filter((a) => a.category === c);
    md.push('## ' + labels[c] + ' (' + list.length + ')', '');
    if (!list.length) md.push('_None yet._', '');
    for (const a of list) {
      md.push('### ' + a.name + ' — ' + (a.locked ? 'Locked (Canonical v' + a.canonicalVersion + ')' : 'Draft (Unlocked)') + (a.isPocketDimension ? ' · Pocket dimension' : ''));
      if (a.summary) md.push('', a.summary);
      md.push('', '- Visual anchor: ' + a.visualAnchor.description + (a.visualAnchor.imageUrl ? ' (' + a.visualAnchor.imageUrl + ')' : ' (placeholder)'));
      if (a.bankRefId) md.push('- Bank link: ' + a.bankRefId);
      for (const k of a.constraints) md.push('- Constraint: ' + k);
      for (const r of a.referenceClips) md.push('- Reference clip: ' + r.url + (r.note ? ' — ' + r.note : ''));
      md.push('');
    }
  }
  return { ok: true, format, content: md.join('\n') };
}

// ---------------------------------------------------------------------------
// Consent-gated training log
// ---------------------------------------------------------------------------

export const UNIVERSE_PROMPT_VERSION = 'universe-builder-1.0';

export type UniverseTrainingRecord = Omit<TrainingEventRecord, 'surface'> & {
  surface: 'narrative_engine';
  mode: string;
  consent: { allowTrainingLog: true; source: 'universe' };
};

/**
 * Returns a structured training record ONLY when the universe owner explicitly opted in
 * (allowTrainingLog === true). Otherwise null. Never persists by itself and never includes
 * secrets (payloads are sanitized with the shared training sanitizer).
 */
export function maybeBuildTrainingEvent(
  universe: Pick<UniverseData, 'allowTrainingLog' | 'title' | 'sourceType'> & { id?: string },
  action: string,
  payload: { input?: unknown; output?: unknown; userId?: string } = {}
): UniverseTrainingRecord | null {
  if (universe.allowTrainingLog !== true) return null;
  let sessionHash = 'anonymous';
  if (payload.userId) {
    try {
      sessionHash = sessionHashForUser(payload.userId);
    } catch {
      sessionHash = 'anonymous';
    }
  }
  return {
    schemaVersion: TRAINING_SCHEMA_VERSION,
    eventId: randomUUID(),
    createdAt: nowIso(),
    sessionHash,
    surface: 'narrative_engine',
    eventType: 'generation',
    mode: 'universe_builder:' + clip(action, 60),
    scope: universe.sourceType,
    promptVersion: UNIVERSE_PROMPT_VERSION,
    input: sanitizeTrainingValue(payload.input),
    output: sanitizeTrainingValue(payload.output),
    consent: { allowTrainingLog: true, source: 'universe' },
  };
}

// ---------------------------------------------------------------------------
// Persistence (owner-scoped, private)
// ---------------------------------------------------------------------------

export interface IUniverse extends Document {
  userId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId | null;
  title: string;
  sourceType: UniverseSourceType;
  sourceText: string;
  assets: UniverseAsset[];
  allowTrainingLog: boolean;
  visibility: 'private';
  status: 'draft';
  createdAt: Date;
  updatedAt: Date;
}

const UniverseSchema = new Schema<IUniverse>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
    title: { type: String, required: true, maxlength: UNIVERSE_TITLE_MAX },
    sourceType: { type: String, enum: UNIVERSE_SOURCE_TYPES, default: 'script' },
    sourceText: { type: String, default: '', maxlength: UNIVERSE_SOURCE_MAX },
    assets: { type: Schema.Types.Mixed, default: [] },
    allowTrainingLog: { type: Boolean, default: false },
    visibility: { type: String, enum: ['private'], default: 'private' },
    status: { type: String, enum: ['draft'], default: 'draft' },
  },
  { timestamps: true }
);
UniverseSchema.index({ userId: 1, updatedAt: -1 });

export const Universe: Model<IUniverse> =
  (mongoose.models.Universe as Model<IUniverse>) || mongoose.model<IUniverse>('Universe', UniverseSchema);

export function serializeUniverse(doc: IUniverse): UniverseData & { id: string; createdAt: Date; updatedAt: Date } {
  return {
    id: String(doc._id),
    title: doc.title,
    sourceType: doc.sourceType,
    sourceText: doc.sourceText || '',
    projectId: doc.projectId ? String(doc.projectId) : null,
    assets: Array.isArray(doc.assets) ? doc.assets : [],
    allowTrainingLog: doc.allowTrainingLog === true,
    visibility: 'private',
    status: 'draft',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/** Public view without the raw source text (used in list responses). */
export function universeSummary(u: UniverseData & { id?: string }) {
  return {
    id: u.id ?? null,
    title: u.title,
    sourceType: u.sourceType,
    projectId: u.projectId ?? null,
    assetCount: u.assets.length,
    lockedCount: u.assets.filter((a) => a.locked).length,
    counts: Object.fromEntries(UNIVERSE_CATEGORIES.map((c) => [c, u.assets.filter((a) => a.category === c).length])),
    allowTrainingLog: u.allowTrainingLog === true,
    visibility: 'private' as const,
  };
}
