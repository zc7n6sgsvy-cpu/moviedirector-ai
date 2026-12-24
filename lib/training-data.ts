/**
 * Portable, vendor-neutral agent training data logging and export.
 * Failures never throw into user-facing generation flows.
 */

import { createHmac, randomUUID } from 'crypto';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import AgentTrainingEvent, {
  TRAINING_EVENT_TYPES,
  TRAINING_FEEDBACK_ACTIONS,
  TRAINING_SURFACES,
  type IAgentTrainingEvent,
  type ITrainingFeedback,
  type TrainingEventType,
  type TrainingFeedbackAction,
  type TrainingSurface,
} from '@/models/AgentTrainingEvent';

export const TRAINING_SCHEMA_VERSION = '1.0' as const;
export const SCRIPT_PRESETS_PROMPT_VERSION = 'script-presets-1.0';
export const NARRATIVE_ENGINE_PROMPT_VERSION = 'narrative-engine-1.0';
export const FIRST_AD_PROMPT_VERSION = 'first-ad-2.0';
export const DIRECTOR_CONTROLS_PROMPT_VERSION = 'director-controls-1.0';

export type TrainingChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type TrainingEventRecord = {
  schemaVersion: typeof TRAINING_SCHEMA_VERSION;
  eventId: string;
  createdAt: string;
  sessionHash: string;
  studio?: string;
  surface: TrainingSurface;
  eventType: TrainingEventType;
  mode?: string;
  presetId?: string;
  scope?: string;
  model?: string;
  promptVersion?: string;
  input?: unknown;
  output?: unknown;
  feedback?: ITrainingFeedback;
  latencyMs?: number;
};

export type LogTrainingEventInput = {
  userId: string;
  trainingDataOptOut?: boolean;
  isDemo?: boolean;
  projectId?: string;
  studio?: string;
  surface: TrainingSurface;
  eventType: TrainingEventType;
  mode?: string;
  presetId?: string;
  scope?: string;
  model?: string;
  promptVersion?: string;
  input?: unknown;
  output?: unknown;
  feedback?: ITrainingFeedback;
  latencyMs?: number;
};

export type TrainingExportFormat = 'raw' | 'sft' | 'dpo';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE =
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/g;
const URL_RE = /https?:\/\/[^\s"'<>]+/gi;
const SENSITIVE_QUERY_RE = /token|secret|password|passwd|auth|api[_-]?key|signature|sig|session|jwt|bearer|access/i;
const MAX_TEXT = 20000;

export function isTrainingSurface(value: unknown): value is TrainingSurface {
  return typeof value === 'string' && (TRAINING_SURFACES as readonly string[]).includes(value);
}

export function isTrainingEventType(value: unknown): value is TrainingEventType {
  return typeof value === 'string' && (TRAINING_EVENT_TYPES as readonly string[]).includes(value);
}

export function isTrainingFeedbackAction(value: unknown): value is TrainingFeedbackAction {
  return typeof value === 'string' && (TRAINING_FEEDBACK_ACTIONS as readonly string[]).includes(value);
}

export function isDemoTrainingSession(input: {
  isDemo?: unknown;
  projectId?: unknown;
}): boolean {
  if (input.isDemo === true) return true;
  if (typeof input.projectId === 'string' && input.projectId.startsWith('demo-')) return true;
  return false;
}

export function shouldSkipTrainingLog(input: {
  trainingDataOptOut?: boolean;
  isDemo?: boolean;
  projectId?: string;
}): boolean {
  if (input.trainingDataOptOut === true) return true;
  return isDemoTrainingSession(input);
}

function getTrainingSecret(): string {
  return (
    process.env.TRAINING_DATA_SECRET ||
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1'
      ? ''
      : 'dev-secret-change-in-prod')
  );
}

export function sessionHashForUser(userId: string): string {
  const secret = getTrainingSecret();
  if (!secret) {
    throw new Error('TRAINING_DATA_SECRET or JWT_SECRET must be set');
  }
  return createHmac('sha256', secret).update(`training:${userId}`).digest('hex');
}

