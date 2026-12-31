import type { Character, Project, Shot } from '@/lib/types';
import { MAX_VIDEO_REFERENCE_IMAGES_15 } from '@/lib/video/types';
import { isHttpsUrl } from '@/lib/safe-url';
import { sanitizeFileId, type CharacterBankRecord, type LocationBankRecord, type PropBankRecord } from '@/lib/identity-banks';
import { imageTagOffset } from '@/lib/video/xai-payload';
import {
  lockedCastSideDetailsRestatement,
  withCharacterReferenceSheetRules,
} from '@/lib/character-sheet-rules';

export type PlannedRef = {
  role: string;
  label: string;
  url?: string;
  fileId?: string;
  priority: number;
};

export type ReferencePlan = {
  refs: PlannedRef[];
  prompt: string;
  lockBlock: string;
  firstFrameUrl?: string;
  firstFrameFileId?: string;
};

const ROLE_PRIORITY: Record<string, number> = {
  character_turnaround_sheet: 5,
  character_front_neutral: 10,
  character_wardrobe: 20,
  character_three_quarter: 30,
  character_front_smile: 40,
  character_micro_detail: 50,
  location_establishing: 60,
  location_angle: 70,
  prop: 80,
  prior_shot: 90,
  style: 100,
  plate: 110,
};

function mediaKey(ref: { url?: string; fileId?: string }) {
  return ref.fileId || (ref.url ? ref.url.split('?')[0] : '');
}

