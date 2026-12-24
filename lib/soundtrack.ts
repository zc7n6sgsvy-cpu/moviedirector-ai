/**
 * Soundtrack Power — client-safe types, drama soundtrack presets, validation,
 * scene-mood suggestions, and per-scene on/off resolution.
 * Pure data + deterministic helpers. No server imports, no external APIs.
 */

export type SoundtrackSlot = 'opening' | 'mid' | 'ending';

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
};

export type SoundtrackPlan = {
  opening?: SoundtrackCue;
  mid: SoundtrackCue[];
  ending?: SoundtrackCue;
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
    slots: ['opening', 'mid', 'ending'],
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
    slots: ['opening', 'mid'],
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
    slots: ['opening', 'mid', 'ending'],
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
    slots: ['ending'],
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
  if (/^https:\/\//i.test(url) || /^data:audio\//i.test(url)) return url.slice(0, 4_000_000);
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
    : slot === 'ending'
      ? 'quiet-ending'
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
  return cue;
}

/** Normalize a whole plan; unknown presets fall back to safe defaults, junk is dropped. */
export function normalizeSoundtrackPlan(raw: unknown): SoundtrackPlan {
  const plan: SoundtrackPlan = { mid: [] };
  if (!raw || typeof raw !== 'object') return plan;
  const p = raw as Record<string, unknown>;
  const opening = normalizeSoundtrackCue(p.opening, 'opening');
  if (opening) plan.opening = opening;
  if (Array.isArray(p.mid)) {
    p.mid.slice(0, MAX_MID_CUES).forEach((row, i) => {
      const cue = normalizeSoundtrackCue(row, 'mid', i);
      if (cue) plan.mid.push(cue);
    });
  }
  const ending = normalizeSoundtrackCue(p.ending, 'ending');
  if (ending) plan.ending = ending;
  return plan;
}

export function soundtrackPlanHasMusic(plan: SoundtrackPlan | undefined | null): boolean {
  if (!plan) return false;
  return Boolean(
    (plan.opening && plan.opening.enabled) ||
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

export function makeSlotCue(slot: 'opening' | 'ending', presetId?: SoundtrackPresetId): SoundtrackCue {
  const id = presetId || suggestSoundtrackForScene({}, { slot }).presetId;
  const preset = getSoundtrackPreset(id);
  return {
    id: `${slot}-theme`,
    slot,
    enabled: true,
    presetId: preset.id,
    intensity: preset.defaultIntensity,
    duckUnderDialogue: preset.defaultDuckUnderDialogue,
    loop: slot === 'ending' ? true : undefined,
    fadeInSec: slot === 'ending' ? 1 : 0.2,
    fadeOutSec: slot === 'ending' ? 2 : 1.5,
  };
}
