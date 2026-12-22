/**
 * Script draft types + pure helpers for Script Presets v1.
 * Client-safe except for extractJsonValue, which is a pure parser.
 */

import { extractJsonValue } from '@/lib/discover-from-frame';
import {
  ENDING_SHAPES,
  getProBeats,
  getScriptPreset,
  isEndingShape,
  isHookPointId,
  isScriptPresetId,
  isScriptScope,
  matchPreset,
  type EndingShape,
  type HookPointId,
  type ScriptPresetId,
  type ScriptScope,
} from '@/lib/script-presets';

export type BoxKey = 'beginning' | 'middle' | 'end';

export type ScriptBox = {
  text: string;
  hookPoints: HookPointId[];
  lockedByUser?: boolean;
};

export type SceneBeatDraft = {
  number: number;
  title: string;
  summary: string;
  box?: BoxKey;
};

export type EpisodeDraft = {
  number: number;
  title: string;
  logline?: string;
  movement?: string;
  endingShape?: EndingShape;
  beginning?: string;
  middle?: string;
  end?: string;
};

export type ProBeatDraft = {
  key: string;
  label: string;
  text: string;
  lockedByUser?: boolean;
};

export type CliffhangerChain = {
  shape: EndingShape;
  seed: string;
  misread: string;
  snap: string;
  nextEpHook?: string;
  locked?: boolean;
};

export type ScriptDraft = {
  logline: string;
  title?: string;
  scope: ScriptScope;
  presetId: ScriptPresetId;
  boxes: Record<BoxKey, ScriptBox>;
  proBeatDrafts?: ProBeatDraft[];
  cliffhangerChain?: CliffhangerChain;
  sceneBeats?: SceneBeatDraft[];
  episodes?: EpisodeDraft[];
  customNote?: string;
};

export type CliffhangerAudit = {
  unearnedTwist: boolean;
  orphanedSeed: boolean;
  warnings: string[];
};

export type RefineMode = 'match' | 'custom';

export type DraftAction = 'generate' | 'refine';

export type ParseDraftContext = {
  sentence: string;
  scope: ScriptScope;
  presetId: ScriptPresetId;
  customNote?: string;
};

export type ValidatedDraftInput = {
  action: DraftAction;
  sentence: string;
  scope: ScriptScope;
  presetId: ScriptPresetId | 'auto';
  customNote: string;
  instruction: string;
  refineMode: RefineMode;
  projectId?: string;
  draft?: ScriptDraft;
  editedBoxes: BoxKey[];
  editedBeatKeys: string[];
  runtimeMinutes?: number;
};

export type ValidateDraftResult =
  | { ok: true; value: ValidatedDraftInput }
  | { ok: false; error: string };

export const BOX_KEYS: BoxKey[] = ['beginning', 'middle', 'end'];
export const SENTENCE_MAX = 400;
export const CUSTOM_NOTE_MAX = 400;
export const INSTRUCTION_MAX = 300;
export const BOX_TEXT_MAX = 4000;
export const BEAT_TEXT_MAX = 4000;
export const BEAT_LABEL_MAX = 80;
export const CHAIN_FIELD_MAX = 800;
export const SEASON_EPISODE_CAP = 12;
export const PROJECT_CONTEXT_MAX = 600;
export const PRO_BEAT_CAP = 8;

const BOX_LABELS: Record<BoxKey, string> = {
  beginning: 'BEGINNING',
  middle: 'MIDDLE',
  end: 'END',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max);
}

function normalizeHookPoints(value: unknown, fallback: HookPointId[]): HookPointId[] {
  if (!Array.isArray(value)) return [...fallback];
  const next = value.filter(isHookPointId);
  return next.length ? Array.from(new Set(next)) : [...fallback];
}

function emptyBox(hookPoints: HookPointId[]): ScriptBox {
  return { text: '', hookPoints: [...hookPoints] };
}

export function emptyProBeatDrafts(presetId: ScriptPresetId): ProBeatDraft[] {
  return getProBeats(presetId).map((beat) => ({
    key: beat.key,
    label: beat.label,
    text: '',
  }));
}

