import { createHash, randomUUID } from 'crypto';
import {
  AUTHORSHIP_HASH_ALG,
  AUTHORSHIP_SCHEMA,
  type AuthorshipActor,
  type AuthorshipCrewCredit,
  type AuthorshipEvent,
  type AuthorshipEventDraft,
  type AuthorshipEventType,
  type AuthorshipManifest,
  type AuthorshipManifestBody,
  type AuthorshipStudioIdentity,
} from '@/lib/authorship-types';

export {
  AUTHORSHIP_HASH_ALG,
  AUTHORSHIP_SCHEMA,
  type AuthorshipActor,
  type AuthorshipCrewCredit,
  type AuthorshipEvent,
  type AuthorshipEventDraft,
  type AuthorshipEventType,
  type AuthorshipManifest,
  type AuthorshipManifestBody,
  type AuthorshipStudioIdentity,
};

type SceneLike = { id?: string; number?: number; title?: string; logline?: string; shotIds?: string[] };
type EpisodeLike = { id?: string; number?: number; title?: string; logline?: string; sceneIds?: string[] };
type PlateLike = { id?: string; kind?: string; label?: string; imageUrl?: string };
type BreakLike = {
  id?: string;
  commercialId?: string;
  slot?: string;
  afterShotId?: string;
  afterSceneId?: string;
  enabled?: boolean;
  order?: number;
};
type ShotLike = {
  id?: string;
  number?: number;
  description?: string;
  camera?: string;
  dialogue?: string;
  framePromptOverride?: string;
  videoPromptOverride?: string;
  lockedFramePrompt?: string;
  lockedVideoPrompt?: string;
  lastFrameUrl?: string;
  keyframes?: Array<{ imageUrl?: string; timestampSec?: number }>;
  rangeEdit?: { startSec?: number; endSec?: number; status?: string; note?: string };
  shotKind?: string;
  isTransition?: boolean;
};

export type ProjectAuthorshipSnapshot = {
  title?: string;
  scenes?: unknown[];
  episodes?: unknown[];
  shots?: unknown[];
  assetRig?: { plates?: unknown[]; lastFrameUrl?: string; keyframes?: unknown[] } | null;
  commercialBreaks?: unknown[];
};

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] === undefined) continue;
      out[key] = sortValue(obj[key]);
    }
    return out;
  }
  return value;
}

export function normalizeTrail(raw: unknown): AuthorshipEvent[] {
  if (!Array.isArray(raw)) return [];
  const events: AuthorshipEvent[] = [];
  raw.forEach((item, idx) => {
    const row = item as Partial<AuthorshipEvent>;
    if (!row || typeof row !== 'object') return;
    const type = String(row.type || '') as AuthorshipEventType;
    if (!type) return;
    events.push({
      id: String(row.id || `evt-${idx}`),
      at: toIso(row.at) || new Date(0).toISOString(),
      type,
      summary: String(row.summary || type),
      actor: row.actor
        ? {
            userId: row.actor.userId ? String(row.actor.userId) : undefined,
            username: row.actor.username ? String(row.actor.username) : undefined,
          }
        : undefined,
      payload: row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : undefined,
      prevHash: row.prevHash ? String(row.prevHash) : undefined,
      eventHash: row.eventHash ? String(row.eventHash) : undefined,
    });
  });
  return events;
}

export function appendAuthorshipEvents(
  existing: unknown,
  drafts: AuthorshipEventDraft[],
  actor?: AuthorshipActor
): AuthorshipEvent[] {
  const trail = chainTrail(normalizeTrail(existing));
  let prevHash = trail.length ? trail[trail.length - 1].eventHash || genesisHash() : genesisHash();

  for (const draft of drafts) {
    const event: AuthorshipEvent = {
      id: randomUUID(),
      at: draft.at || new Date().toISOString(),
      type: draft.type,
      summary: draft.summary,
      actor: actor?.username ? { username: actor.username } : undefined,
      payload: draft.payload,
      prevHash,
    };
    event.eventHash = hashEvent(event);
    prevHash = event.eventHash;
    trail.push(event);
  }
  return trail;
}

