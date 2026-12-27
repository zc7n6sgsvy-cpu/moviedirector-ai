/**
 * Runtime length presets, adaptive episode formats, and live budget-range quotes.
 * Pure estimator only — reads no billing ledgers and never charges credits.
 */

import type { ProductionFormat } from '@/lib/types';

export const RUNTIME_MINUTES = [5, 7, 12, 18, 22] as const;
export const MICRO_DRAMA_RUNTIME_MINUTES = [1, 2] as const;
export const ALL_RUNTIME_MINUTES = [...MICRO_DRAMA_RUNTIME_MINUTES, ...RUNTIME_MINUTES] as const;
export type StandardRuntimeMinutes = (typeof RUNTIME_MINUTES)[number];
export type MicroDramaRuntimeMinutes = (typeof MICRO_DRAMA_RUNTIME_MINUTES)[number];
export type RuntimeMinutes = (typeof ALL_RUNTIME_MINUTES)[number];

export type RuntimeAct = {
  id: string;
  label: string;
  purpose: string;
};

export type RuntimeFormatSpec = {
  minutes: RuntimeMinutes;
  formatId: string;
  formatName: string;
  family: 'sitcom' | 'dramatic' | 'short-form';
  structureLine: string;
  beatCount: number;
  targetShotCount: number;
  avgShotSeconds: number;
  acts: RuntimeAct[];
  pacingNote: string;
};

export type QuoteEngineTier = 'draft' | 'hero' | 'hero-1080';

export type ProductionQuoteInput = {
  runtimeMinutes?: unknown;
  projectType?: string | null;
  productionFormat?: ProductionFormat | string | null;
  episodeFormat?: string | null;
  engineId?: string | null;
  quality?: 'draft' | 'final' | string | null;
  resolution?: string | null;
};

export type ProductionQuote = {
  runtimeMinutes: RuntimeMinutes;
  spec: RuntimeFormatSpec;
  firstAdUsd: number;
  firstAdUsdLabel: string;
  firstAdTokenMin: number;
  firstAdTokenMax: number;
  targetShotCount: number;
  assembledSeconds: number;
  generatedVideoSeconds: number;
  draft480UsdMin: number;
  draft480UsdMax: number;
  heroUsdMin: number;
  heroUsdMax: number;
  heroLabel: string;
  engineTier: QuoteEngineTier;
  estimateNote: string;
};

export type RuntimeApiPayload = {
  runtimeMinutes: RuntimeMinutes;
  structure: RuntimeFormatSpec;
  promptBlock: string;
};

/** Estimator-only list rates. Display quotes, not credit charges. */
export const QUOTE_DRAFT_USD_PER_SEC = 0.08;
export const QUOTE_HERO_720_USD_PER_SEC = 0.14;
export const QUOTE_HERO_1080_USD_PER_SEC = 0.18;
export const QUOTE_LLM_USD_PER_1K_TOKENS = 0.002;
const DRAFT_RETRY = 1.25;
const HERO_RETRY = 1.45;

