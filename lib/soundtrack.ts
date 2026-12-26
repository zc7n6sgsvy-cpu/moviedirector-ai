/**
 * Soundtrack Power — client-safe types, drama soundtrack presets, validation,
 * scene-mood suggestions, and per-scene on/off resolution.
 * Pure data + deterministic helpers. No server imports, no external APIs.
 */

import { briefFromUnknown } from '@/lib/custom-music';

export type SoundtrackSlot = 'opening' | 'closing' | 'trailer' | 'mid' | 'ending';

export type SoundtrackPresetId =
  | 'epic-fantasy'
  | 'emotional-slice-of-life'
  | 'high-energy-action'
  | 'mystery-drama'
  | 'intense-battle'
  | 'soft-romance'
  | 'comedy-bounce'
  | 'quiet-ending';

/** Built-in procedural bed recipe — rendered locally with ffmpeg lavfi, zero external API. */
export type ProceduralBed = {
  /** Root frequencies (Hz) layered into a chord pad / pulse. */
  frequencies: number[];
  /** Pulse rate used for rhythmic presets (Hz of the tremolo). */
  pulseHz: number;
  /** Low-pass cutoff (Hz) shaping brightness. */
  lowpassHz: number;
  /** Length of the generated loop (seconds). */
  loopSec: number;
};

export type SoundtrackPreset = {
  id: SoundtrackPresetId;
  label: string;
  blurb: string;
  bpm: number;
  mood: string;
  defaultIntensity: number;
  slots: SoundtrackSlot[];
  defaultDuckUnderDialogue: boolean;
  procedural: ProceduralBed;
  builtInFallback: true;
};

export type SoundtrackCue = {
  id: string;
  slot?: SoundtrackSlot;
  shotId?: string;
  startShotNumber?: number;
  endShotNumber?: number;
  enabled: boolean;
  audioUrl?: string;
  presetId: SoundtrackPresetId;
  intensity: number;
  duckUnderDialogue: boolean;
  loop?: boolean;
  volume?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  /** Optional explicit length (opening: seconds from t=0). */
  durationSec?: number;
  /** Director's free-text description of the music they want. */
  description?: string;
  /** Structured custom brief used to compose a local instrumental. */
  brief?: import('@/lib/custom-music').CustomMusicBrief;
  /** preset = built-in style; custom = director-described instrumental. */
  source?: 'preset' | 'custom';
  generatedAt?: string;
  /** Always false on the local composer path — no sung vocal is produced. */
  vocals?: boolean;
  /** Visual/text sponsor mention placed inside this cue. Separate from commercial spots. */
  sponsorMention?: string;
};

export type SponsorMention = {
  id: string;
  target: 'opening' | 'closing' | 'trailer' | 'mid' | 'ending' | 'music-video' | 'commercial';
  text: string;
  atSec?: number;
};

export type MusicVideoPlan = {
  videoUrl?: string;
  audioUrl?: string;
  exportUrl?: string;
  description?: string;
  durationSec?: number;
  sponsorMention?: string;
  brief?: import('@/lib/custom-music').CustomMusicBrief;
};

export type CommercialMusicPlan = {
  audioUrl?: string;
  videoUrl?: string;
  exportUrl?: string;
  tone?: 'upbeat' | 'emotional' | 'premium';
  description?: string;
  sponsorName?: string;
  sponsorMention?: string;
  durationSec?: number;
  brief?: import('@/lib/custom-music').CustomMusicBrief;
};

export type SoundtrackPlan = {
  opening?: SoundtrackCue;
  closing?: SoundtrackCue;
  trailer?: SoundtrackCue;
  mid: SoundtrackCue[];
  ending?: SoundtrackCue;
  sponsorMentions?: SponsorMention[];
  musicVideo?: MusicVideoPlan;
  commercialMusic?: CommercialMusicPlan;
};

export const SOUNDTRACK_PRESET_IDS: SoundtrackPresetId[] = [
  'epic-fantasy',
  'emotional-slice-of-life',
  'high-energy-action',
  'mystery-drama',
  'intense-battle',
  'soft-romance',
  'comedy-bounce',
  'quiet-ending',
];