export function emptyDraft(ctx: ParseDraftContext): ScriptDraft {
  const preset = getScriptPreset(ctx.presetId);
  return {
    logline: clip(ctx.sentence, SENTENCE_MAX),
    scope: ctx.scope,
    presetId: ctx.presetId,
    customNote: ctx.customNote ? clip(ctx.customNote, CUSTOM_NOTE_MAX) : undefined,
    boxes: {
      beginning: emptyBox(preset.hooks.beginning),
      middle: emptyBox(preset.hooks.middle),
      end: emptyBox(preset.hooks.end),
    },
    proBeatDrafts: emptyProBeatDrafts(ctx.presetId),
  };
}

function parseBox(
  raw: unknown,
  fallback: ScriptBox,
  defaultHooks: HookPointId[]
): ScriptBox {
  const obj = asRecord(raw);
  if (!obj) {
    return {
      text: fallback.text,
      hookPoints: fallback.hookPoints.length ? [...fallback.hookPoints] : [...defaultHooks],
      lockedByUser: fallback.lockedByUser,
    };
  }
  const text = clip(obj.text ?? obj.script ?? obj.body ?? '', BOX_TEXT_MAX);
  return {
    text: text || fallback.text,
    hookPoints: normalizeHookPoints(obj.hookPoints ?? obj.hooks, defaultHooks),
    lockedByUser: Boolean(obj.lockedByUser ?? fallback.lockedByUser),
  };
}

function parseSceneBeats(raw: unknown): SceneBeatDraft[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  return raw.slice(0, 16).map((item, idx) => {
    const obj = asRecord(item) || {};
    const box = obj.box === 'beginning' || obj.box === 'middle' || obj.box === 'end' ? obj.box : undefined;
    return {
      number: Number.isFinite(Number(obj.number)) ? Number(obj.number) : idx + 1,
      title: clip(obj.title || `Beat ${idx + 1}`, 120),
      summary: clip(obj.summary || obj.text || obj.beat || '', 800),
      box,
    };
  });
}

function parseProBeatDrafts(
  raw: unknown,
  presetId: ScriptPresetId,
  fallback?: ProBeatDraft[]
): ProBeatDraft[] {
  const defaults = fallback?.length ? fallback : emptyProBeatDrafts(presetId);
  if (!Array.isArray(raw) || !raw.length) {
    return defaults.map((beat) => ({ ...beat }));
  }
  const byKey = new Map(defaults.map((beat) => [beat.key, beat]));
  const parsed: ProBeatDraft[] = [];
  for (const item of raw.slice(0, PRO_BEAT_CAP)) {
    const obj = asRecord(item);
    if (!obj) continue;
    const key = clip(obj.key || obj.id || '', 40);
    if (!key) continue;
    const prior = byKey.get(key);
    parsed.push({
      key,
      label: clip(obj.label || prior?.label || key, BEAT_LABEL_MAX) || key,
      text: clip(obj.text ?? obj.script ?? obj.body ?? prior?.text ?? '', BEAT_TEXT_MAX),
      lockedByUser: Boolean(obj.lockedByUser ?? prior?.lockedByUser),
    });
    byKey.delete(key);
  }
  for (const leftover of byKey.values()) {
    parsed.push({ ...leftover });
  }
  return parsed.length ? parsed : defaults.map((beat) => ({ ...beat }));
}

function parseCliffhangerChain(raw: unknown, fallback?: CliffhangerChain): CliffhangerChain | undefined {
  const obj = asRecord(raw);
  if (!obj && !fallback) return undefined;
  const source = obj || {};
  const shapeRaw = source.shape ?? fallback?.shape;
  const shape: EndingShape = isEndingShape(shapeRaw) ? shapeRaw : fallback?.shape || 'revelation';
  const seed = clip(source.seed ?? fallback?.seed ?? '', CHAIN_FIELD_MAX);
  const misread = clip(source.misread ?? fallback?.misread ?? '', CHAIN_FIELD_MAX);
  const snap = clip(source.snap ?? fallback?.snap ?? '', CHAIN_FIELD_MAX);
  const nextEpHook = clip(source.nextEpHook ?? fallback?.nextEpHook ?? '', CHAIN_FIELD_MAX);
  if (!seed && !misread && !snap && !nextEpHook && !fallback) return undefined;
  return {
    shape,
    seed,
    misread,
    snap,
    nextEpHook: nextEpHook || undefined,
    locked: Boolean(source.locked ?? fallback?.locked),
  };
}

