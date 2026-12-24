import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { asOptionalString, asTrimmedString } from '@/lib/input';

export const CHARACTER_PLATE_ROLES = [
  'front_neutral',
  'front_smile',
  'three_quarter',
  'wardrobe',
  'micro_detail',
] as const;

export type CharacterPlateRole = (typeof CHARACTER_PLATE_ROLES)[number];

export type BankPlate = {
  role: string;
  imageUrl: string;
  fileId?: string;
  label?: string;
};

export type WardrobeState = {
  episodeId?: string;
  label: string;
  notes?: string;
  imageUrl?: string;
};

export type CharacterBankRecord = {
  id: string;
  name: string;
  role?: string;
  description?: string;
  plates: BankPlate[];
  wardrobeStates: WardrobeState[];
  doNotChange: string[];
  voicePreset?: string;
  voiceProfileId?: string;
  voiceProvider?: 'xai' | 'elevenlabs' | 'cartesia';
  nonSpeaking?: boolean;
  fileId?: string;
  sourcePackId?: string;
};

export type LocationBankRecord = {
  id: string;
  name: string;
  placeType?: string;
  description?: string;
  establishingUrl?: string;
  establishingFileId?: string;
  anglePlates: BankPlate[];
  lighting?: string;
  timeOfDay?: string;
  doNotChange: string[];
  sourcePackId?: string;
};

export type PropBankRecord = {
  id: string;
  name: string;
  description?: string;
  plateUrl?: string;
  fileId?: string;
  doNotChange: string[];
  sourcePackId?: string;
};

const FILE_ID = /^file_[A-Za-z0-9._-]{6,120}$/;

export function sanitizeFileId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return FILE_ID.test(trimmed) ? trimmed : undefined;
}

export function sanitizePlate(raw: unknown, fallbackRole = 'front_neutral'): BankPlate | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const imageUrl = sanitizeHttpsUrl(row.imageUrl, 2000);
  if (!imageUrl) return null;
  const role = asTrimmedString(row.role, 40) || fallbackRole;
  return {
    role,
    imageUrl,
    fileId: sanitizeFileId(row.fileId),
    label: asOptionalString(row.label, 80),
  };
}

export function sanitizeStringList(value: unknown, max = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asTrimmedString(item, 200))
    .filter((item): item is string => Boolean(item))
    .slice(0, max);
}

export function sanitizeCharacterBankInput(body: Record<string, unknown>): Omit<CharacterBankRecord, 'id'> {
  const name = asTrimmedString(body.name, 80);
  if (!name) throw new Error('Character name is required');
  const plates = Array.isArray(body.plates)
    ? body.plates.map((plate) => sanitizePlate(plate)).filter((plate): plate is BankPlate => Boolean(plate)).slice(0, 8)
    : [];
  const wardrobeStates = Array.isArray(body.wardrobeStates)
    ? body.wardrobeStates
        .map((row) => {
          if (!row || typeof row !== 'object') return null;
          const item = row as Record<string, unknown>;
          const label = asTrimmedString(item.label, 80);
          if (!label) return null;
          return {
            episodeId: asOptionalString(item.episodeId, 40),
            label,
            notes: asOptionalString(item.notes, 400),
            imageUrl: sanitizeHttpsUrl(item.imageUrl, 2000),
          } satisfies WardrobeState;
        })
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .slice(0, 24)
    : [];
  return {
    name,
    role: asOptionalString(body.role, 80),
    description: asOptionalString(body.description, 2000),
    plates,
    wardrobeStates,
    doNotChange: sanitizeStringList(body.doNotChange),
    voicePreset: asOptionalString(body.voicePreset, 40),
    voiceProfileId: asOptionalString(body.voiceProfileId, 80),
    voiceProvider:
      body.voiceProvider === 'elevenlabs' || body.voiceProvider === 'cartesia' || body.voiceProvider === 'xai'
        ? body.voiceProvider
        : undefined,
    nonSpeaking: typeof body.nonSpeaking === 'boolean' ? body.nonSpeaking : undefined,
    fileId: sanitizeFileId(body.fileId),
    sourcePackId: asOptionalString(body.sourcePackId, 80),
  };
}