const MICRO_DRAMA_SPECS: Record<MicroDramaRuntimeMinutes, Omit<RuntimeFormatSpec, 'family'>> = {
  1: {
    minutes: 1,
    formatId: 'micro-drama-episode',
    formatName: 'Micro Drama',
    structureLine: '0–5s Hook + Escalation + ~60% Turn + Fallout + Cliffhanger',
    beatCount: 6,
    targetShotCount: 8,
    avgShotSeconds: 6,
    acts: [
      { id: 'hook-0-5s', label: '0–5s Hook', purpose: 'Sound-off conflict first image. No establishing walk.' },
      { id: 'escalation', label: 'Escalation', purpose: 'Raise the cost of staying still.' },
      { id: 'turn-60', label: '~60% Turn', purpose: 'Character choice that recasts the open.' },
      { id: 'fallout', label: 'Fallout', purpose: 'Show the immediate cost of that choice.' },
      { id: 'cliffhanger', label: 'Cliffhanger', purpose: 'World-action cliff. Cut before the reaction and carry locked cast and voice forward.' },
    ],
    pacingNote: 'Vertical 9:16 micro drama. Open on conflict in the first seconds and cut on a cliffhanger that carries locked cast and voice into the next episode.',
  },
  2: {
    minutes: 2,
    formatId: 'micro-drama-episode',
    formatName: 'Micro Drama',
    structureLine: '0–5s Hook + Escalation + ~60% Turn + Fallout + Cliffhanger',
    beatCount: 6,
    targetShotCount: 12,
    avgShotSeconds: 8,
    acts: [
      { id: 'hook-0-5s', label: '0–5s Hook', purpose: 'Sound-off conflict first image. No establishing walk.' },
      { id: 'escalation', label: 'Escalation', purpose: 'Raise the cost of staying still.' },
      { id: 'turn-60', label: '~60% Turn', purpose: 'Character choice that recasts the open.' },
      { id: 'fallout', label: 'Fallout', purpose: 'Show the immediate cost of that choice.' },
      { id: 'cliffhanger', label: 'Cliffhanger', purpose: 'World-action cliff. Cut before the reaction and carry locked cast and voice forward.' },
    ],
    pacingNote: 'Vertical 9:16 micro drama, 1 to 2 minutes. Open on conflict in the first seconds and cut on a cliffhanger that carries locked cast and voice into the next episode.',
  },
};

const SITCOM_SPECS: Record<StandardRuntimeMinutes, Omit<RuntimeFormatSpec, 'family'>> = {
  5: {
    minutes: 5,
    formatId: 'mini-episode-short',
    formatName: 'Mini-Episode Short',
    structureLine: 'Cold Open + Tight A-Plot + Button Tag',
    beatCount: 6,
    targetShotCount: 8,
    avgShotSeconds: 6,
    acts: [
      { id: 'cold-open', label: 'Cold Open', purpose: 'Land the joke or hook in the first seconds.' },
      { id: 'a-plot', label: 'Tight A-Plot', purpose: 'One want, one obstacle, one turn.' },
      { id: 'tag', label: 'Button Tag', purpose: 'A last button that pays the cold open.' },
    ],
    pacingNote: 'Compact beat count and a lean shot budget. No B-plot.',
  },
  7: {
    minutes: 7,
    formatId: 'web-episode',
    formatName: 'Web Episode',
    structureLine: 'Cold Open + Act 1 Setup + Act 2 Escalation + Tag',
    beatCount: 8,
    targetShotCount: 12,
    avgShotSeconds: 7,
    acts: [
      { id: 'cold-open', label: 'Cold Open', purpose: 'Open on character and comic or dramatic pressure.' },
      { id: 'act-1', label: 'Act 1 Setup', purpose: 'Plant the want, the room, and the first snag.' },
      { id: 'act-2', label: 'Act 2 Escalation', purpose: 'Raise the cost and force a choice.' },
      { id: 'tag', label: 'Tag', purpose: 'Button the episode and leave a clean aftertaste.' },
    ],
    pacingNote: 'Web-length episode: setup, escalate, tag. Keep coverage tight.',
  },
  12: {
    minutes: 12,
    formatId: 'half-block-episode',
    formatName: 'Half-Block Episode',
    structureLine: 'Teaser + Act 1 + Act 2 (A/B Intercut) + Climax & Tag',
    beatCount: 12,
    targetShotCount: 18,
    avgShotSeconds: 8,
    acts: [
      { id: 'teaser', label: 'Teaser', purpose: 'Promise the episode in a short teaser.' },
      { id: 'act-1', label: 'Act 1', purpose: 'Launch A-plot and introduce the B-plot pressure.' },
      { id: 'act-2', label: 'Act 2 (A/B Intercut)', purpose: 'Intercut A and B until they collide.' },
      { id: 'climax-tag', label: 'Climax & Tag', purpose: 'Pay the collision, then button with a tag.' },
    ],
    pacingNote: 'Half-block: teaser, two acts, A/B intercut, climax and tag.',
  },
  18: {
    minutes: 18,
    formatId: 'streaming-half-hour',
    formatName: 'Streaming Half-Hour',
    structureLine: 'Cold Open + 3-Act A/B Arc + Cliffhanger / Tag',
    beatCount: 16,
    targetShotCount: 28,
    avgShotSeconds: 8,
    acts: [
      { id: 'cold-open', label: 'Cold Open', purpose: 'Hook before titles.' },
      { id: 'act-1', label: 'Act 1', purpose: 'Set the A/B engine and the episode question.' },
      { id: 'act-2', label: 'Act 2', purpose: 'Complicate both plots and raise the personal cost.' },
      { id: 'act-3', label: 'Act 3', purpose: 'Converge A/B and turn the episode.' },
      { id: 'cliff-tag', label: 'Cliffhanger / Tag', purpose: 'Leave a cliff or a tag that earns the next play.' },
    ],
    pacingNote: 'Streaming half-hour: three-act A/B arc with a cliffhanger or tag.',
  },
  22: {
    minutes: 22,
    formatId: 'full-broadcast-half-hour',
    formatName: 'Full Broadcast Half-Hour',
    structureLine: 'Cold Open + Act 1 + Act 2 + Act 3 + Tag',
    beatCount: 20,
    targetShotCount: 36,
    avgShotSeconds: 8,
    acts: [
      { id: 'cold-open', label: 'Cold Open', purpose: 'Cold-open gag or hook, then titles.' },
      { id: 'act-1', label: 'Act 1', purpose: 'Launch A-plot and seed B and C threads.' },
      { id: 'act-2', label: 'Act 2', purpose: 'Full A/B/C intercut and midpoint turn.' },
      { id: 'act-3', label: 'Act 3', purpose: 'Converge every thread into the climax.' },
      { id: 'tag', label: 'Tag', purpose: 'Broadcast tag: last joke, last sting, last button.' },
    ],
    pacingNote: 'Full broadcast half-hour with A/B/C intercut across three acts plus tag.',
  },
};