function parseEpisodes(raw: unknown): EpisodeDraft[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  return raw.slice(0, SEASON_EPISODE_CAP).map((item, idx) => {
    const obj = asRecord(item) || {};
    return {
      number: Number.isFinite(Number(obj.number)) ? Number(obj.number) : idx + 1,
      title: clip(obj.title || `Episode ${idx + 1}`, 120),
      logline: obj.logline ? clip(obj.logline, 400) : undefined,
      movement: obj.movement ? clip(obj.movement, 40) : undefined,
      endingShape: isEndingShape(obj.endingShape) ? obj.endingShape : undefined,
      beginning: obj.beginning ? clip(obj.beginning, BOX_TEXT_MAX) : undefined,
      middle: obj.middle ? clip(obj.middle, BOX_TEXT_MAX) : undefined,
      end: obj.end ? clip(obj.end, BOX_TEXT_MAX) : undefined,
    };
  });
}

export function rotateSeasonEndingShapes(
  episodes: EpisodeDraft[],
  shapes: EndingShape[]
): EpisodeDraft[] {
  const rotation = shapes.length ? shapes : ENDING_SHAPES;
  let prev: EndingShape | undefined;
  return episodes.slice(0, SEASON_EPISODE_CAP).map((episode, idx) => {
    let shape = episode.endingShape && rotation.includes(episode.endingShape)
      ? episode.endingShape
      : rotation[idx % rotation.length];
    if (prev && shape === prev && rotation.length > 1) {
      const currentIdx = rotation.indexOf(shape);
      shape = rotation[(currentIdx + 1) % rotation.length];
      if (shape === prev) {
        shape = rotation.find((candidate) => candidate !== prev) || shape;
      }
    }
    prev = shape;
    return { ...episode, endingShape: shape };
  });
}

function coerceDraftShape(raw: unknown): Record<string, unknown> {
  const obj = asRecord(raw);
  if (obj) return obj;
  throw new Error('Script draft JSON must be an object');
}

export function parseScriptDraft(
  rawText: string,
  ctx: ParseDraftContext,
  prevDraft?: ScriptDraft
): ScriptDraft {
  const parsed = coerceDraftShape(extractJsonValue(rawText));
  const fallback = prevDraft || emptyDraft(ctx);
  const preset = getScriptPreset(ctx.presetId);
  const boxesRaw = asRecord(parsed.boxes) || parsed;

  const boxes: Record<BoxKey, ScriptBox> = {
    beginning: parseBox(boxesRaw.beginning, fallback.boxes.beginning, preset.hooks.beginning),
    middle: parseBox(boxesRaw.middle, fallback.boxes.middle, preset.hooks.middle),
    end: parseBox(boxesRaw.end, fallback.boxes.end, preset.hooks.end),
  };

  const sceneBeats = parseSceneBeats(parsed.sceneBeats ?? parsed.beats) || fallback.sceneBeats;
  let episodes = parseEpisodes(parsed.episodes) || fallback.episodes;
  if (ctx.scope === 'season') {
    const source = episodes && episodes.length ? episodes : fallback.episodes || [];
    episodes = rotateSeasonEndingShapes(source, preset.endingShapes);
  }

  const proBeatDrafts = parseProBeatDrafts(
    parsed.proBeatDrafts ?? parsed.proBeats,
    ctx.presetId,
    fallback.proBeatDrafts
  );
  const cliffhangerChain = parseCliffhangerChain(
    parsed.cliffhangerChain ?? parsed.cliffhanger,
    fallback.cliffhangerChain
  );

  return {
    logline: clip(parsed.logline || fallback.logline || ctx.sentence, SENTENCE_MAX),
    title: parsed.title ? clip(parsed.title, 120) : fallback.title,
    scope: ctx.scope,
    presetId: ctx.presetId,
    customNote: ctx.customNote ? clip(ctx.customNote, CUSTOM_NOTE_MAX) : fallback.customNote,
    boxes,
    proBeatDrafts,
    cliffhangerChain,
    sceneBeats,
    episodes: ctx.scope === 'season' ? episodes : undefined,
  };
}

function readBoxFromUnknown(raw: unknown): ScriptBox | null {
  const obj = asRecord(raw);
  if (!obj) {
    if (typeof raw === 'string') {
      return { text: clip(raw, BOX_TEXT_MAX + 1), hookPoints: [] };
    }
    return null;
  }
  return {
    text: clip(obj.text ?? '', BOX_TEXT_MAX + 1),
    hookPoints: Array.isArray(obj.hookPoints) ? obj.hookPoints.filter(isHookPointId) : [],
    lockedByUser: Boolean(obj.lockedByUser),
  };
}