export const SOUNDTRACK_PRESETS: SoundtrackPreset[] = [
  {
    id: 'epic-fantasy',
    label: 'Epic Fantasy Journey',
    blurb: 'Wide orchestral swell for title sequences and world reveals.',
    bpm: 92,
    mood: 'epic, adventurous, wondrous',
    defaultIntensity: 0.75,
    slots: ['opening', 'trailer', 'mid', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [110, 164.81, 220, 329.63], pulseHz: 1.5, lowpassHz: 3200, loopSec: 8 },
    builtInFallback: true,
  },
  {
    id: 'emotional-slice-of-life',
    label: 'Emotional Slice of Life',
    blurb: 'Warm piano-like chords for quiet character moments.',
    bpm: 72,
    mood: 'warm, tender, nostalgic',
    defaultIntensity: 0.5,
    slots: ['opening', 'mid', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [261.63, 329.63, 392, 493.88], pulseHz: 1.2, lowpassHz: 2400, loopSec: 8 },
    builtInFallback: true,
  },
  {
    id: 'high-energy-action',
    label: 'High-Energy Action',
    blurb: 'Driving pulse for chases, escapes, and momentum scenes.',
    bpm: 140,
    mood: 'driving, urgent, kinetic',
    defaultIntensity: 0.8,
    slots: ['opening', 'trailer', 'mid'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [82.41, 123.47, 164.81], pulseHz: 4.6, lowpassHz: 4000, loopSec: 6 },
    builtInFallback: true,
  },
  {
    id: 'mystery-drama',
    label: 'Mystery / Drama Tension',
    blurb: 'Low, slow tension bed for investigations and reveals.',
    bpm: 80,
    mood: 'tense, curious, suspenseful',
    defaultIntensity: 0.55,
    slots: ['opening', 'mid', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [73.42, 87.31, 110, 146.83], pulseHz: 0.7, lowpassHz: 1600, loopSec: 8 },
    builtInFallback: true,
  },
  {
    id: 'intense-battle',
    label: 'Intense Battle Climax',
    blurb: 'Heavy, fast percussion-like drive for climactic fights.',
    bpm: 160,
    mood: 'intense, aggressive, climactic',
    defaultIntensity: 0.9,
    slots: ['mid', 'ending'],
    defaultDuckUnderDialogue: false,
    procedural: { frequencies: [55, 82.41, 110, 207.65], pulseHz: 5.3, lowpassHz: 5000, loopSec: 6 },
    builtInFallback: true,
  },
  {
    id: 'soft-romance',
    label: 'Soft Dramatic Pulse',
    blurb: 'Gentle pulsing harmony for romance and longing.',
    bpm: 68,
    mood: 'romantic, soft, longing',
    defaultIntensity: 0.45,
    slots: ['opening', 'closing', 'trailer', 'mid', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [220, 277.18, 329.63, 440], pulseHz: 1.1, lowpassHz: 2200, loopSec: 8 },
    builtInFallback: true,
  },
  {
    id: 'comedy-bounce',
    label: 'Sitcom Cold-Open Bounce',
    blurb: 'Bouncy, bright motif for comedic cold opens and tags.',
    bpm: 118,
    mood: 'playful, bright, bouncy',
    defaultIntensity: 0.6,
    slots: ['opening', 'mid', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [196, 246.94, 293.66, 392], pulseHz: 3.9, lowpassHz: 4500, loopSec: 6 },
    builtInFallback: true,
  },
  {
    id: 'quiet-ending',
    label: 'Warm Credits Resolve',
    blurb: 'Slow resolving pad made to loop cleanly under a credit roll.',
    bpm: 64,
    mood: 'resolved, warm, reflective',
    defaultIntensity: 0.55,
    slots: ['closing', 'ending'],
    defaultDuckUnderDialogue: true,
    procedural: { frequencies: [130.81, 196, 261.63, 329.63], pulseHz: 0.5, lowpassHz: 2000, loopSec: 10 },
    builtInFallback: true,
  },
];

const PRESET_BY_ID = new Map(SOUNDTRACK_PRESETS.map((p) => [p.id, p]));

export function isSoundtrackPresetId(value: unknown): value is SoundtrackPresetId {
  return typeof value === 'string' && (SOUNDTRACK_PRESET_IDS as string[]).includes(value);
}

export function getSoundtrackPreset(id: unknown): SoundtrackPreset {
  return (isSoundtrackPresetId(id) && PRESET_BY_ID.get(id)) || PRESET_BY_ID.get('emotional-slice-of-life')!;
}