export function chainTrail(events: AuthorshipEvent[]): AuthorshipEvent[] {
  let prevHash = genesisHash();
  return events.map((event) => {
    const next: AuthorshipEvent = { ...event, prevHash };
    next.eventHash = hashEvent(next);
    prevHash = next.eventHash;
    return next;
  });
}

export function genesisHash(): string {
  return sha256Hex('moviedirector.authorship.genesis');
}

function hashEvent(event: AuthorshipEvent): string {
  return sha256Hex(
    canonicalJson({
      id: event.id,
      at: event.at,
      type: event.type,
      summary: event.summary,
      actor: event.actor || null,
      payload: event.payload || null,
      prevHash: event.prevHash || genesisHash(),
    })
  );
}

export function fingerprintManifestBody(body: AuthorshipManifestBody): string {
  return sha256Hex(canonicalJson(body));
}

export function buildAuthorshipManifest(input: {
  projectId: string;
  title?: string;
  format?: string;
  type?: string;
  logline?: string;
  published?: boolean;
  studio: AuthorshipStudioIdentity;
  crew?: unknown;
  events: unknown;
}): AuthorshipManifest {
  const events = chainTrail(normalizeTrail(input.events)).map(stripPrivateActor);
  const body: AuthorshipManifestBody = {
    schema: AUTHORSHIP_SCHEMA,
    projectId: String(input.projectId),
    title: String(input.title || 'Untitled'),
    format: String(input.format || 'movie'),
    type: String(input.type || 'film'),
    logline: String(input.logline || ''),
    published: Boolean(input.published),
    studio: {
      username: String(input.studio.username || 'unknown'),
      studioName: String(input.studio.studioName || input.studio.displayName || input.studio.username || 'Studio'),
      displayName: input.studio.displayName ? String(input.studio.displayName) : undefined,
    },
    crew: normalizeCrew(input.crew),
    events,
  };
  return {
    ...body,
    eventCount: events.length,
    fingerprint: {
      algorithm: AUTHORSHIP_HASH_ALG,
      value: fingerprintManifestBody(body),
      canonicalization: 'sorted-keys-json',
    },
  };
}

export function verifyAuthorshipManifest(manifest: AuthorshipManifest): boolean {
  const { eventCount: _eventCount, fingerprint, ...body } = manifest;
  void _eventCount;
  if (!fingerprint || fingerprint.algorithm !== AUTHORSHIP_HASH_ALG) return false;
  const chained = chainTrail(normalizeTrail(body.events));
  if (chained.some((event, idx) => event.eventHash !== body.events[idx]?.eventHash)) return false;
  return fingerprintManifestBody({ ...body, events: chained.map(stripPrivateActor) }) === fingerprint.value;
}

export function baselineCreatedEvent(createdAt?: Date | string | null): AuthorshipEventDraft {
  return {
    type: 'project_created',
    summary: 'Production opened in the studio',
    at: toIso(createdAt) || new Date().toISOString(),
    payload: { source: 'baseline' },
  };
}

export function diffProjectAuthorship(
  before: ProjectAuthorshipSnapshot,
  after: ProjectAuthorshipSnapshot
): AuthorshipEventDraft[] {
  const events: AuthorshipEventDraft[] = [];

  diffNamedBeats(asScenes(before.scenes), asScenes(after.scenes), 'scene', events);
  diffNamedBeats(asEpisodes(before.episodes), asEpisodes(after.episodes), 'episode', events);
  diffShots(asShots(before.shots), asShots(after.shots), events);
  diffPlates(asPlates(before.assetRig?.plates), asPlates(after.assetRig?.plates), events);
  diffBreaks(asBreaks(before.commercialBreaks), asBreaks(after.commercialBreaks), events);

  const beforePins = pinSignature(before);
  const afterPins = pinSignature(after);
  if (afterPins && afterPins !== beforePins) {
    events.push({
      type: 'frame_pin',
      summary: 'Frame pins updated for continuity',
      payload: { pins: afterPins },
    });
  }

  return events;
}