function dramaticActs(base: RuntimeFormatSpec['acts'], family: RuntimeFormatSpec['family']): RuntimeAct[] {
  if (family === 'sitcom') return base;
  if (family === 'short-form') {
    return base.map((act) => ({
      ...act,
      purpose: act.purpose.replace('joke', 'hook').replace('comic or dramatic pressure', 'brand or story pressure'),
    }));
  }
  return base.map((act) => {
    if (act.id === 'cold-open' || act.id === 'teaser') {
      return { ...act, label: act.id === 'teaser' ? 'Opening Image' : 'Opening', purpose: 'Open on image, world, and the dramatic question.' };
    }
    if (act.id === 'tag' || act.id === 'cliff-tag' || act.id === 'climax-tag') {
      return { ...act, label: act.id === 'climax-tag' ? 'Climax & Close' : 'Closing Image', purpose: 'Land the turn and hold the final image.' };
    }
    return act;
  });
}

function familyForType(projectType?: string | null): RuntimeFormatSpec['family'] {
  const type = String(projectType || '').toLowerCase();
  if (type === 'sitcom') return 'sitcom';
  if (type === 'commercial' || type === 'brand-fusion') return 'short-form';
  return 'dramatic';
}

function formatNameForFamily(spec: Omit<RuntimeFormatSpec, 'family'>, family: RuntimeFormatSpec['family']): string {
  if (family === 'sitcom') return spec.formatName;
  if (family === 'short-form') {
    if (spec.minutes === 5) return 'Mini Brand Short';
    if (spec.minutes === 7) return 'Branded Web Spot';
    return spec.formatName;
  }
  if (spec.minutes === 5) return 'Mini Dramatic Short';
  if (spec.minutes === 7) return 'Web Dramatic Episode';
  if (spec.minutes === 12) return 'Half-Block Dramatic';
  if (spec.minutes === 18) return 'Streaming Dramatic Half-Hour';
  return 'Full Dramatic Half-Hour';
}

export function isMicroDramaRuntimeMinutes(value: unknown): value is MicroDramaRuntimeMinutes {
  return MICRO_DRAMA_RUNTIME_MINUTES.includes(Number(value) as MicroDramaRuntimeMinutes);
}

export function isStandardRuntimeMinutes(value: unknown): value is StandardRuntimeMinutes {
  return RUNTIME_MINUTES.includes(Number(value) as StandardRuntimeMinutes);
}