export function presetsForSlot(slot: SoundtrackSlot): SoundtrackPreset[] {
  return SOUNDTRACK_PRESETS.filter((p) => p.slots.includes(slot));
}

export function clamp01(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

function clampSeconds(value: unknown, fallback: number, max = 30): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, n);
}

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const url = value.trim();
  if (!url) return undefined;
  if (/^https:\/\//i.test(url) || /^data:audio\//i.test(url) || /^soundtrack-asset:[a-f0-9]{24}$/i.test(url)) {
    return url.slice(0, 4_000_000);
  }
  return undefined;
}

function cleanId(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : fallback;
}

function cleanShotNumber(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 1) return undefined;
  return Math.floor(n);
}

export const MAX_MID_CUES = 60;

/** Normalize one cue. Returns null when the input is not an object. */
export function normalizeSoundtrackCue(raw: unknown, slot: SoundtrackSlot, index = 0): SoundtrackCue | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const presetId: SoundtrackPresetId = isSoundtrackPresetId(c.presetId)
    ? c.presetId
    : slot === 'ending' || slot === 'closing'
      ? 'quiet-ending'
      : slot === 'trailer'
        ? 'high-energy-action'
        : slot === 'opening'
          ? 'soft-romance'
          : 'emotional-slice-of-life';
  const preset = getSoundtrackPreset(presetId);
  const cue: SoundtrackCue = {
    id: cleanId(c.id, `${slot}-${index + 1}`),
    slot,
    enabled: c.enabled === undefined ? true : Boolean(c.enabled),
    presetId,
    intensity: clamp01(c.intensity, preset.defaultIntensity),
    duckUnderDialogue: c.duckUnderDialogue === undefined ? preset.defaultDuckUnderDialogue : Boolean(c.duckUnderDialogue),
  };
  const audioUrl = cleanUrl(c.audioUrl);
  if (audioUrl) cue.audioUrl = audioUrl;
  if (typeof c.shotId === 'string' && c.shotId.trim()) cue.shotId = c.shotId.trim().slice(0, 120);
  const start = cleanShotNumber(c.startShotNumber);
  const end = cleanShotNumber(c.endShotNumber);
  if (start !== undefined) cue.startShotNumber = start;
  if (end !== undefined) cue.endShotNumber = Math.max(end, start ?? end);
  if (c.loop !== undefined) cue.loop = Boolean(c.loop);
  else if (slot === 'ending') cue.loop = true;
  if (c.volume !== undefined) cue.volume = clamp01(c.volume, 1);
  if (c.fadeInSec !== undefined) cue.fadeInSec = clampSeconds(c.fadeInSec, slot === 'ending' ? 1 : 0.3);
  if (c.fadeOutSec !== undefined) cue.fadeOutSec = clampSeconds(c.fadeOutSec, slot === 'opening' ? 1.5 : 1);
  if (c.durationSec !== undefined) {
    const d = clampSeconds(c.durationSec, 0, 600);
    if (d > 0) cue.durationSec = d;
  }
  if (typeof c.description === 'string' && c.description.trim()) cue.description = c.description.trim().slice(0, 600);
  if (c.source === 'custom' || c.source === 'preset') cue.source = c.source;
  if (typeof c.generatedAt === 'string' && c.generatedAt.trim()) cue.generatedAt = c.generatedAt.trim().slice(0, 40);
  cue.vocals = false;
  if (c.brief && typeof c.brief === 'object') {
    const role = slot === 'trailer' ? 'trailer' : slot === 'ending' ? 'ending' : slot === 'closing' ? 'closing' : slot === 'opening' ? 'opening' : 'mid';
    cue.brief = briefFromUnknown(c.brief, role);
  }
  if (typeof c.sponsorMention === 'string' && c.sponsorMention.trim()) cue.sponsorMention = c.sponsorMention.trim().slice(0, 160);
  return cue;
}