function diffNamedBeats(
  before: Array<SceneLike | EpisodeLike>,
  after: Array<SceneLike | EpisodeLike>,
  kind: 'scene' | 'episode',
  events: AuthorshipEventDraft[]
) {
  const prev = new Map(before.filter((row) => row.id).map((row) => [String(row.id), row]));
  for (const row of after) {
    if (!row.id) continue;
    const prior = prev.get(String(row.id));
    if (!prior) {
      events.push({
        type: kind === 'scene' ? 'scene_added' : 'episode_added',
        summary: `${kind === 'scene' ? 'Scene' : 'Episode'} added: ${row.title || row.number || row.id}`,
        payload: { id: row.id, number: row.number, title: row.title },
      });
      continue;
    }
    if (prior.title !== row.title || prior.logline !== row.logline) {
      events.push({
        type: kind === 'scene' ? 'scene_edited' : 'episode_edited',
        summary: `${kind === 'scene' ? 'Scene' : 'Episode'} edited: ${row.title || row.number || row.id}`,
        payload: { id: row.id, title: row.title, logline: row.logline },
      });
    }
  }
}

function diffShots(before: ShotLike[], after: ShotLike[], events: AuthorshipEventDraft[]) {
  const prev = new Map(before.filter((row) => row.id).map((row) => [String(row.id), row]));
  for (const shot of after) {
    if (!shot.id) continue;
    const prior = prev.get(String(shot.id));
    if (!prior) {
      const reinsert = Boolean(shot.isTransition || shot.shotKind === 'transition' || shot.rangeEdit);
      events.push({
        type: reinsert ? 'shot_reinsert' : 'shot_added',
        summary: reinsert
          ? `Surgical shot re-inserted: #${shot.number || '?'}`
          : `Shot added: #${shot.number || '?'}`,
        payload: { id: shot.id, number: shot.number, description: shot.description },
      });
      continue;
    }
    const edited =
      prior.description !== shot.description ||
      prior.camera !== shot.camera ||
      prior.dialogue !== shot.dialogue ||
      prior.framePromptOverride !== shot.framePromptOverride ||
      prior.videoPromptOverride !== shot.videoPromptOverride ||
      prior.lockedFramePrompt !== shot.lockedFramePrompt ||
      prior.lockedVideoPrompt !== shot.lockedVideoPrompt;
    if (edited) {
      events.push({
        type: 'shot_edited',
        summary: `Shot edited: #${shot.number || '?'}`,
        payload: { id: shot.id, number: shot.number },
      });
    }
    const priorStatus = prior.rangeEdit?.status;
    const nextStatus = shot.rangeEdit?.status;
    if (shot.rangeEdit && (priorStatus !== nextStatus || canonicalJson(prior.rangeEdit || {}) !== canonicalJson(shot.rangeEdit))) {
      events.push({
        type: 'shot_reinsert',
        summary:
          nextStatus === 'replaced'
            ? `Surgical patch replaced on shot #${shot.number || '?'}`
            : `Surgical patch logged on shot #${shot.number || '?'}`,
        payload: { id: shot.id, rangeEdit: shot.rangeEdit },
      });
    }
  }
}