export function sanitizeLocationBankInput(body: Record<string, unknown>): Omit<LocationBankRecord, 'id'> {
  const name = asTrimmedString(body.name, 80);
  if (!name) throw new Error('Location name is required');
  const anglePlates = Array.isArray(body.anglePlates)
    ? body.anglePlates
        .map((plate) => sanitizePlate(plate, 'angle'))
        .filter((plate): plate is BankPlate => Boolean(plate))
        .slice(0, 8)
    : [];
  return {
    name,
    placeType: asOptionalString(body.placeType, 40),
    description: asOptionalString(body.description, 2000),
    establishingUrl: sanitizeHttpsUrl(body.establishingUrl, 2000),
    establishingFileId: sanitizeFileId(body.establishingFileId),
    anglePlates,
    lighting: asOptionalString(body.lighting, 120),
    timeOfDay: asOptionalString(body.timeOfDay, 80),
    doNotChange: sanitizeStringList(body.doNotChange),
    sourcePackId: asOptionalString(body.sourcePackId, 80),
  };
}

export function sanitizePropBankInput(body: Record<string, unknown>): Omit<PropBankRecord, 'id'> {
  const name = asTrimmedString(body.name, 80);
  if (!name) throw new Error('Prop name is required');
  return {
    name,
    description: asOptionalString(body.description, 2000),
    plateUrl: sanitizeHttpsUrl(body.plateUrl, 2000),
    fileId: sanitizeFileId(body.fileId),
    doNotChange: sanitizeStringList(body.doNotChange),
    sourcePackId: asOptionalString(body.sourcePackId, 80),
  };
}

export function characterPackToBank(pack: {
  id?: string;
  name?: string;
  role?: string;
  description?: string;
  lock?: { doNotChange?: string; referenceUrls?: string[] };
  character?: {
    ttsVoiceId?: string;
    wardrobe?: string;
    voiceProfileId?: string;
    voiceProvider?: 'xai' | 'elevenlabs' | 'cartesia';
    nonSpeaking?: boolean;
    silent?: boolean;
  };
}): Omit<CharacterBankRecord, 'id'> {
  const urls = (pack.lock?.referenceUrls || []).filter(Boolean);
  const roles = CHARACTER_PLATE_ROLES;
  return {
    name: pack.name || 'Unnamed',
    role: pack.role,
    description: pack.description,
    plates: urls.slice(0, 5).map((imageUrl, idx) => ({
      role: roles[idx] || 'front_neutral',
      imageUrl,
    })),
    wardrobeStates: pack.character?.wardrobe
      ? [{ label: 'Default wardrobe', notes: pack.character.wardrobe }]
      : [],
    doNotChange: pack.lock?.doNotChange ? [pack.lock.doNotChange] : [],
    voicePreset: pack.character?.ttsVoiceId,
    voiceProfileId: pack.character?.voiceProfileId,
    voiceProvider: pack.character?.voiceProvider,
    nonSpeaking:
      pack.character?.nonSpeaking ?? (pack.character?.silent === true ? true : undefined),
    sourcePackId: pack.id,
  };
}

export function environmentPackToBank(pack: {
  id?: string;
  name?: string;
  placeType?: string;
  description?: string;
  lighting?: string;
  lock?: { doNotChange?: string; referenceUrls?: string[] };
}): Omit<LocationBankRecord, 'id'> {
  const urls = (pack.lock?.referenceUrls || []).filter(Boolean);
  return {
    name: pack.name || 'Unnamed set',
    placeType: pack.placeType,
    description: pack.description,
    establishingUrl: urls[0],
    anglePlates: urls.slice(1).map((imageUrl) => ({ role: 'angle', imageUrl })),
    lighting: pack.lighting,
    doNotChange: pack.lock?.doNotChange ? [pack.lock.doNotChange] : [],
    sourcePackId: pack.id,
  };
}