/** Normalize a whole plan; unknown presets fall back to safe defaults, junk is dropped. */
export function normalizeSoundtrackPlan(raw: unknown): SoundtrackPlan {
  const plan: SoundtrackPlan = { mid: [] };
  if (!raw || typeof raw !== 'object') return plan;
  const p = raw as Record<string, unknown>;
  const opening = normalizeSoundtrackCue(p.opening, 'opening');
  if (opening) plan.opening = opening;
  const closing = normalizeSoundtrackCue(p.closing, 'closing');
  if (closing) plan.closing = closing;
  const trailer = normalizeSoundtrackCue(p.trailer, 'trailer');
  if (trailer) plan.trailer = trailer;
  if (Array.isArray(p.mid)) {
    p.mid.slice(0, MAX_MID_CUES).forEach((row, i) => {
      const cue = normalizeSoundtrackCue(row, 'mid', i);
      if (cue) plan.mid.push(cue);
    });
  }
  const ending = normalizeSoundtrackCue(p.ending, 'ending');
  if (ending) plan.ending = ending;
  if (Array.isArray(p.sponsorMentions)) {
    const mentions: SponsorMention[] = [];
    p.sponsorMentions.slice(0, 12).forEach((row, index) => {
      if (!row || typeof row !== 'object') return;
      const item = row as Record<string, unknown>;
      const text = typeof item.text === 'string' ? item.text.trim().slice(0, 160) : '';
      if (!text) return;
      const allowed = ['opening', 'closing', 'trailer', 'mid', 'ending', 'music-video', 'commercial'] as const;
      const mention: SponsorMention = {
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 80) : `mention-${index + 1}`,
        target: (allowed as readonly string[]).includes(String(item.target)) ? (item.target as SponsorMention['target']) : 'opening',
        text,
      };
      if (typeof item.atSec === 'number' && item.atSec >= 0) mention.atSec = item.atSec;
      mentions.push(mention);
    });
    plan.sponsorMentions = mentions;
  }
  if (p.musicVideo && typeof p.musicVideo === 'object') {
    const mv = p.musicVideo as Record<string, unknown>;
    plan.musicVideo = {
      videoUrl: typeof mv.videoUrl === 'string' ? mv.videoUrl.slice(0, 4000) : undefined,
      audioUrl: typeof mv.audioUrl === 'string' ? mv.audioUrl.slice(0, 4_000_000) : undefined,
      exportUrl: typeof mv.exportUrl === 'string' ? mv.exportUrl.slice(0, 4_000_000) : undefined,
      description: typeof mv.description === 'string' ? mv.description.slice(0, 600) : undefined,
      durationSec: typeof mv.durationSec === 'number' ? mv.durationSec : undefined,
      sponsorMention: typeof mv.sponsorMention === 'string' ? mv.sponsorMention.slice(0, 160) : undefined,
      brief: mv.brief ? briefFromUnknown(mv.brief, 'music-video') : undefined,
    };
  }
  if (p.commercialMusic && typeof p.commercialMusic === 'object') {
    const ad = p.commercialMusic as Record<string, unknown>;
    const tone = ad.tone === 'emotional' || ad.tone === 'premium' || ad.tone === 'upbeat' ? ad.tone : 'upbeat';
    plan.commercialMusic = {
      audioUrl: typeof ad.audioUrl === 'string' ? ad.audioUrl.slice(0, 4_000_000) : undefined,
      videoUrl: typeof ad.videoUrl === 'string' ? ad.videoUrl.slice(0, 4000) : undefined,
      exportUrl: typeof ad.exportUrl === 'string' ? ad.exportUrl.slice(0, 4_000_000) : undefined,
      tone,
      description: typeof ad.description === 'string' ? ad.description.slice(0, 600) : undefined,
      sponsorName: typeof ad.sponsorName === 'string' ? ad.sponsorName.slice(0, 80) : undefined,
      sponsorMention: typeof ad.sponsorMention === 'string' ? ad.sponsorMention.slice(0, 160) : undefined,
      durationSec: typeof ad.durationSec === 'number' ? ad.durationSec : undefined,
      brief: ad.brief ? briefFromUnknown(ad.brief, 'commercial') : undefined,
    };
  }
  return plan;
}

export function soundtrackPlanHasMusic(plan: SoundtrackPlan | undefined | null): boolean {
  if (!plan) return false;
  return Boolean(
    (plan.opening && plan.opening.enabled) ||
      (plan.closing && plan.closing.enabled) ||
      (plan.trailer && plan.trailer.enabled) ||
      (plan.ending && plan.ending.enabled) ||
      (plan.mid || []).some((cue) => cue.enabled)
  );
}

