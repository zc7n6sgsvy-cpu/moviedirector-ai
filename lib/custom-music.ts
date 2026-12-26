/**
 * Custom show music — client-safe briefs, description parsing, and slot defaults.
 * Directors describe the music they want; the studio composes a local instrumental.
 * No paid music vendor and no extra API keys.
 */

export type MusicRole = 'opening' | 'closing' | 'trailer' | 'mid' | 'ending' | 'music-video' | 'commercial';

export type MusicKey =
  | 'C major'
  | 'G major'
  | 'F major'
  | 'A minor'
  | 'D minor'
  | 'E minor';

export type MusicInstrument = 'piano' | 'strings' | 'guitar' | 'pulse';

export type CustomMusicBrief = {
  role: MusicRole;
  description: string;
  bpm: number;
  key: MusicKey;
  mood: string;
  energy: number;
  durationSec: number;
  instrument: MusicInstrument;
};

export const MUSIC_ROLES: MusicRole[] = ['opening', 'closing', 'trailer', 'mid', 'ending', 'music-video', 'commercial'];

export const MUSIC_KEYS: MusicKey[] = ['C major', 'G major', 'F major', 'A minor', 'D minor', 'E minor'];

export const MUSIC_INSTRUMENTS: MusicInstrument[] = ['piano', 'strings', 'guitar', 'pulse'];

const ROLE_DEFAULTS: Record<MusicRole, Omit<CustomMusicBrief, 'role' | 'description'>> = {
  opening: { bpm: 76, key: 'A minor', mood: 'romantic, longing, cinematic', energy: 0.55, durationSec: 12, instrument: 'piano' },
  closing: { bpm: 68, key: 'A minor', mood: 'romantic, resolved, closing', energy: 0.42, durationSec: 12, instrument: 'piano' },
  trailer: { bpm: 108, key: 'D minor', mood: 'rising, dramatic, trailer', energy: 0.82, durationSec: 15, instrument: 'strings' },
  mid: { bpm: 72, key: 'F major', mood: 'warm, supportive, underscore', energy: 0.42, durationSec: 8, instrument: 'strings' },
  ending: { bpm: 64, key: 'C major', mood: 'resolved, warm, reflective', energy: 0.38, durationSec: 10, instrument: 'piano' },
  'music-video': { bpm: 96, key: 'A minor', mood: 'melodic, featured, music video', energy: 0.7, durationSec: 16, instrument: 'piano' },
  commercial: { bpm: 112, key: 'C major', mood: 'upbeat, clean, premium', energy: 0.72, durationSec: 15, instrument: 'pulse' },
};

export function isMusicRole(value: unknown): value is MusicRole {
  return (
    value === 'opening' ||
    value === 'closing' ||
    value === 'trailer' ||
    value === 'mid' ||
    value === 'ending' ||
    value === 'music-video' ||
    value === 'commercial'
  );
}

export function isMusicKey(value: unknown): value is MusicKey {
  return typeof value === 'string' && (MUSIC_KEYS as string[]).includes(value);
}