function redactUrlSecrets(text: string): string {
  return text.replace(URL_RE, (raw) => {
    try {
      const url = new URL(raw);
      let changed = false;
      for (const key of [...url.searchParams.keys()]) {
        if (SENSITIVE_QUERY_RE.test(key)) {
          url.searchParams.set(key, '[redacted]');
          changed = true;
        }
      }
      return changed ? url.toString() : raw;
    } catch {
      return raw.replace(/([?&][^=\s]+)=([^&\s]+)/g, (pair, key: string) =>
        SENSITIVE_QUERY_RE.test(key) ? `${key}=[redacted]` : pair
      );
    }
  });
}

export function sanitizeForTraining(text: string): string {
  if (!text) return '';
  let next = String(text);
  next = next.replace(EMAIL_RE, '[redacted-email]');
  next = next.replace(PHONE_RE, '[redacted-phone]');
  next = redactUrlSecrets(next);
  next = next.replace(
    /([?&](?:token|secret|password|passwd|auth|api[_-]?key|signature|sig|session|jwt|bearer|access_token)=)([^&\s]+)/gi,
    '$1[redacted]'
  );
  if (next.length > MAX_TEXT) next = next.slice(0, MAX_TEXT);
  return next;
}

export function sanitizeTrainingValue(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return sanitizeForTraining(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeTrainingValue(item));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (/^(email|username|userId|password|passwordHash)$/i.test(key)) continue;
      out[key] = sanitizeTrainingValue(nested);
    }
    return out;
  }
  return undefined;
}

function asText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return sanitizeForTraining(value);
  try {
    return sanitizeForTraining(JSON.stringify(value));
  } catch {
    return '';
  }
}

function clip(value: unknown, max = 200): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return sanitizeForTraining(trimmed).slice(0, max);
}

function toIso(value: Date | string | undefined): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

export function toPublicTrainingEvent(
  doc: Partial<IAgentTrainingEvent> & {
    eventId?: string;
    createdAt?: Date | string;
    sessionHash?: string;
  }
): TrainingEventRecord {
  const feedback = doc.feedback
    ? {
        action: doc.feedback.action,
        beforeText: doc.feedback.beforeText ? sanitizeForTraining(doc.feedback.beforeText) : undefined,
        afterText: doc.feedback.afterText ? sanitizeForTraining(doc.feedback.afterText) : undefined,
        lockedBeatIds: Array.isArray(doc.feedback.lockedBeatIds)
          ? doc.feedback.lockedBeatIds.map((id) => sanitizeForTraining(String(id)).slice(0, 80))
          : undefined,
        chosenOutput: doc.feedback.chosenOutput
          ? sanitizeForTraining(doc.feedback.chosenOutput)
          : undefined,
        rejectedOutput: doc.feedback.rejectedOutput
          ? sanitizeForTraining(doc.feedback.rejectedOutput)
          : undefined,
      }
    : undefined;

  return {
    schemaVersion: TRAINING_SCHEMA_VERSION,
    eventId: String(doc.eventId || ''),
    createdAt: toIso(doc.createdAt),
    sessionHash: String(doc.sessionHash || ''),
    studio: clip(doc.studio, 40) || 'moviedirector',
    surface: (doc.surface || 'script_presets') as TrainingSurface,
    eventType: (doc.eventType || 'generation') as TrainingEventType,
    mode: clip(doc.mode, 80),
    presetId: clip(doc.presetId, 80),
    scope: clip(doc.scope, 80),
    model: clip(doc.model, 80),
    promptVersion: clip(doc.promptVersion, 80),
    input: sanitizeTrainingValue(doc.input),
    output: sanitizeTrainingValue(doc.output),
    feedback,
    latencyMs: typeof doc.latencyMs === 'number' ? doc.latencyMs : undefined,
  };
}

function promptParts(event: TrainingEventRecord): { system: string; user: string; assistant: string } {
  const input = event.input;
  let system = 'You are the directing agent for MovieDirector.ai, The Studio For Movie Directors.';
  let user = '';
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const rec = input as Record<string, unknown>;
    if (typeof rec.system === 'string' && rec.system.trim()) system = rec.system;
    if (typeof rec.user === 'string' && rec.user.trim()) user = rec.user;
    else user = asText(input);
  } else {
    user = asText(input);
  }
  const assistant =
    event.eventType === 'feedback' && event.feedback?.afterText
      ? event.feedback.afterText
      : asText(event.output);
  return {
    system: sanitizeForTraining(system),
    user: sanitizeForTraining(user),
    assistant: sanitizeForTraining(assistant),
  };
}