export type SceneSuggestionInput = {
  id?: string;
  number?: number;
  description?: string;
  emotion?: string;
  dialogue?: string;
  voiceoverScript?: string;
  soundCues?: string;
  shotKind?: string;
  isTransition?: boolean;
};

export type SoundtrackSuggestion = {
  presetId: SoundtrackPresetId;
  label: string;
  intensity: number;
  duckUnderDialogue: boolean;
  reason: string;
};

const MOOD_RULES: Array<{ presetId: SoundtrackPresetId; words: string[]; intensity: number }> = [
  { presetId: 'intense-battle', words: ['battle', 'fight', 'clash', 'duel', 'sword', 'combat', 'climax', 'war'], intensity: 0.9 },
  { presetId: 'high-energy-action', words: ['chase', 'run', 'runs', 'escape', 'sprint', 'explosion', 'action', 'jump', 'race'], intensity: 0.8 },
  { presetId: 'mystery-drama', words: ['mystery', 'shadow', 'clue', 'investigate', 'secret', 'dark', 'suspense', 'tense', 'whisper'], intensity: 0.55 },
  { presetId: 'soft-romance', words: ['romance', 'kiss', 'love', 'romantic', 'longing', 'blush'], intensity: 0.45 },
  { presetId: 'comedy-bounce', words: ['comedy', 'funny', 'laugh', 'joke', 'gag', 'prank', 'silly', 'awkward'], intensity: 0.6 },
  { presetId: 'epic-fantasy', words: ['fantasy', 'magic', 'castle', 'dragon', 'kingdom', 'journey', 'epic', 'quest', 'hero'], intensity: 0.75 },
  { presetId: 'emotional-slice-of-life', words: ['tear', 'tears', 'cry', 'sad', 'goodbye', 'memory', 'quiet', 'home', 'gentle'], intensity: 0.5 },
];

function hasWord(text: string, word: string): boolean {
  return new RegExp(`(?:^|[^a-z])${word}(?:$|[^a-z])`, 'i').test(text);
}

/**
 * Suggest a preset + intensity + duck flag for a scene from its description, emotion,
 * dialogue presence, and position. Pure suggestion: never mutates the shot or plan.
 */
export function suggestSoundtrackForScene(
  shot: SceneSuggestionInput,
  context?: { index?: number; total?: number; slot?: SoundtrackSlot }
): SoundtrackSuggestion {
  const slot = context?.slot || 'mid';
  const text = [shot.description, shot.emotion, shot.soundCues].filter(Boolean).join(' ').toLowerCase();
  const hasDialogue = Boolean((shot.dialogue && shot.dialogue.trim()) || (shot.voiceoverScript && shot.voiceoverScript.trim()));
  const index = context?.index ?? (typeof shot.number === 'number' ? shot.number - 1 : 0);
  const total = context?.total ?? 0;

  let presetId: SoundtrackPresetId | undefined;
  let intensity = 0.5;
  let reason = '';
  for (const rule of MOOD_RULES) {
    const hit = rule.words.find((w) => hasWord(text, w));
    if (hit) {
      presetId = rule.presetId;
      intensity = rule.intensity;
      reason = `Scene reads "${hit}"`;
      break;
    }
  }
  if (!presetId) {
    if (slot === 'ending' || (total > 1 && index === total - 1 && slot !== 'opening')) {
      presetId = slot === 'ending' ? 'quiet-ending' : 'emotional-slice-of-life';
      intensity = 0.5;
      reason = 'Closing beat';
    } else if (slot === 'opening' || index === 0) {
      presetId = 'epic-fantasy';
      intensity = 0.7;
      reason = 'Opening / title position';
    } else {
      presetId = 'emotional-slice-of-life';
      intensity = 0.45;
      reason = 'Neutral scene tone';
    }
  }
  if (slot === 'ending' && !MOOD_RULES.some((r) => r.presetId === presetId && r.words.some((w) => hasWord(text, w)))) {
    presetId = 'quiet-ending';
  }
  if (hasDialogue) intensity = Math.max(0.2, intensity - 0.1);
  const preset = getSoundtrackPreset(presetId);
  return {
    presetId,
    label: preset.label,
    intensity: Math.round(intensity * 100) / 100,
    duckUnderDialogue: hasDialogue ? true : preset.defaultDuckUnderDialogue,
    reason: hasDialogue ? `${reason}; dialogue present so music ducks` : reason,
  };
}

