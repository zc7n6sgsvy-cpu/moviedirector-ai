/**
 * Voice Library — validation, preset seeding and provider readiness.
 * Pure helpers (no DB) so routes and tests share the same rules.
 */

import { XAI_TTS_VOICES } from '@/lib/xai';
import { DEFAULT_VOICE_AXES, type VoiceAxes } from '@/lib/ensemble';
import { describeAxes } from '@/lib/voice-lab';
import type { VoiceProvider } from '@/lib/types';
import { normalizeXaiVoiceId, type XaiTtsVoiceId } from '@/lib/voice-lock';

export const VOICE_PROVIDERS: VoiceProvider[] = ['xai', 'elevenlabs', 'cartesia'];
export const MAX_LIBRARY_VOICES_PER_USER = 100;
/**
 * Official xAI TTS speech tags (verified against
 * https://docs.x.ai/developers/model-capabilities/audio/text-to-speech).
 * 14 inline tags + 12 wrapping tags; handy in sample lines.
 */
export { XAI_TTS_INLINE_TAGS, XAI_TTS_WRAPPING_TAGS } from '@/lib/voice-critique';

export type VoiceLibraryInput = {
  name: string;
  description?: string;
  provider: VoiceProvider;
  baseVoiceId: string;
  styleHint?: string;
  axes?: VoiceAxes;
  characterId?: string;
  characterName?: string;
  sampleText?: string;
  sampleAudioUrl?: string;
  isCustom: boolean;
  isDefault: boolean;
};

export type VoiceLibraryRecord = VoiceLibraryInput & {
  id: string;
  createdAt?: string;
  updatedAt?: string;
};

export class VoiceValidationError extends Error {}

function str(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  return t ? t.slice(0, max) : undefined;
}

function parseAxes(value: unknown): VoiceAxes | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const out: VoiceAxes = { ...DEFAULT_VOICE_AXES };
  for (const key of ['pitch', 'energy', 'texture', 'pace', 'attitude'] as const) {
    const n = Number(v[key]);
    if (Number.isFinite(n)) out[key] = Math.max(0, Math.min(100, Math.round(n)));
  }
  return out;
}