export function isRuntimeMinutes(value: unknown): value is RuntimeMinutes {
  return ALL_RUNTIME_MINUTES.includes(Number(value) as RuntimeMinutes);
}

export function isMicroDramaEpisodeFormat(value: unknown): boolean {
  return String(value || '').toLowerCase() === 'micro-drama';
}

export function normalizeRuntimeMinutes(value: unknown, fallback: RuntimeMinutes = 12): RuntimeMinutes {
  const n = Number(value);
  return isRuntimeMinutes(n) ? n : fallback;
}

export function runtimeChoicesFor(episodeFormat?: string | null): readonly RuntimeMinutes[] {
  return isMicroDramaEpisodeFormat(episodeFormat) ? MICRO_DRAMA_RUNTIME_MINUTES : RUNTIME_MINUTES;
}

export function defaultRuntimeMinutes(
  projectType?: string | null,
  productionFormat?: ProductionFormat | string | null,
  episodeFormat?: string | null
): RuntimeMinutes {
  if (isMicroDramaEpisodeFormat(episodeFormat)) return 2;
  const type = String(projectType || '').toLowerCase();
  const format = String(productionFormat || '').toLowerCase();
  if (type === 'commercial' || type === 'brand-fusion') return 5;
  if (type === 'anime') return 7;
  if (type === 'sitcom' || format === 'show') return 12;
  if (type === 'film') return 12;
  return 12;
}

export function resolveRuntimeFormat(
  runtimeMinutes: unknown,
  projectType?: string | null,
  productionFormat?: ProductionFormat | string | null,
  episodeFormat?: string | null
): RuntimeFormatSpec {
  const micro = isMicroDramaEpisodeFormat(episodeFormat) || isMicroDramaRuntimeMinutes(runtimeMinutes);
  if (micro) {
    const minutes: MicroDramaRuntimeMinutes = isMicroDramaRuntimeMinutes(runtimeMinutes) ? runtimeMinutes : 2;
    const base = MICRO_DRAMA_SPECS[minutes];
    return {
      ...base,
      family: 'dramatic',
    };
  }
  const fallback = defaultRuntimeMinutes(projectType, productionFormat, episodeFormat);
  const minutes = normalizeRuntimeMinutes(runtimeMinutes, fallback);
  const standardMinutes: StandardRuntimeMinutes = isStandardRuntimeMinutes(minutes) ? minutes : 12;
  const family = familyForType(projectType);
  const base = SITCOM_SPECS[standardMinutes];
  return {
    ...base,
    family,
    formatName: formatNameForFamily(base, family),
    acts: dramaticActs(base.acts, family),
    structureLine:
      family === 'sitcom'
        ? base.structureLine
        : family === 'short-form'
          ? base.structureLine.replace('Cold Open', 'Hook').replace('Tag', 'End card')
          : base.structureLine.replace('Cold Open', 'Opening').replace('Tag', 'Close'),
  };
}

export function runtimeFormatLabel(spec: RuntimeFormatSpec): string {
  return `${spec.minutes}m · ${spec.formatName}`;
}

export function buildRuntimePromptBlock(spec: RuntimeFormatSpec): string {
  const acts = spec.acts.map((act, idx) => `${idx + 1}. ${act.label}: ${act.purpose}`).join('\n');
  return [
    `Runtime: ${spec.minutes} minutes (${spec.formatName}).`,
    `Structure: ${spec.structureLine}.`,
    `Beat count: ${spec.beatCount}. Target shot count: ${spec.targetShotCount}.`,
    `Pacing: ${spec.pacingNote}`,
    'Act breakdown:',
    acts,
    `Write beats paced for a ${spec.minutes}-minute ${spec.formatName}. Do not default to a different length.`,
  ].join('\n');
}

export function buildRuntimeApiPayload(input: {
  runtimeMinutes?: unknown;
  projectType?: string | null;
  productionFormat?: ProductionFormat | string | null;
  episodeFormat?: string | null;
}): RuntimeApiPayload {
  const spec = resolveRuntimeFormat(
    input.runtimeMinutes,
    input.projectType,
    input.productionFormat,
    input.episodeFormat
  );
  return {
    runtimeMinutes: spec.minutes,
    structure: spec,
    promptBlock: buildRuntimePromptBlock(spec),
  };
}