export type ShotRef = { id: string; number: number };

/** Does a mid cue target this shot? A cue with no target applies to no shot (never blankets the episode). */
export function midCueTargetsShot(cue: SoundtrackCue, shot: ShotRef): boolean {
  if (cue.shotId) return cue.shotId === shot.id;
  if (cue.startShotNumber === undefined && cue.endShotNumber === undefined) return false;
  const start = cue.startShotNumber ?? cue.endShotNumber!;
  const end = cue.endShotNumber ?? cue.startShotNumber!;
  return shot.number >= Math.min(start, end) && shot.number <= Math.max(start, end);
}

/** Active mid cue for a shot (last matching enabled cue wins), or null when music is off for that scene. */
export function resolveSoundtrackCueForShot(
  plan: SoundtrackPlan | undefined | null,
  shot: ShotRef
): SoundtrackCue | null {
  if (!plan) return null;
  let found: SoundtrackCue | null = null;
  for (const cue of plan.mid || []) {
    if (midCueTargetsShot(cue, shot)) found = cue.enabled ? cue : null;
  }
  return found;
}

/** Turn music on/off for one scene without touching video or other cues. */
export function setSceneMusicEnabled(plan: SoundtrackPlan, shot: ShotRef, enabled: boolean): SoundtrackPlan {
  const mid = (plan.mid || []).map((cue) => (midCueTargetsShot(cue, shot) ? { ...cue, enabled } : cue));
  const targeted = mid.some((cue) => midCueTargetsShot(cue, shot));
  if (!targeted && enabled) {
    const suggestion = suggestSoundtrackForScene({ id: shot.id, number: shot.number });
    mid.push({
      id: `mid-shot-${shot.number}`,
      slot: 'mid',
      shotId: shot.id,
      startShotNumber: shot.number,
      endShotNumber: shot.number,
      enabled: true,
      presetId: suggestion.presetId,
      intensity: suggestion.intensity,
      duckUnderDialogue: suggestion.duckUnderDialogue,
    });
  }
  return { ...plan, mid };
}

/** Auto-suggest mid cues for shots that have no cue yet. Existing user choices are never overwritten. */
export function autoSuggestMidCues(
  plan: SoundtrackPlan,
  shots: Array<SceneSuggestionInput & { id: string; number: number }>
): SoundtrackPlan {
  const mid = [...(plan.mid || [])];
  shots.forEach((shot, index) => {
    if (mid.some((cue) => midCueTargetsShot(cue, shot))) return;
    const s = suggestSoundtrackForScene(shot, { index, total: shots.length, slot: 'mid' });
    mid.push({
      id: `mid-shot-${shot.number}`,
      slot: 'mid',
      shotId: shot.id,
      startShotNumber: shot.number,
      endShotNumber: shot.number,
      enabled: true,
      presetId: s.presetId,
      intensity: s.intensity,
      duckUnderDialogue: s.duckUnderDialogue,
    });
  });
  return { ...plan, mid };
}

export function makeSlotCue(slot: 'opening' | 'closing' | 'trailer' | 'ending', presetId?: SoundtrackPresetId): SoundtrackCue {
  const suggestedSlot = slot === 'trailer' || slot === 'closing' ? 'ending' : slot;
  const id = presetId || (slot === 'trailer' ? 'high-energy-action' : slot === 'closing' ? 'soft-romance' : suggestSoundtrackForScene({}, { slot: suggestedSlot === 'ending' ? 'ending' : 'opening' }).presetId);
  const preset = getSoundtrackPreset(id);
  return {
    id: `${slot}-theme`,
    slot,
    enabled: true,
    presetId: preset.id,
    intensity: preset.defaultIntensity,
    duckUnderDialogue: preset.defaultDuckUnderDialogue,
    loop: slot === 'ending' || slot === 'trailer' || slot === 'closing' ? true : undefined,
    fadeInSec: slot === 'ending' || slot === 'closing' ? 1 : 0.2,
    fadeOutSec: slot === 'ending' || slot === 'closing' ? 2 : 1.5,
    vocals: false,
  };
}
