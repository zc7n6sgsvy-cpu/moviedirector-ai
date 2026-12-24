import { sanitizeTtsText } from '@/lib/voice-critique';
/**
 * Character-to-voice lock resolution.
 *
 * Priority (first match wins):
 *   1. Explicit shot override (one shot only — never mutates the character lock)
 *   2. Character's locked ttsVoiceId / voiceProfile.presetVoiceId / locked library profile
 *   3. User's Voice Library default association for that character (characterId or name)
 *   4. Fallback preset "ara" — only for speaking characters
 *
 * Non-speaking characters resolve to no voice at all, so they never get forced dialogue.
 */

import type { Character, Shot, ShotVoiceTrack, VoiceProvider } from '@/lib/types';

export const XAI_TTS_VOICE_IDS = ['ara', 'eve', 'leo', 'rex', 'sal'] as const;
export type XaiTtsVoiceId = (typeof XAI_TTS_VOICE_IDS)[number];
export const FALLBACK_TTS_VOICE: XaiTtsVoiceId = 'ara';

/** xAI TTS list price: $15 per 1M characters. */
export const XAI_TTS_USD_PER_MILLION_CHARS = 15;
export const MAX_TTS_CHARS = 4000;

export function isXaiVoiceId(value: unknown): value is XaiTtsVoiceId {
  return typeof value === 'string' && (XAI_TTS_VOICE_IDS as readonly string[]).includes(value.trim().toLowerCase());
}

export function normalizeXaiVoiceId(value: unknown): XaiTtsVoiceId | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  return isXaiVoiceId(v) ? (v as XaiTtsVoiceId) : undefined;
}

/**
 * Characters sent to xAI TTS: the sanitized spoken text only. styleHint is metadata and is
 * never prepended, so it is not counted (kept as an ignored parameter for callers).
 */
export function ttsCharCount(text: string, styleHint?: string): number {
  void styleHint;
  return sanitizeTtsText(text).sanitized.length;
}

/** estimatedCostUsd = chars / 1_000_000 * 15 (documented against the $15 / 1M character budget). */
export function estimateTtsCostUsd(charCount: number): number {
  const n = Math.max(0, Number(charCount) || 0);
  return Math.round((n / 1_000_000) * XAI_TTS_USD_PER_MILLION_CHARS * 1e8) / 1e8;
}

export type NonSpeakingLike = {
  nonSpeaking?: boolean;
  silent?: boolean;
  voiceRole?: string;
} | null | undefined;