export function applyRuntimeToSynopsis(synopsis: string, spec: RuntimeFormatSpec): string {
  const runtimeSentence = `A tight ${spec.minutes}-minute ${spec.formatName}. ${spec.structureLine}. ${spec.pacingNote}`;
  const stripped = String(synopsis || '')
    .replace(/A tight \d+-minute episode\.[^\n]*/gi, runtimeSentence)
    .replace(/Not a tidy \d+\./gi, `Not a tidy ${spec.minutes}.`)
    .replace(/\b22-minute\b/gi, `${spec.minutes}-minute`)
    .replace(/\b22-min\b/gi, `${spec.minutes}-min`);
  if (stripped.includes(`${spec.minutes}-minute ${spec.formatName}`)) return stripped;
  return `${stripped.trim()}\n\n${runtimeSentence}`.trim();
}

export function projectTypeDescription(
  projectType: string,
  runtimeMinutes?: unknown,
  episodeFormat?: string | null
): string {
  const spec = resolveRuntimeFormat(runtimeMinutes, projectType, undefined, episodeFormat);
  if (isMicroDramaEpisodeFormat(episodeFormat) || spec.formatId === 'micro-drama-episode') {
    return `${spec.minutes}-min Micro Drama. Vertical 9:16. Hook first, cliffhanger last.`;
  }
  if (projectType === 'sitcom') {
    return `${spec.minutes}-min ${spec.formatName}. Characters. Punchlines. Heart.`;
  }
  if (projectType === 'film') return `${spec.minutes}-min cinematic short. Mood, tension, payoff.`;
  if (projectType === 'commercial') return `${spec.minutes}-min brand film. Sharp, emotional, memorable.`;
  if (projectType === 'anime') return `${spec.minutes}-min stylized short. Expressive action or quiet beauty.`;
  if (projectType === 'brand-fusion') return `${spec.minutes}-min brand collision. Two worlds, one story.`;
  return `${spec.minutes}-min ${spec.formatName}.`;
}

function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

function engineTierFromInput(input: ProductionQuoteInput): QuoteEngineTier {
  const engine = String(input.engineId || '').toLowerCase();
  const quality = String(input.quality || '').toLowerCase();
  const resolution = String(input.resolution || '').toLowerCase();
  if (resolution === '1080p') return 'hero-1080';
  if (engine.includes('lite') || quality === 'draft' || resolution === '480p') return 'draft';
  return 'hero';
}

export function estimateProductionQuote(input: ProductionQuoteInput = {}): ProductionQuote {
  const spec = resolveRuntimeFormat(
    input.runtimeMinutes,
    input.projectType,
    input.productionFormat,
    input.episodeFormat
  );
  const assembledSeconds = spec.minutes * 60;
  const generatedVideoSeconds = spec.targetShotCount * spec.avgShotSeconds;
  const firstAdTokenMin = 700 + spec.beatCount * 80;
  const firstAdTokenMax = 1400 + spec.beatCount * 160;
  const firstAdUsd =
    Math.round((((firstAdTokenMin + firstAdTokenMax) / 2 / 1000) * QUOTE_LLM_USD_PER_1K_TOKENS) * 10000) / 10000;
  const draft480UsdMin = roundUsd(generatedVideoSeconds * QUOTE_DRAFT_USD_PER_SEC);
  const draft480UsdMax = roundUsd(draft480UsdMin * DRAFT_RETRY);
  const heroRate =
    engineTierFromInput(input) === 'hero-1080' ? QUOTE_HERO_1080_USD_PER_SEC : QUOTE_HERO_720_USD_PER_SEC;
  const heroUsdMin = roundUsd(generatedVideoSeconds * heroRate);
  const heroUsdMax = roundUsd(heroUsdMin * HERO_RETRY);
  const engineTier = engineTierFromInput(input);
  return {
    runtimeMinutes: spec.minutes,
    spec,
    firstAdUsd,
    firstAdUsdLabel: firstAdUsd < 0.01 ? '<$0.01' : `$${firstAdUsd.toFixed(2)}`,
    firstAdTokenMin,
    firstAdTokenMax,
    targetShotCount: spec.targetShotCount,
    assembledSeconds,
    generatedVideoSeconds,
    draft480UsdMin,
    draft480UsdMax,
    heroUsdMin,
    heroUsdMax,
    heroLabel: engineTier === 'hero-1080' ? '1080p Hero' : '720p/1080p Hero',
    engineTier,
    estimateNote:
      'Estimate only. First AD text is planning spend. Video ranges help size runtime before any render.',
  };
}