export function normalizeClientDraft(raw: unknown, ctx: ParseDraftContext): ScriptDraft | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const boxesRaw = asRecord(obj.boxes);
  if (!boxesRaw) return null;
  const fallback = emptyDraft(ctx);
  const boxes = { ...fallback.boxes };
  for (const key of BOX_KEYS) {
    const box = readBoxFromUnknown(boxesRaw[key]);
    if (!box) return null;
    boxes[key] = {
      text: box.text.slice(0, BOX_TEXT_MAX),
      hookPoints: box.hookPoints.length ? box.hookPoints : fallback.boxes[key].hookPoints,
      lockedByUser: box.lockedByUser,
    };
  }
  const preset = getScriptPreset(ctx.presetId);
  let episodes = parseEpisodes(obj.episodes);
  if (ctx.scope === 'season' && episodes) {
    episodes = rotateSeasonEndingShapes(episodes, preset.endingShapes);
  }
  return {
    logline: clip(obj.logline || ctx.sentence, SENTENCE_MAX),
    title: obj.title ? clip(obj.title, 120) : undefined,
    scope: ctx.scope,
    presetId: ctx.presetId,
    customNote: ctx.customNote ? clip(ctx.customNote, CUSTOM_NOTE_MAX) : undefined,
    boxes,
    proBeatDrafts: parseProBeatDrafts(obj.proBeatDrafts ?? obj.proBeats, ctx.presetId),
    cliffhangerChain: parseCliffhangerChain(obj.cliffhangerChain ?? obj.cliffhanger),
    sceneBeats: parseSceneBeats(obj.sceneBeats),
    episodes: ctx.scope === 'season' ? episodes : undefined,
  };
}

export function validateDraftInput(body: unknown): ValidateDraftResult {
  const obj = asRecord(body);
  if (!obj) return { ok: false, error: 'Invalid JSON body' };

  const action = obj.action;
  if (action !== 'generate' && action !== 'refine') {
    return { ok: false, error: 'action must be generate or refine' };
  }

  const sentence = typeof obj.sentence === 'string' ? obj.sentence.trim() : '';
  if (!sentence) return { ok: false, error: 'sentence is required' };
  if (sentence.length > SENTENCE_MAX) return { ok: false, error: 'sentence must be 400 characters or fewer' };

  if (!isScriptScope(obj.scope)) return { ok: false, error: 'scope must be scene, episode, or season' };

  const presetRaw = obj.presetId == null || obj.presetId === '' ? 'auto' : obj.presetId;
  if (presetRaw !== 'auto' && !isScriptPresetId(presetRaw)) {
    return { ok: false, error: 'presetId must be auto or a known preset' };
  }

  const customNote = typeof obj.customNote === 'string' ? obj.customNote.trim() : '';
  if (customNote.length > CUSTOM_NOTE_MAX) {
    return { ok: false, error: 'customNote must be 400 characters or fewer' };
  }

  const instruction = typeof obj.instruction === 'string' ? obj.instruction.trim() : '';
  if (instruction.length > INSTRUCTION_MAX) {
    return { ok: false, error: 'instruction must be 300 characters or fewer' };
  }

  const refineMode: RefineMode = obj.refineMode === 'custom' ? 'custom' : 'match';
  const projectId = typeof obj.projectId === 'string' && obj.projectId.trim() ? obj.projectId.trim() : undefined;
  const runtimeRaw = obj.runtimeMinutes;
  const runtimeMinutes =
    runtimeRaw == null || runtimeRaw === ''
      ? undefined
      : Number.isFinite(Number(runtimeRaw))
        ? Number(runtimeRaw)
        : undefined;

  const editedBoxes = Array.isArray(obj.editedBoxes)
    ? obj.editedBoxes.filter((key): key is BoxKey => key === 'beginning' || key === 'middle' || key === 'end')
    : [];

  const editedBeatKeys = Array.isArray(obj.editedBeatKeys)
    ? obj.editedBeatKeys
        .filter((key): key is string => typeof key === 'string' && key.trim().length > 0)
        .map((key) => key.trim().slice(0, 40))
        .slice(0, PRO_BEAT_CAP)
    : [];

  let draft: ScriptDraft | undefined;
  if (obj.draft != null) {
    const boxesRaw = asRecord(asRecord(obj.draft)?.boxes);
    if (!boxesRaw) return { ok: false, error: 'draft.boxes is required' };
    for (const key of BOX_KEYS) {
      const box = readBoxFromUnknown(boxesRaw[key]);
      if (!box) return { ok: false, error: `draft.boxes.${key} is required` };
      if (box.text.length > BOX_TEXT_MAX) {
        return { ok: false, error: `${key} must be 4000 characters or fewer` };
      }
    }
    const presetId = presetRaw === 'auto' ? matchPreset(sentence, obj.scope) : presetRaw;
    draft = normalizeClientDraft(obj.draft, {
      sentence,
      scope: obj.scope,
      presetId,
      customNote,
    }) || undefined;
    if (!draft) return { ok: false, error: 'draft is invalid' };
  }

  if (action === 'refine' && !draft) {
    return { ok: false, error: 'refine requires a draft' };
  }

  return {
    ok: true,
    value: {
      action,
      sentence,
      scope: obj.scope,
      presetId: presetRaw as ScriptPresetId | 'auto',
      customNote,
      instruction,
      refineMode,
      projectId,
      draft,
      editedBoxes,
      editedBeatKeys,
      runtimeMinutes,
    },
  };
}