export function isNonSpeakingCharacter(c: NonSpeakingLike): boolean {
  if (!c) return false;
  if (c.nonSpeaking === true || c.silent === true) return true;
  const role = (c.voiceRole || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  return role === 'non-speaking' || role === 'nonspeaking' || role === 'silent';
}

export type VoiceLockCharacter = Pick<
  Character,
  'id' | 'name' | 'ttsVoiceId' | 'voiceProfile' | 'voiceProfileId' | 'voiceProvider' | 'nonSpeaking' | 'silent' | 'voiceRole'
>;

/** Minimal shape of a saved Voice Library profile used for resolution. */
export type LibraryVoiceLike = {
  id: string;
  provider?: VoiceProvider | string;
  baseVoiceId?: string;
  styleHint?: string;
  characterId?: string;
  characterName?: string;
  isDefault?: boolean;
};

export type VoiceLockSource =
  | 'shot-override'
  | 'character-lock'
  | 'character-library-profile'
  | 'library-association'
  | 'fallback'
  | 'non-speaking';

export type ResolvedVoice = {
  speaking: boolean;
  /** xAI preset id to send to TTS, or null for non-speaking characters */
  voiceId: XaiTtsVoiceId | null;
  source: VoiceLockSource;
  voiceProfileId?: string;
  provider: VoiceProvider;
  styleHint?: string;
  /** Present when the requested/locked provider is not xAI and is not configured */
  providerNote?: string;
};

function providerOf(value: unknown): VoiceProvider {
  return value === 'elevenlabs' || value === 'cartesia' ? value : 'xai';
}

function findProfile(library: LibraryVoiceLike[], id?: string): LibraryVoiceLike | undefined {
  if (!id) return undefined;
  return library.find((v) => v.id === id);
}

function associationFor(library: LibraryVoiceLike[], character: VoiceLockCharacter): LibraryVoiceLike | undefined {
  const name = (character.name || '').trim().toLowerCase();
  const matches = library.filter(
    (v) =>
      (v.characterId && character.id && v.characterId === character.id) ||
      (!v.characterId && name && (v.characterName || '').trim().toLowerCase() === name)
  );
  return matches.find((v) => v.isDefault) || matches[0];
}

export function resolveCharacterVoice(opts: {
  character?: VoiceLockCharacter | null;
  shotOverride?: string | null;
  library?: LibraryVoiceLike[];
}): ResolvedVoice {
  const { character } = opts;
  const library = opts.library || [];

  if (isNonSpeakingCharacter(character)) {
    return { speaking: false, voiceId: null, source: 'non-speaking', provider: 'xai' };
  }

  const override = normalizeXaiVoiceId(opts.shotOverride);
  if (override) {
    return { speaking: true, voiceId: override, source: 'shot-override', provider: 'xai' };
  }
  // A shot override may also name a library profile id.
  const overrideProfile = opts.shotOverride ? findProfile(library, opts.shotOverride.trim()) : undefined;
  if (overrideProfile) {
    const v = normalizeXaiVoiceId(overrideProfile.baseVoiceId) || FALLBACK_TTS_VOICE;
    return {
      speaking: true,
      voiceId: v,
      source: 'shot-override',
      voiceProfileId: overrideProfile.id,
      provider: providerOf(overrideProfile.provider),
      styleHint: overrideProfile.styleHint,
    };
  }

  if (character) {
    const locked = normalizeXaiVoiceId(character.ttsVoiceId) || normalizeXaiVoiceId(character.voiceProfile?.presetVoiceId);
    if (locked) {
      return {
        speaking: true,
        voiceId: locked,
        source: 'character-lock',
        voiceProfileId: character.voiceProfileId,
        provider: providerOf(character.voiceProvider),
      };
    }
    const lockedProfile = findProfile(library, character.voiceProfileId);
    if (lockedProfile) {
      return {
        speaking: true,
        voiceId: normalizeXaiVoiceId(lockedProfile.baseVoiceId) || FALLBACK_TTS_VOICE,
        source: 'character-library-profile',
        voiceProfileId: lockedProfile.id,
        provider: providerOf(lockedProfile.provider),
        styleHint: lockedProfile.styleHint,
      };
    }
    const assoc = associationFor(library, character);
    if (assoc) {
      return {
        speaking: true,
        voiceId: normalizeXaiVoiceId(assoc.baseVoiceId) || FALLBACK_TTS_VOICE,
        source: 'library-association',
        voiceProfileId: assoc.id,
        provider: providerOf(assoc.provider),
        styleHint: assoc.styleHint,
      };
    }
  }

  return { speaking: true, voiceId: FALLBACK_TTS_VOICE, source: 'fallback', provider: 'xai' };
}

/**
 * Change a character's locked voice without touching any other continuity field
 * (visuals, consistency lock, memory, non-speaking flag all stay as-is).
 */
export function assignCharacterVoice<T extends VoiceLockCharacter>(
  character: T,
  voice: { ttsVoiceId?: string; voiceProfileId?: string; provider?: VoiceProvider }
): T {
  const preset = normalizeXaiVoiceId(voice.ttsVoiceId);
  return {
    ...character,
    ttsVoiceId: preset ?? character.ttsVoiceId,
    voiceProfileId: voice.voiceProfileId ?? character.voiceProfileId,
    voiceProvider: voice.provider ?? character.voiceProvider ?? 'xai',
    voiceProfile: {
      ...(character.voiceProfile || {}),
      presetVoiceId: preset ?? character.voiceProfile?.presetVoiceId ?? character.ttsVoiceId,
    },
  };
}

/**
 * Attach or replace one voice track on a shot. Tracks for other characters/lines,
 * the shot's visuals (imageUrl/videoUrl) and every other shot stay untouched.
 * A track is keyed by characterId when present, otherwise by line text.
 */
export function attachVoiceTrack<T extends Pick<Shot, 'id' | 'voiceAudioUrl' | 'voiceTracks'>>(
  shots: T[],
  shotId: string,
  track: ShotVoiceTrack
): T[] {
  return shots.map((shot) => {
    if (shot.id !== shotId) return shot;
    const existing = shot.voiceTracks || [];
    const sameKey = (t: ShotVoiceTrack) =>
      t.id === track.id ||
      (track.characterId ? t.characterId === track.characterId : !t.characterId && t.text === track.text);
    const next = [...existing.filter((t) => !sameKey(t)), track];
    return { ...shot, voiceTracks: next, voiceAudioUrl: track.audioUrl };
  });
}