export function isMusicInstrument(value: unknown): value is MusicInstrument {
  return typeof value === 'string' && (MUSIC_INSTRUMENTS as string[]).includes(value);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function clampBpm(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(clamp(n, 48, 168));
}

function clampEnergy(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(clamp(n, 0, 1) * 100) / 100;
}

function clampDuration(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.round(clamp(n, 4, 24) * 10) / 10;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function hasAny(text: string, words: string[]): boolean {
  return words.some((word) => new RegExp(`(?:^|[^a-z])${word}(?:$|[^a-z])`, 'i').test(text));
}

/** Turn a director's free-text note into a playable brief, then apply explicit overrides. */
export function parseMusicDescription(
  description: unknown,
  role: MusicRole,
  overrides?: Partial<CustomMusicBrief>
): CustomMusicBrief {
  const defaults = ROLE_DEFAULTS[role];
  const text = cleanText(description, 600);
  const lower = text.toLowerCase();
  const brief: CustomMusicBrief = {
    role,
    description: text,
    bpm: defaults.bpm,
    key: defaults.key,
    mood: defaults.mood,
    energy: defaults.energy,
    durationSec: defaults.durationSec,
    instrument: defaults.instrument,
  };

  if (hasAny(lower, ['romance', 'romantic', 'love', 'longing', 'soap', 'heart', 'tender', 'yearning'])) {
    brief.key = 'A minor';
    brief.mood = 'romantic, longing, cinematic';
    brief.instrument = 'piano';
    brief.bpm = role === 'trailer' ? 92 : 72;
    brief.energy = role === 'trailer' ? 0.7 : 0.5;
  }
  if (hasAny(lower, ['asian', 'drama', 'melodrama', 'soap', 'tear', 'tears'])) {
    brief.key = 'D minor';
    brief.instrument = brief.instrument === 'pulse' ? 'strings' : brief.instrument;
    brief.mood = 'melodramatic, romantic, sweeping';
  }
  if (hasAny(lower, ['anime', 'j-pop', 'jpop', 'anisong'])) {
    brief.key = 'E minor';
    brief.instrument = 'strings';
    brief.bpm = Math.max(brief.bpm, 88);
    brief.mood = 'anime, melodic, emotional';
  }
  if (hasAny(lower, ['upbeat', 'bright ad', 'commercial upbeat'])) {
    brief.key = 'C major';
    brief.instrument = 'pulse';
    brief.bpm = Math.max(brief.bpm, 118);
    brief.energy = Math.max(brief.energy, 0.8);
    brief.mood = 'upbeat, clean, commercial';
  }
  if (hasAny(lower, ['premium', 'luxury', 'elegant'])) {
    brief.key = 'F major';
    brief.instrument = 'piano';
    brief.bpm = Math.min(brief.bpm, 84);
    brief.mood = 'premium, elegant, polished';
  }
  if (hasAny(lower, ['emotional ad', 'emotional commercial', 'heartfelt'])) {
    brief.key = 'A minor';
    brief.instrument = 'piano';
    brief.mood = 'emotional, warm, commercial';
  }
  if (hasAny(lower, ['trailer', 'teaser', 'epic', 'hit', 'brass'])) {
    brief.energy = Math.max(brief.energy, 0.8);
    brief.bpm = Math.max(brief.bpm, 104);
    brief.instrument = 'strings';
    brief.mood = 'rising, dramatic, trailer';
  }
  if (hasAny(lower, ['action', 'chase', 'urgent', 'fast', 'driving'])) {
    brief.bpm = Math.max(brief.bpm, 128);
    brief.energy = Math.max(brief.energy, 0.85);
    brief.instrument = 'pulse';
  }
  if (hasAny(lower, ['mystery', 'tense', 'dark', 'shadow'])) {
    brief.key = 'E minor';
    brief.mood = 'tense, curious, nocturnal';
    brief.energy = Math.min(brief.energy, 0.55);
  }
  if (hasAny(lower, ['comedy', 'playful', 'bright', 'bounce'])) {
    brief.key = 'G major';
    brief.mood = 'playful, bright, light';
    brief.bpm = Math.max(brief.bpm, 112);
  }
  if (hasAny(lower, ['piano'])) brief.instrument = 'piano';
  if (hasAny(lower, ['string', 'strings', 'violin', 'cello']) && !hasAny(lower, ['piano'])) brief.instrument = 'strings';
  if (hasAny(lower, ['guitar', 'nylon'])) brief.instrument = 'guitar';
  if (hasAny(lower, ['slow', 'adagio', 'gentle'])) brief.bpm = Math.min(brief.bpm, 68);
  if (hasAny(lower, ['major', 'hopeful', 'uplift'])) brief.key = brief.key.endsWith('minor') ? 'C major' : brief.key;
  if (hasAny(lower, ['minor', 'sad', 'melancholy'])) brief.key = brief.key.endsWith('major') ? 'A minor' : brief.key;

  if (overrides) {
    if (typeof overrides.description === 'string') brief.description = cleanText(overrides.description, 600) || brief.description;
    if (overrides.bpm !== undefined) brief.bpm = clampBpm(overrides.bpm, brief.bpm);
    if (isMusicKey(overrides.key)) brief.key = overrides.key;
    if (typeof overrides.mood === 'string' && overrides.mood.trim()) brief.mood = cleanText(overrides.mood, 120);
    if (overrides.energy !== undefined) brief.energy = clampEnergy(overrides.energy, brief.energy);
    if (overrides.durationSec !== undefined) brief.durationSec = clampDuration(overrides.durationSec, brief.durationSec);
    if (isMusicInstrument(overrides.instrument)) brief.instrument = overrides.instrument;
  }

  brief.bpm = clampBpm(brief.bpm, defaults.bpm);
  brief.energy = clampEnergy(brief.energy, defaults.energy);
  brief.durationSec = clampDuration(brief.durationSec, defaults.durationSec);
  if (!brief.mood) brief.mood = defaults.mood;
  return brief;
}

export function defaultBriefForRole(role: MusicRole, description = ''): CustomMusicBrief {
  return parseMusicDescription(description, role);
}

export function briefFromUnknown(raw: unknown, role: MusicRole): CustomMusicBrief {
  if (!raw || typeof raw !== 'object') return defaultBriefForRole(role);
  const row = raw as Record<string, unknown>;
  return parseMusicDescription(row.description, role, {
    bpm: typeof row.bpm === 'number' ? row.bpm : undefined,
    key: isMusicKey(row.key) ? row.key : undefined,
    mood: typeof row.mood === 'string' ? row.mood : undefined,
    energy: typeof row.energy === 'number' ? row.energy : undefined,
    durationSec: typeof row.durationSec === 'number' ? row.durationSec : undefined,
    instrument: isMusicInstrument(row.instrument) ? row.instrument : undefined,
  });
}

export function roleLabel(role: MusicRole): string {
  if (role === 'opening') return 'Opening theme';
  if (role === 'closing') return 'Closing theme';
  if (role === 'trailer') return 'Trailer score';
  if (role === 'mid') return 'Episode music';
  if (role === 'music-video') return 'Music video theme';
  if (role === 'commercial') return 'Commercial ad music';
  return 'Ending theme';
}