export function lockedBoxKeys(draft: ScriptDraft, editedBoxes: BoxKey[] = []): BoxKey[] {
  const keys = new Set<BoxKey>(editedBoxes);
  for (const key of BOX_KEYS) {
    if (draft.boxes[key]?.lockedByUser) keys.add(key);
  }
  return BOX_KEYS.filter((key) => keys.has(key));
}

export function enforceMatchLocks(
  prev: ScriptDraft,
  next: ScriptDraft,
  editedBoxes: BoxKey[] = []
): ScriptDraft {
  const locked = lockedBoxKeys(prev, editedBoxes);
  const boxes = { ...next.boxes };
  for (const key of locked) {
    boxes[key] = {
      ...next.boxes[key],
      text: prev.boxes[key].text,
      lockedByUser: true,
      hookPoints: prev.boxes[key].hookPoints.length
        ? [...prev.boxes[key].hookPoints]
        : next.boxes[key].hookPoints,
    };
  }
  return { ...next, boxes };
}

export function lockedBeatKeys(draft: ScriptDraft, editedBeatKeys: string[] = []): string[] {
  const keys = new Set(editedBeatKeys.filter(Boolean));
  for (const beat of draft.proBeatDrafts || []) {
    if (beat.lockedByUser) keys.add(beat.key);
  }
  return Array.from(keys);
}

export function enforceBeatLocks(
  prev: ScriptDraft,
  next: ScriptDraft,
  editedBeatKeys: string[] = []
): ScriptDraft {
  const locked = new Set(lockedBeatKeys(prev, editedBeatKeys));
  if (!locked.size) return next;
  const prevByKey = new Map((prev.proBeatDrafts || []).map((beat) => [beat.key, beat]));
  const nextBeats = [...(next.proBeatDrafts || [])];
  const restored = nextBeats.map((beat) => {
    if (!locked.has(beat.key)) return beat;
    const prior = prevByKey.get(beat.key);
    if (!prior) return { ...beat, lockedByUser: true };
    return {
      ...beat,
      label: prior.label,
      text: prior.text,
      lockedByUser: true,
    };
  });
  for (const key of locked) {
    if (restored.some((beat) => beat.key === key)) continue;
    const prior = prevByKey.get(key);
    if (prior) restored.push({ ...prior, lockedByUser: true });
  }
  return { ...next, proBeatDrafts: restored };
}

export function enforceCliffhangerLock(prev: ScriptDraft, next: ScriptDraft): ScriptDraft {
  if (!prev.cliffhangerChain?.locked) return next;
  return {
    ...next,
    cliffhangerChain: { ...prev.cliffhangerChain, locked: true },
  };
}

export function instructionAsksToRewriteLocks(instruction: string): boolean {
  return /\b(unlock|rewrite locked|overwrite locked|replace locked|ignore locks?)\b/i.test(instruction);
}