export function quoteIsMonotonic(projectType = 'sitcom'): boolean {
  const quotes = RUNTIME_MINUTES.map((minutes) =>
    estimateProductionQuote({ runtimeMinutes: minutes, projectType, quality: 'final', resolution: '720p' })
  );
  for (let i = 1; i < quotes.length; i += 1) {
    const prev = quotes[i - 1];
    const next = quotes[i];
    if (next.targetShotCount <= prev.targetShotCount) return false;
    if (next.generatedVideoSeconds <= prev.generatedVideoSeconds) return false;
    if (next.draft480UsdMin <= prev.draft480UsdMin) return false;
    if (next.heroUsdMin <= prev.heroUsdMin) return false;
    if (next.firstAdTokenMax <= prev.firstAdTokenMax) return false;
  }
  return true;
}

export type EpisodeRuntimeSuggestion = {
  minutes: RuntimeMinutes;
  label: string;
  hint: string;
};

/**
 * Three suggested time frames for each episode based on format/project type.
 */
export function suggestedEpisodeRuntimes(
  projectType?: string | null,
  productionFormat?: ProductionFormat | string | null,
  episodeFormat?: string | null
): EpisodeRuntimeSuggestion[] {
  if (isMicroDramaEpisodeFormat(episodeFormat)) {
    return [
      { minutes: 1, label: 'Tight', hint: '1m · hook in the first seconds' },
      { minutes: 2, label: 'Standard', hint: '2m · hook, turn, cliffhanger' },
    ];
  }
  const type = String(projectType || "").toLowerCase();
  if (type === "commercial" || type === "brand-fusion") {
    return [
      { minutes: 5, label: "Tight", hint: "5m · fast punchy cut" },
      { minutes: 7, label: "Standard", hint: "7m · balanced showcase" },
      { minutes: 12, label: "Extended", hint: "12m · full story arc" },
    ];
  }
  if (type === "anime") {
    return [
      { minutes: 5, label: "Short", hint: "5m · quick cold-open drop" },
      { minutes: 7, label: "Standard", hint: "7m · snappy web episode" },
      { minutes: 12, label: "Extended", hint: "12m · half-block arc" },
    ];
  }
  if (type === "film" && String(productionFormat || "").toLowerCase() !== "show") {
    return [
      { minutes: 7, label: "Short", hint: "7m · festival short" },
      { minutes: 12, label: "Standard", hint: "12m · tight three-act" },
      { minutes: 22, label: "Featurette", hint: "22m · full dramatic arc" },
    ];
  }
  return [
    { minutes: 5, label: "Short", hint: "5m · quick drop" },
    { minutes: 12, label: "Standard", hint: "12m · half-block episode" },
    { minutes: 22, label: "Full", hint: "22m · classic half-hour" },
  ];
}

export function resolveEpisodeRuntimeMinutes(
  episode: { runtimeMinutes?: unknown } | null | undefined,
  project: {
    type?: string | null;
    format?: ProductionFormat | string | null;
    generationSettings?: { runtimeMinutes?: unknown; episodeFormat?: unknown } | null;
  }
): RuntimeMinutes {
  const episodeFormat =
    typeof project.generationSettings?.episodeFormat === 'string'
      ? project.generationSettings.episodeFormat
      : undefined;
  const fallback = normalizeRuntimeMinutes(
    project.generationSettings?.runtimeMinutes,
    defaultRuntimeMinutes(project.type, project.format, episodeFormat)
  );
  const resolved = normalizeRuntimeMinutes(episode?.runtimeMinutes, fallback);
  if (isMicroDramaEpisodeFormat(episodeFormat) && !isMicroDramaRuntimeMinutes(resolved)) {
    return 2;
  }
  return resolved;
}