export function isSftReady(event: TrainingEventRecord): boolean {
  if (event.eventType !== 'generation') return false;
  const parts = promptParts(event);
  return Boolean(parts.user && parts.assistant);
}

export function dpoPair(event: TrainingEventRecord): { prompt: string; chosen: string; rejected: string } | null {
  const parts = promptParts(event);
  const prompt = parts.user || parts.system;
  const chosen = sanitizeForTraining(
    event.feedback?.chosenOutput || event.feedback?.afterText || ''
  );
  const rejected = sanitizeForTraining(
    event.feedback?.rejectedOutput || event.feedback?.beforeText || ''
  );
  if (!prompt || !chosen || !rejected || chosen === rejected) return null;
  return { prompt, chosen, rejected };
}

export function isDpoReady(event: TrainingEventRecord): boolean {
  return dpoPair(event) != null;
}

function exportMetadata(event: TrainingEventRecord): Record<string, unknown> {
  return {
    schemaVersion: event.schemaVersion,
    eventId: event.eventId,
    createdAt: event.createdAt,
    sessionHash: event.sessionHash,
    surface: event.surface,
    eventType: event.eventType,
    mode: event.mode,
    presetId: event.presetId,
    scope: event.scope,
    model: event.model,
    promptVersion: event.promptVersion,
    latencyMs: event.latencyMs,
    feedbackAction: event.feedback?.action,
  };
}

export function toSftJsonlLine(event: TrainingEventRecord): string | null {
  if (!isSftReady(event)) return null;
  const parts = promptParts(event);
  return JSON.stringify({
    messages: [
      { role: 'system', content: parts.system },
      { role: 'user', content: parts.user },
      { role: 'assistant', content: parts.assistant },
    ] satisfies TrainingChatMessage[],
    metadata: exportMetadata(event),
  });
}

export function toDpoJsonlLine(event: TrainingEventRecord): string | null {
  const pair = dpoPair(event);
  if (!pair) return null;
  return JSON.stringify({
    prompt: pair.prompt,
    chosen: pair.chosen,
    rejected: pair.rejected,
    metadata: exportMetadata(event),
  });
}

export function toRawJsonlLine(event: TrainingEventRecord): string {
  return JSON.stringify(event);
}

export function formatTrainingExportLine(
  event: TrainingEventRecord,
  format: TrainingExportFormat
): string | null {
  if (format === 'sft') return toSftJsonlLine(event);
  if (format === 'dpo') return toDpoJsonlLine(event);
  return toRawJsonlLine(event);
}

function sanitizeFeedback(feedback: ITrainingFeedback | undefined): ITrainingFeedback | undefined {
  if (!feedback || !isTrainingFeedbackAction(feedback.action)) return undefined;
  return {
    action: feedback.action,
    beforeText: feedback.beforeText ? sanitizeForTraining(feedback.beforeText) : undefined,
    afterText: feedback.afterText ? sanitizeForTraining(feedback.afterText) : undefined,
    lockedBeatIds: Array.isArray(feedback.lockedBeatIds)
      ? feedback.lockedBeatIds.map((id) => sanitizeForTraining(String(id)).slice(0, 80)).slice(0, 40)
      : undefined,
    chosenOutput: feedback.chosenOutput ? sanitizeForTraining(feedback.chosenOutput) : undefined,
    rejectedOutput: feedback.rejectedOutput ? sanitizeForTraining(feedback.rejectedOutput) : undefined,
  };
}

/**
 * Persist one training event. Never throws.
 * Returns true when a document was written.
 */