function pushRef(queue: PlannedRef[], ref: PlannedRef) {
  if (!ref.fileId && !(ref.url && isHttpsUrl(ref.url))) return;
  queue.push(ref);
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function resolvePromptMentions(
  prompt: string,
  banks: {
    characters?: Array<{ name: string }>;
    locations?: Array<{ name: string }>;
    props?: Array<{ name: string }>;
  }
): { prompt: string; characterNames: string[]; locationNames: string[]; propNames: string[] } {
  const characterNames: string[] = [];
  const locationNames: string[] = [];
  const propNames: string[] = [];
  const resolved = prompt.replace(/@(Character|Location|Prop)?:?([A-Za-z][\w-]*)/g, (full, kind, raw) => {
    const needle = slug(String(raw || ''));
    const matchName = (rows?: Array<{ name: string }>) =>
      rows?.find((row) => slug(row.name) === needle || slug(row.name).includes(needle));
    if (!kind || kind === 'Character') {
      const hit = matchName(banks.characters);
      if (hit) {
        characterNames.push(hit.name);
        return hit.name;
      }
    }
    if (!kind || kind === 'Location') {
      const hit = matchName(banks.locations);
      if (hit) {
        locationNames.push(hit.name);
        return hit.name;
      }
    }
    if (!kind || kind === 'Prop') {
      const hit = matchName(banks.props);
      if (hit) {
        propNames.push(hit.name);
        return hit.name;
      }
    }
    return full;
  });
  return { prompt: resolved, characterNames, locationNames, propNames };
}

function characterPlates(character: Character, bank?: CharacterBankRecord): PlannedRef[] {
  const refs: PlannedRef[] = [];
  const plates = bank?.plates?.length
    ? bank.plates
    : [
        character.referenceImageUrl
          ? { role: 'front_neutral', imageUrl: character.referenceImageUrl }
          : null,
        ...(character.visualReferenceUrls || []).map((imageUrl, idx) => ({
          role: idx === 0 ? 'three_quarter' : 'wardrobe',
          imageUrl,
        })),
      ].filter(Boolean);
  for (const plate of plates as Array<{ role?: string; imageUrl?: string; fileId?: string }>) {
    const role = `character_${plate.role || 'front_neutral'}`;
    pushRef(refs, {
      role,
      label: `LOCKED CHARACTER "${character.name}" ${plate.role || 'front_neutral'}`,
      url: plate.imageUrl,
      fileId: sanitizeFileId(plate.fileId) || (plate.role === 'front_neutral' ? bank?.fileId : undefined),
      priority: ROLE_PRIORITY[role] || 55,
    });
  }
  return refs;
}

export function planGrok15References(opts: {
  project: Project;
  shot: Shot;
  prompt: string;
  characterBanks?: CharacterBankRecord[];
  locationBanks?: LocationBankRecord[];
  propBanks?: PropBankRecord[];
  maxSlots?: number;
}): ReferencePlan {
  const maxSlots = opts.maxSlots ?? MAX_VIDEO_REFERENCE_IMAGES_15;
  const mentions = resolvePromptMentions(opts.prompt, {
    characters: [
      ...(opts.project.characters || []),
      ...(opts.characterBanks || []),
    ],
    locations: [
      ...(opts.project.environments || []),
      ...(opts.locationBanks || []),
    ],
    props: opts.propBanks || opts.project.props || [],
  });

  const mentionedChars = new Set(mentions.characterNames.map(slug));
  const mentionedLocs = new Set(mentions.locationNames.map(slug));
  const mentionedProps = new Set(mentions.propNames.map(slug));

  const cast = (opts.project.characters || []).filter(
    (character) =>
      (opts.shot.characterIds || []).includes(character.id) || mentionedChars.has(slug(character.name))
  );
  const envId = opts.shot.environmentId || opts.project.defaultEnvironmentId;
  const env =
    (opts.project.environments || []).find((row) => row.id === envId) ||
    (opts.project.environments || []).find((row) => mentionedLocs.has(slug(row.name)));

  const queue: PlannedRef[] = [];
  for (const character of cast) {
    const bank = (opts.characterBanks || []).find(
      (row) => row.id === character.packId || slug(row.name) === slug(character.name)
    );
    queue.push(...characterPlates(character, bank));
  }

  if (env) {
    const bank = (opts.locationBanks || []).find(
      (row) => row.id === env.packId || slug(row.name) === slug(env.name)
    );
    pushRef(queue, {
      role: 'location_establishing',
      label: `LOCKED LOCATION "${env.name}" empty wide establishing plate`,
      url: bank?.establishingUrl || env.referenceImageUrl,
      fileId: bank?.establishingFileId,
      priority: ROLE_PRIORITY.location_establishing,
    });
    for (const url of env.visualReferenceUrls || []) {
      pushRef(queue, {
        role: 'location_angle',
        label: `LOCKED LOCATION "${env.name}" angle plate`,
        url,
        priority: ROLE_PRIORITY.location_angle,
      });
    }
    for (const plate of bank?.anglePlates || []) {
      pushRef(queue, {
        role: 'location_angle',
        label: `LOCKED LOCATION "${env.name}" ${plate.role}`,
        url: plate.imageUrl,
        fileId: plate.fileId,
        priority: ROLE_PRIORITY.location_angle,
      });
    }
  }

  const props = [
    ...(opts.project.props || []),
    ...(opts.propBanks || []),
  ].filter((prop) => mentionedProps.has(slug(prop.name)) || (opts.shot.propIds || []).includes(prop.id));
  for (const prop of props) {
    pushRef(queue, {
      role: 'prop',
      label: `LOCKED PROP "${prop.name}"`,
      url: 'plateUrl' in prop ? prop.plateUrl : undefined,
      fileId: 'fileId' in prop ? prop.fileId : undefined,
      priority: ROLE_PRIORITY.prop,
    });
  }

  const prior = (opts.project.shots || [])
    .filter((shot) => shot.id !== opts.shot.id && (shot.number || 0) < (opts.shot.number || 0) && shot.imageUrl)
    .sort((a, b) => (b.number || 0) - (a.number || 0))[0];
  if (prior?.imageUrl) {
    pushRef(queue, {
      role: 'prior_shot',
      label: `PRIOR SHOT #${prior.number} continuity plate`,
      url: prior.imageUrl,
      priority: ROLE_PRIORITY.prior_shot,
    });
  }

  if (opts.project.style?.referenceImageUrl) {
    pushRef(queue, {
      role: 'style',
      label: 'Style DNA plate',
      url: opts.project.style.referenceImageUrl,
      priority: ROLE_PRIORITY.style,
    });
  }

  for (const plate of opts.project.assetRig?.plates || []) {
    pushRef(queue, {
      role: 'plate',
      label: `CONTINUITY LOCK ${plate.kind} "${plate.label}"`,
      url: plate.imageUrl,
      priority: ROLE_PRIORITY.plate,
    });
  }

  queue.sort((a, b) => a.priority - b.priority);
  const firstFrameUrl = opts.shot.imageUrl && isHttpsUrl(opts.shot.imageUrl) ? opts.shot.imageUrl : undefined;
  const seen = new Set<string>();
  if (firstFrameUrl) seen.add(firstFrameUrl.split('?')[0]);
  const refs: PlannedRef[] = [];
  for (const item of queue) {
    const key = mediaKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    refs.push(item);
    if (refs.length >= maxSlots) break;
  }

  const tagOffset = imageTagOffset(Boolean(firstFrameUrl));
  const lines = refs.map(
    (ref, idx) => `<IMAGE_${idx + tagOffset}> is ${ref.label}. Match identity and materials exactly.`
  );
  if (firstFrameUrl) {
    lines.unshift('<IMAGE_0> is the pinned first frame. Begin the clip on this exact image.');
  }

  const lockedCast = cast.filter((character) => character.consistencyLock?.locked);
  const sideDetails = lockedCastSideDetailsRestatement(lockedCast);
  const lockBlock = lines.length
    ? [withCharacterReferenceSheetRules(`VISUAL LOCKS: ${lines.join(' ')}`), sideDetails]
        .filter(Boolean)
        .join(' ')
    : '';
  return {
    refs,
    firstFrameUrl,
    lockBlock,
    prompt: [mentions.prompt, lockBlock].filter(Boolean).join(' '),
  };
}

export function plannedRefsToPayload(refs: PlannedRef[]): Array<{ url?: string; file_id?: string }> {
  return refs.map((ref) => (ref.fileId ? { file_id: ref.fileId } : { url: ref.url }));
}