function diffPlates(before: PlateLike[], after: PlateLike[], events: AuthorshipEventDraft[]) {
  const prev = new Map(before.filter((row) => row.id).map((row) => [String(row.id), row]));
  const nextIds = new Set(after.filter((row) => row.id).map((row) => String(row.id)));
  for (const plate of after) {
    if (!plate.id) continue;
    const prior = prev.get(String(plate.id));
    if (!prior) {
      events.push({
        type: 'plate_attached',
        summary: `Continuity Lock plate attached: ${plate.label || plate.kind || plate.id}`,
        payload: { id: plate.id, kind: plate.kind, label: plate.label, imageUrl: plate.imageUrl || '' },
      });
      continue;
    }
    if (prior.kind !== plate.kind || prior.label !== plate.label || prior.imageUrl !== plate.imageUrl) {
      events.push({
        type: 'plate_updated',
        summary: `Continuity Lock plate updated: ${plate.label || plate.kind || plate.id}`,
        payload: { id: plate.id, kind: plate.kind, label: plate.label, imageUrl: plate.imageUrl || '' },
      });
    }
  }
  for (const plate of before) {
    if (plate.id && !nextIds.has(String(plate.id))) {
      events.push({
        type: 'plate_removed',
        summary: `Continuity Lock plate removed: ${plate.label || plate.kind || plate.id}`,
        payload: { id: plate.id, kind: plate.kind, label: plate.label },
      });
    }
  }
}

function diffBreaks(before: BreakLike[], after: BreakLike[], events: AuthorshipEventDraft[]) {
  const prev = new Map(before.filter((row) => row.id).map((row) => [String(row.id), row]));
  for (const br of after) {
    if (!br.id) continue;
    const prior = prev.get(String(br.id));
    if (!prior) {
      events.push({
        type: 'commercial_break_attached',
        summary: `Sponsor ${br.slot || 'midroll'} attached`,
        payload: {
          id: br.id,
          commercialId: br.commercialId,
          slot: br.slot,
          afterShotId: br.afterShotId,
          afterSceneId: br.afterSceneId,
        },
      });
      continue;
    }
    if (canonicalJson(prior) !== canonicalJson(br)) {
      events.push({
        type: 'commercial_break_updated',
        summary: `Sponsor ${br.slot || 'break'} updated`,
        payload: { id: br.id, commercialId: br.commercialId, slot: br.slot, enabled: br.enabled },
      });
    }
  }
}

function pinSignature(snapshot: ProjectAuthorshipSnapshot): string {
  const shots = asShots(snapshot.shots).map((shot) => ({
    id: shot.id,
    lastFrameUrl: shot.lastFrameUrl || '',
    keyframes: shot.keyframes || [],
  }));
  return canonicalJson({
    lastFrameUrl: snapshot.assetRig?.lastFrameUrl || '',
    keyframes: snapshot.assetRig?.keyframes || [],
    shots,
  });
}

function normalizeCrew(raw: unknown): AuthorshipCrewCredit[] {
  if (!Array.isArray(raw)) return [];
  const credits: AuthorshipCrewCredit[] = [];
  for (const item of raw) {
    const row = item as Partial<AuthorshipCrewCredit>;
    const name = String(row?.name || '').trim();
    const role = String(row?.role || '').trim();
    if (!name || !role) continue;
    credits.push({
      name,
      role,
      username: row.username ? String(row.username) : undefined,
    });
  }
  return credits.sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}

function stripPrivateActor(event: AuthorshipEvent): AuthorshipEvent {
  if (!event.actor) return event;
  return {
    ...event,
    actor: event.actor.username ? { username: event.actor.username } : undefined,
  };
}

function asScenes(raw: unknown): SceneLike[] {
  return Array.isArray(raw) ? (raw as SceneLike[]) : [];
}
function asEpisodes(raw: unknown): EpisodeLike[] {
  return Array.isArray(raw) ? (raw as EpisodeLike[]) : [];
}
function asShots(raw: unknown): ShotLike[] {
  return Array.isArray(raw) ? (raw as ShotLike[]) : [];
}
function asPlates(raw: unknown): PlateLike[] {
  return Array.isArray(raw) ? (raw as PlateLike[]) : [];
}
function asBreaks(raw: unknown): BreakLike[] {
  return Array.isArray(raw) ? (raw as BreakLike[]) : [];
}

function toIso(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}