export function diffBoxes(
  prev: ScriptDraft,
  next: ScriptDraft
): Partial<Record<BoxKey, { before: string; after: string }>> {
  const diff: Partial<Record<BoxKey, { before: string; after: string }>> = {};
  for (const key of BOX_KEYS) {
    const before = prev.boxes[key]?.text || '';
    const after = next.boxes[key]?.text || '';
    if (before !== after) diff[key] = { before, after };
  }
  return diff;
}

function significantTokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 3)
  );
}

function tokensOverlap(a: string, b: string): boolean {
  const left = significantTokens(a);
  if (!left.size) return false;
  const right = significantTokens(b);
  for (const token of left) {
    if (right.has(token)) return true;
  }
  return false;
}

function openingText(draft: ScriptDraft): string {
  const firstBeat = draft.proBeatDrafts?.find((beat) => beat.text.trim())?.text || '';
  return `${draft.boxes.beginning?.text || ''} ${firstBeat}`.trim();
}

export function auditCliffhangerChain(draft: ScriptDraft): CliffhangerAudit {
  const chain = draft.cliffhangerChain;
  const warnings: string[] = [];
  if (!chain) {
    return { unearnedTwist: false, orphanedSeed: false, warnings };
  }
  const seed = chain.seed.trim();
  const misread = chain.misread.trim();
  const snap = chain.snap.trim();
  const opening = openingText(draft);
  const orphanedSeed = Boolean(seed) && !snap;
  const seedVisible = Boolean(seed) && (tokensOverlap(seed, opening) || opening.toLowerCase().includes(seed.toLowerCase().slice(0, 24)));
  const unearnedTwist = Boolean(snap) && (!seed || (!tokensOverlap(seed, snap) && !seedVisible));

  if (orphanedSeed) warnings.push('Seed is planted with no Snap to pay it off.');
  if (unearnedTwist) warnings.push('Snap arrives without a planted Seed in the opening.');
  if (seed && snap && !misread) warnings.push('Misread is missing between Seed and Snap.');
  if (seed && opening && !seedVisible) warnings.push('Seed is not visible in the opening.');

  return { unearnedTwist, orphanedSeed, warnings };
}

export function draftToTeleplay(draft: ScriptDraft): string {
  const parts: string[] = [];
  if (draft.title) parts.push(draft.title.toUpperCase());
  if (draft.logline) parts.push(draft.logline);
  parts.push('');

  const filledBeats = (draft.proBeatDrafts || []).filter((beat) => beat.text.trim());
  if (filledBeats.length) {
    for (const beat of filledBeats) {
      parts.push((beat.label || beat.key).toUpperCase());
      parts.push(beat.text.trim());
      parts.push('');
    }
  } else {
    for (const key of BOX_KEYS) {
      parts.push(BOX_LABELS[key]);
      parts.push(draft.boxes[key]?.text?.trim() || '');
      parts.push('');
    }
  }

  if (draft.sceneBeats?.length) {
    parts.push('SCENE BEATS');
    for (const beat of draft.sceneBeats) {
      parts.push(`SCENE ${beat.number} — ${beat.title}`);
      if (beat.summary) parts.push(beat.summary);
      parts.push('');
    }
  }

  if (draft.episodes?.length) {
    for (const episode of draft.episodes) {
      const movement = episode.movement ? ` · ${episode.movement}` : '';
      const ending = episode.endingShape ? ` · ${episode.endingShape}` : '';
      parts.push(`EPISODE ${episode.number} — ${episode.title}${movement}${ending}`);
      if (episode.logline) parts.push(episode.logline);
      if (episode.beginning) {
        parts.push('BEGINNING');
        parts.push(episode.beginning);
      }
      if (episode.middle) {
        parts.push('MIDDLE');
        parts.push(episode.middle);
      }
      if (episode.end) {
        parts.push('END');
        parts.push(episode.end);
      }
      parts.push('');
    }
  }

  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function compactProjectContext(input: {
  title?: string;
  type?: string;
  castNames?: string[];
}): string {
  const lines = [
    input.title ? `Title: ${clip(input.title, 80)}` : '',
    input.type ? `Type: ${clip(input.type, 40)}` : '',
    input.castNames?.length ? `Cast: ${input.castNames.map((name) => clip(name, 40)).filter(Boolean).join(', ')}` : '',
  ].filter(Boolean);
  return lines.join('\n').slice(0, PROJECT_CONTEXT_MAX);
}