function safeAudioUrl(value: unknown): string | undefined {
  const s = str(value, 2_000_000);
  if (!s) return undefined;
  if (/^https:\/\//i.test(s) || /^data:audio\//i.test(s)) return s;
  return undefined;
}

/**
 * Validate a create (partial=false) or update (partial=true) payload.
 * xAI is the zero-setup default provider.
 */
export function validateVoiceInput(
  body: Record<string, unknown>,
  opts: { partial?: boolean } = {}
): Partial<VoiceLibraryInput> {
  const out: Partial<VoiceLibraryInput> = {};
  const partial = !!opts.partial;

  if (body.name !== undefined || !partial) {
    const name = str(body.name, 80);
    if (!name) throw new VoiceValidationError('Voice name is required');
    out.name = name;
  }

  if (body.provider !== undefined || !partial) {
    const p = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : 'xai';
    if (!VOICE_PROVIDERS.includes(p as VoiceProvider)) {
      throw new VoiceValidationError('provider must be one of xai, elevenlabs, cartesia');
    }
    out.provider = p as VoiceProvider;
  }

  if (body.baseVoiceId !== undefined || !partial) {
    const provider = out.provider || 'xai';
    if (provider === 'xai') {
      const base = body.baseVoiceId === undefined ? 'ara' : normalizeXaiVoiceId(body.baseVoiceId);
      if (!base) throw new VoiceValidationError('baseVoiceId must be one of ara, eve, leo, rex, sal');
      out.baseVoiceId = base;
    } else {
      const base = str(body.baseVoiceId, 80);
      if (!base) throw new VoiceValidationError('baseVoiceId is required for this provider');
      out.baseVoiceId = base;
    }
  }

  if (body.description !== undefined) out.description = str(body.description, 500);
  if (body.styleHint !== undefined) out.styleHint = str(body.styleHint, 300);
  if (body.axes !== undefined) out.axes = parseAxes(body.axes);
  if (body.characterId !== undefined) out.characterId = str(body.characterId, 80);
  if (body.characterName !== undefined) out.characterName = str(body.characterName, 80);
  if (body.sampleText !== undefined) out.sampleText = str(body.sampleText, 300);
  if (body.sampleAudioUrl !== undefined) out.sampleAudioUrl = safeAudioUrl(body.sampleAudioUrl);
  if (body.isDefault !== undefined) out.isDefault = body.isDefault === true;
  else if (!partial) out.isDefault = false;
  if (!partial) out.isCustom = body.isCustom === false ? false : true;

  // Build a style hint from description + axes when the creator didn't write one.
  if (!partial && !out.styleHint && (out.description || out.axes)) {
    out.styleHint = buildStyleHint(out.description, out.axes);
  }
  return out;
}

export function buildStyleHint(description?: string, axes?: VoiceAxes): string | undefined {
  const parts = [description?.trim(), axes ? describeAxes(axes) : ''].filter(Boolean);
  if (!parts.length) return undefined;
  return parts.join('. ').slice(0, 300);
}

export function serializeVoice(doc: Record<string, unknown>): VoiceLibraryRecord {
  const d = doc as Record<string, unknown> & { _id?: { toString(): string } };
  return {
    id: d._id ? d._id.toString() : String(d.id || ''),
    name: String(d.name || ''),
    description: (d.description as string) || undefined,
    provider: (d.provider as VoiceProvider) || 'xai',
    baseVoiceId: String(d.baseVoiceId || 'ara'),
    styleHint: (d.styleHint as string) || undefined,
    axes: (d.axes as VoiceAxes) || undefined,
    characterId: (d.characterId as string) || undefined,
    characterName: (d.characterName as string) || undefined,
    sampleText: (d.sampleText as string) || undefined,
    sampleAudioUrl: (d.sampleAudioUrl as string) || undefined,
    isCustom: d.isCustom !== false,
    isDefault: d.isDefault === true,
    createdAt: d.createdAt ? new Date(d.createdAt as string).toISOString() : undefined,
    updatedAt: d.updatedAt ? new Date(d.updatedAt as string).toISOString() : undefined,
  };
}

/** Built-in xAI presets, always available with no extra account. */
export function xaiPresetLibrary() {
  return XAI_TTS_VOICES.map((v) => ({
    id: `preset:${v.id}`,
    name: v.label,
    description: v.hint,
    provider: 'xai' as const,
    baseVoiceId: v.id as XaiTtsVoiceId,
    isCustom: false,
    isDefault: false,
    preset: true as const,
  }));
}

export type ProviderStatus = {
  id: VoiceProvider;
  label: string;
  providerReady: boolean;
  setup: 'zero-setup' | 'bring-your-own-key';
  note: string;
};

/** Honest readiness: xAI uses the server key; others need a connected key. */
export function providerStatuses(env: Record<string, string | undefined> = process.env): ProviderStatus[] {
  return [
    {
      id: 'xai',
      label: 'xAI (default)',
      providerReady: !!env.XAI_API_KEY,
      setup: 'zero-setup',
      note: 'Built-in studio voices. No extra account needed.',
    },
    {
      id: 'elevenlabs',
      label: 'ElevenLabs',
      providerReady: !!env.ELEVENLABS_API_KEY,
      setup: 'bring-your-own-key',
      note: env.ELEVENLABS_API_KEY
        ? 'Key connected, but ElevenLabs synthesis is not wired yet — voices are saved for later.'
        : 'Optional. Connect an ElevenLabs key later for more distinct character voices.',
    },
    {
      id: 'cartesia',
      label: 'Cartesia',
      providerReady: !!env.CARTESIA_API_KEY,
      setup: 'bring-your-own-key',
      note: env.CARTESIA_API_KEY
        ? 'Key connected, but Cartesia synthesis is not wired yet — voices are saved for later.'
        : 'Optional. Connect a Cartesia key later for more distinct character voices.',
    },
  ];
}

/** Load the caller's saved voices in the shape voice-lock resolution expects. */
export async function loadLibraryVoices(userId: string): Promise<import('@/lib/voice-lock').LibraryVoiceLike[]> {
  const VoiceProfile = (await import('@/models/VoiceProfile')).default;
  const docs = await VoiceProfile.find({ userId }).limit(200).lean();
  return docs.map((d) => {
    const v = serializeVoice(d as unknown as Record<string, unknown>);
    return {
      id: v.id,
      provider: v.provider,
      baseVoiceId: v.baseVoiceId,
      styleHint: v.styleHint,
      characterId: v.characterId,
      characterName: v.characterName,
      isDefault: v.isDefault,
    };
  });
}