export async function logTrainingEvent(input: LogTrainingEventInput): Promise<boolean> {
  try {
    if (!input?.userId || !isTrainingSurface(input.surface) || !isTrainingEventType(input.eventType)) {
      return false;
    }
    if (shouldSkipTrainingLog(input)) return false;

    await dbConnect();

    let optedOut = input.trainingDataOptOut === true;
    if (input.trainingDataOptOut === undefined) {
      const user = await User.findById(input.userId).select('trainingDataOptOut').lean();
      optedOut = Boolean((user as { trainingDataOptOut?: boolean } | null)?.trainingDataOptOut);
    }
    if (optedOut) return false;

    const eventId = randomUUID();
    await AgentTrainingEvent.create({
      schemaVersion: TRAINING_SCHEMA_VERSION,
      eventId,
      sessionHash: sessionHashForUser(input.userId),
      studio: clip(input.studio, 40) || 'moviedirector',
      surface: input.surface,
      eventType: input.eventType,
      mode: clip(input.mode, 80),
      presetId: clip(input.presetId, 80),
      scope: clip(input.scope, 80),
      model: clip(input.model, 80),
      promptVersion: clip(input.promptVersion, 80),
      input: sanitizeTrainingValue(input.input),
      output: sanitizeTrainingValue(input.output),
      feedback: sanitizeFeedback(input.feedback),
      latencyMs:
        typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)
          ? Math.max(0, Math.round(input.latencyMs))
          : undefined,
    });
    return true;
  } catch {
    return false;
  }
}

export type TrainingExportQuery = {
  surface?: TrainingSurface;
  since?: Date;
  until?: Date;
  limit: number;
};

export function parseTrainingExportQuery(url: URL): TrainingExportQuery {
  const surfaceRaw = url.searchParams.get('surface');
  const surface = isTrainingSurface(surfaceRaw) ? surfaceRaw : undefined;
  const sinceRaw = url.searchParams.get('since');
  const untilRaw = url.searchParams.get('until');
  const since = sinceRaw ? new Date(sinceRaw) : undefined;
  const until = untilRaw ? new Date(untilRaw) : undefined;
  const limitRaw = Number(url.searchParams.get('limit') || 1000);
  const limit = Number.isFinite(limitRaw) ? Math.min(10000, Math.max(1, Math.floor(limitRaw))) : 1000;
  return {
    surface,
    since: since && !Number.isNaN(since.getTime()) ? since : undefined,
    until: until && !Number.isNaN(until.getTime()) ? until : undefined,
    limit,
  };
}

export function trainingExportFilter(query: TrainingExportQuery): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  if (query.surface) filter.surface = query.surface;
  if (query.since || query.until) {
    const createdAt: Record<string, Date> = {};
    if (query.since) createdAt.$gte = query.since;
    if (query.until) createdAt.$lte = query.until;
    filter.createdAt = createdAt;
  }
  return filter;
}

export async function collectTrainingStats(): Promise<{
  totalEvents: number;
  bySurface: Record<TrainingSurface, number>;
  byEventType: Record<TrainingEventType, number>;
  sftReadyCount: number;
  dpoReadyPairCount: number;
}> {
  await dbConnect();
  const bySurface = {
    first_ad: 0,
    script_presets: 0,
    pro_beats: 0,
    narrative_engine: 0,
    director_controls: 0,
  } satisfies Record<TrainingSurface, number>;
  const byEventType = { generation: 0, feedback: 0 } satisfies Record<TrainingEventType, number>;

  const [totalEvents, surfaceRows, typeRows] = await Promise.all([
    AgentTrainingEvent.countDocuments({}),
    AgentTrainingEvent.aggregate<{ _id: TrainingSurface; count: number }>([
      { $group: { _id: '$surface', count: { $sum: 1 } } },
    ]),
    AgentTrainingEvent.aggregate<{ _id: TrainingEventType; count: number }>([
      { $group: { _id: '$eventType', count: { $sum: 1 } } },
    ]),
  ]);

  for (const row of surfaceRows) {
    if (isTrainingSurface(row._id)) bySurface[row._id] = row.count;
  }
  for (const row of typeRows) {
    if (isTrainingEventType(row._id)) byEventType[row._id] = row.count;
  }

  let sftReadyCount = 0;
  let dpoReadyPairCount = 0;
  const cursor = AgentTrainingEvent.find({}).cursor();
  for await (const doc of cursor) {
    const event = toPublicTrainingEvent(doc);
    if (isSftReady(event)) sftReadyCount += 1;
    if (isDpoReady(event)) dpoReadyPairCount += 1;
  }

  return { totalEvents, bySurface, byEventType, sftReadyCount, dpoReadyPairCount };
}
