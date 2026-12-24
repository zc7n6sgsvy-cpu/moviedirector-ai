/**
 * Portable Native Editor contracts.
 * Another product can implement the same JSON shapes without studio coupling.
 */

export const FOOTAGE_ORIGINS = ['real_camera', 'ai_generated', 'hybrid'] as const;
export type FootageOrigin = (typeof FOOTAGE_ORIGINS)[number];

export const EDIT_OPERATIONS = [
  'swap_person',
  'swap_object',
  'change_location',
  'change_angle',
  'move_camera',
  'relight',
  'brush_region_edit',
  'trim',
  'grade',
  'audio_mix',
  'title_card',
] as const;
export type EditOperation = (typeof EDIT_OPERATIONS)[number];

export const REGION_TYPES = ['full_frame', 'subject', 'background', 'object', 'bbox', 'brush_mask'] as const;
export type RegionType = (typeof REGION_TYPES)[number];

export const EXECUTION_MODES = ['local_ffmpeg', 'live_model', 'preview_simulation'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const ASPECT_RATIOS = ['16:9', '2.35:1', '9:16'] as const;
export type EditorAspectRatio = (typeof ASPECT_RATIOS)[number];

export const GRADE_PRESETS = ['none', 'teal_orange', 'warm_film', 'noir', 'spring_daylight', 'muted_drama'] as const;
export type GradePreset = (typeof GRADE_PRESETS)[number];

export const CAMERA_MOVES = ['push_in', 'pull_out', 'pan_left', 'pan_right', 'drift'] as const;
export type CameraMove = (typeof CAMERA_MOVES)[number];

export const RELIGHT_PRESETS = ['warm_golden', 'cool_night', 'moody_rim', 'bright_lift'] as const;
export type RelightPreset = (typeof RELIGHT_PRESETS)[number];

export const BRUSH_MODES = ['blur', 'spotlight', 'desaturate', 'tint'] as const;
export type BrushMode = (typeof BRUSH_MODES)[number];

export type NormalizedBBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type TimeRange = {
  startSec: number;
  endSec: number;
};

export type DetectedEntity = {
  label: string;
  confidence: number;
  bbox?: NormalizedBBox;
};

export type ShotAnalysis = {
  shotId: string;
  index: number;
  startSec: number;
  endSec: number;
  keyframes: {
    start?: string;
    mid?: string;
    end?: string;
  };
  characters: DetectedEntity[];
  objects: DetectedEntity[];
  actions: string[];
  lighting: string;
  cameraMotion: string;
  motionIntensity: number;
  dialogueText: string;
};

export type SpeechSegment = {
  startSec: number;
  endSec: number;
  text?: string;
};

export type AudioProfile = {
  lufs: number | null;
  peakDb: number | null;
  speechSegments: SpeechSegment[];
  silenceRanges: TimeRange[];
  musicCues: TimeRange[];
};

export type VideoAnalysisIR = {
  clipId: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  footageOrigin: FootageOrigin;
  styleProfile: string;
  audioProfile: AudioProfile;
  shots: ShotAnalysis[];
  videoCodec?: string;
  audioCodec?: string;
};

export type TargetScope = {
  shotIds: string[];
  timeRange: TimeRange;
  regionType: RegionType;
  bbox?: NormalizedBBox;
  maskDataUrl?: string;
  preserveAudio: boolean;
};

export type EditLayerVersion = {
  versionId: string;
  createdAt: string;
  label: string;
  executionMode: ExecutionMode;
  outputUrl?: string;
  previewFrameUrl?: string;
  warnings: string[];
};

export type EditLayer = {
  layerId: string;
  parentLayerId?: string;
  operation: EditOperation;
  label: string;
  prompt: string;
  params: Record<string, unknown>;
  targetScope: TargetScope;
  enabled: boolean;
  removed?: boolean;
  activeVersionId: string;
  versions: EditLayerVersion[];
  /** Optional, additive: Character Lock cast active when this layer was added. */
  lockedCharacters?: EditorCharacterLock[];
};

/**
 * Character Lock: a cast member whose identity must stay consistent across edits.
 * Portable, additive contract shared by the plan, layers, and project state.
 */
export interface EditorCharacterLock {
  id: string;
  name: string;
  role?: string;
  description?: string;
  faceNotes?: string;
  wardrobe?: string;
  doNotChange?: string[];
  referenceImageUrl?: string;
}

export const MAX_CHARACTER_LOCKS = 12;
export const MAX_CHARACTER_LOCK_CONSTRAINTS = 10;

export type AgentEditPlan = {
  summary: string;
  targetScope: TargetScope;
  operation: EditOperation;
  params: Record<string, unknown>;
  executionMode: ExecutionMode;
  executionBadge: string;
  confidence: number;
  needsClarification?: boolean;
  clarificationQuestion?: string;
  warnings: string[];
  estimatedCostLabel: string;
  engineLabel?: string;
  vendorPayload?: Record<string, unknown>;
  /** Optional, additive: the style/genre look active when this plan was made. */
  activeStyleProfile?: string;
  /** Optional, additive: keep the active style/palette (relative to activeStyleProfile). */
  preserveStyle?: boolean;
  /** Optional, additive: keep character identity consistent across the edit. */
  preserveCharacter?: boolean;
  /** Optional, additive: human-readable note about the style/character lock. */
  styleConsistencyNote?: string;
  /** Optional, additive: true when the request asks for an edit this editor does not support. */
  unsupported?: boolean;
  /** Optional, additive: Character Lock cast the plan must preserve. */
  lockedCharacters?: EditorCharacterLock[];
};

export type TitleCardSpec = {
  enabled: boolean;
  text: string;
  color?: string;
  durationSec?: number;
};

export type FinishingState = {
  aspectRatio: EditorAspectRatio;
  gradePreset: GradePreset;
  normalizeLufs: boolean;
  duckMusicUnderDialogue: boolean;
  jlCutCrossfadeMs: number;
  titleCard: TitleCardSpec;
  endCard: TitleCardSpec;
  brandWatermarkEnabled: boolean;
};

export type EditorSource = {
  clipId: string;
  title: string;
  url: string;
  origin: FootageOrigin;
};

export type EditorSnapshot = {
  editLayers: EditLayer[];
  finishing: FinishingState;
};

/** @deprecated Use EditorSnapshot. Kept so older editor clients can mirror the same history shape. */
export type EditorHistorySnapshot = EditorSnapshot;

export const STUDIO_EDITOR_GENRES = [
  'drama',
  'thriller',
  'comedy',
  'documentary',
  'commercial',
  'trailer',
  'series',
  'realistic',
  'action',
  'fantasy',
  'anime',
] as const;
export type StudioEditorGenre = (typeof STUDIO_EDITOR_GENRES)[number];

export type StudioEditorProfile = {
  id: string;
  label: string;
  genre: StudioEditorGenre;
  defaultGrade: GradePreset;
  defaultAspect: EditorAspectRatio;
  brandWatermarkDefault: boolean;
  duckDialogueDefault: boolean;
  finishing: FinishingState;
};

export function defaultStudioEditorProfile(genre: StudioEditorGenre = 'drama'): StudioEditorProfile {
  const finishing = defaultFinishing();
  finishing.gradePreset = 'teal_orange';
  finishing.aspectRatio = genre === 'series' ? '9:16' : genre === 'trailer' ? '2.35:1' : '16:9';
  finishing.duckMusicUnderDialogue = true;
  finishing.brandWatermarkEnabled = false;
  return {
    id: `profile-${genre}`,
    label: `${genre} finishing`,
    genre,
    defaultGrade: 'teal_orange',
    defaultAspect: finishing.aspectRatio,
    brandWatermarkDefault: false,
    duckDialogueDefault: true,
    finishing,
  };
}

export type EditorProjectState = {
  source: EditorSource;
  analysis: VideoAnalysisIR;
  editLayers: EditLayer[];
  history: {
    past: EditorHistorySnapshot[];
    future: EditorHistorySnapshot[];
  };
  finishing: FinishingState;
  /** Optional, additive: active Character Lock cast for this editor session. */
  lockedCharacters?: EditorCharacterLock[];
};

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const LOCAL_FFMPEG_BADGE = 'Instant Local FFmpeg · $0';
export const PREVIEW_SIMULATION_BADGE = 'Preview Simulation — API Key Required';

export function liveModelBadge(engine: string): string {
  return `Live Model: ${engine}`;
}

export function defaultFinishing(): FinishingState {
  return {
    aspectRatio: '16:9',
    gradePreset: 'none',
    normalizeLufs: true,
    duckMusicUnderDialogue: false,
    jlCutCrossfadeMs: 180,
    titleCard: { enabled: false, text: '', color: '#e8d0a0', durationSec: 2 },
    endCard: { enabled: false, text: '', color: '#e8d0a0', durationSec: 2 },
    brandWatermarkEnabled: false,
  };
}

export function defaultTargetScope(durationSec = 0): TargetScope {
  return {
    shotIds: [],
    timeRange: { startSec: 0, endSec: Math.max(0, durationSec) },
    regionType: 'full_frame',
    preserveAudio: true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function isEditOperation(value: unknown): value is EditOperation {
  return typeof value === 'string' && (EDIT_OPERATIONS as readonly string[]).includes(value);
}

export function isRegionType(value: unknown): value is RegionType {
  return typeof value === 'string' && (REGION_TYPES as readonly string[]).includes(value);
}

export function isExecutionMode(value: unknown): value is ExecutionMode {
  return typeof value === 'string' && (EXECUTION_MODES as readonly string[]).includes(value);
}

export function isFootageOrigin(value: unknown): value is FootageOrigin {
  return typeof value === 'string' && (FOOTAGE_ORIGINS as readonly string[]).includes(value);
}

export function isEditorAspectRatio(value: unknown): value is EditorAspectRatio {
  return typeof value === 'string' && (ASPECT_RATIOS as readonly string[]).includes(value);
}

export function isGradePreset(value: unknown): value is GradePreset {
  return typeof value === 'string' && (GRADE_PRESETS as readonly string[]).includes(value);
}

function cleanLockString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/** Reference images must be https:// URLs or safe same-origin /generated/ paths. */
export function isSafeCharacterLockImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url || url.length > 2000 || /[\s"'<>\\]/.test(url)) return false;
  if (url.startsWith('/generated/')) {
    if (url.includes('..') || url.startsWith('//')) return false;
    let decoded = url;
    try {
      decoded = decodeURIComponent(url);
    } catch {
      return false;
    }
    return !decoded.includes('..') && !decoded.includes('\\') && !decoded.startsWith('//');
  }
  if (!/^https:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return Boolean(host) && !['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(host);
  } catch {
    return false;
  }
}

/**
 * Sanitize an untrusted Character Lock list: at most 12 entries, trimmed strings,
 * up to 10 non-empty doNotChange constraints each, and only safe reference images.
 * Entries without a name are dropped. Accepts a JSON string too (FormData fields).
 */
export function parseCharacterLocks(raw: unknown): EditorCharacterLock[] {
  let input = raw;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return [];
    }
  }
  if (isRecord(input) && Array.isArray(input.items)) input = input.items;
  if (!Array.isArray(input)) return [];
  const out: EditorCharacterLock[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (out.length >= MAX_CHARACTER_LOCKS) break;
    if (!isRecord(item)) continue;
    const name = cleanLockString(item.name, 80);
    if (!name) continue;
    const id =
      cleanLockString(item.id ?? item._id, 80) ||
      `lock-${out.length + 1}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const lock: EditorCharacterLock = { id, name };
    const role = cleanLockString(item.role, 80);
    const description = cleanLockString(item.description, 400);
    const faceNotes = cleanLockString(item.faceNotes, 300);
    const wardrobe = cleanLockString(item.wardrobe, 200);
    if (role) lock.role = role;
    if (description) lock.description = description;
    if (faceNotes) lock.faceNotes = faceNotes;
    if (wardrobe) lock.wardrobe = wardrobe;
    if (Array.isArray(item.doNotChange)) {
      const constraints = item.doNotChange
        .map((row) => cleanLockString(row, 120))
        .filter((row): row is string => Boolean(row))
        .slice(0, MAX_CHARACTER_LOCK_CONSTRAINTS);
      if (constraints.length) lock.doNotChange = constraints;
    }
    if (isSafeCharacterLockImageUrl(item.referenceImageUrl)) lock.referenceImageUrl = String(item.referenceImageUrl).trim();
    out.push(lock);
  }
  return out;
}

export function parseNormalizedBBox(raw: unknown): NormalizedBBox | undefined {
  if (!isRecord(raw)) return undefined;
  const x = clamp01(asNumber(raw.x, NaN));
  const y = clamp01(asNumber(raw.y, NaN));
  const w = clamp01(asNumber(raw.w, NaN));
  const h = clamp01(asNumber(raw.h, NaN));
  if (![x, y, w, h].every((n) => Number.isFinite(n))) return undefined;
  if (w <= 0 || h <= 0) return undefined;
  return {
    x,
    y,
    w: Math.min(w, 1 - x),
    h: Math.min(h, 1 - y),
  };
}

export function parseTimeRange(raw: unknown, durationSec = 0): TimeRange {
  const src = isRecord(raw) ? raw : {};
  let startSec = Math.max(0, asNumber(src.startSec, 0));
  let endSec = asNumber(src.endSec, durationSec);
  if (!Number.isFinite(endSec) || endSec <= startSec) endSec = Math.max(startSec + 0.04, durationSec || startSec + 0.04);
  if (durationSec > 0) {
    startSec = Math.min(startSec, durationSec);
    endSec = Math.min(Math.max(endSec, startSec + 0.04), durationSec);
  }
  return { startSec, endSec };
}

export function parseTargetScope(raw: unknown, durationSec = 0): ValidationResult<TargetScope> {
  if (raw == null) return { ok: true, value: defaultTargetScope(durationSec) };
  if (!isRecord(raw)) return { ok: false, error: 'targetScope must be an object' };
  const shotIds = Array.isArray(raw.shotIds)
    ? raw.shotIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 64)
    : [];
  const regionType = isRegionType(raw.regionType) ? raw.regionType : 'full_frame';
  const bbox = parseNormalizedBBox(raw.bbox);
  const maskDataUrl =
    typeof raw.maskDataUrl === 'string' && raw.maskDataUrl.startsWith('data:image/')
      ? raw.maskDataUrl.slice(0, 2_000_000)
      : undefined;
  return {
    ok: true,
    value: {
      shotIds,
      timeRange: parseTimeRange(raw.timeRange, durationSec),
      regionType,
      bbox,
      maskDataUrl,
      preserveAudio: asBoolean(raw.preserveAudio, true),
    },
  };
}

function parseDetectedEntity(raw: unknown): DetectedEntity | null {
  if (!isRecord(raw)) return null;
  const label = asString(raw.label).trim();
  if (!label) return null;
  return {
    label: label.slice(0, 80),
    confidence: Math.min(1, Math.max(0, asNumber(raw.confidence, 0.5))),
    bbox: parseNormalizedBBox(raw.bbox),
  };
}

function parseShot(raw: unknown, index: number): ShotAnalysis | null {
  if (!isRecord(raw)) return null;
  const startSec = Math.max(0, asNumber(raw.startSec, 0));
  const endSec = Math.max(startSec + 0.04, asNumber(raw.endSec, startSec + 1));
  const keyframes = isRecord(raw.keyframes) ? raw.keyframes : {};
  return {
    shotId: asString(raw.shotId, `shot-${index + 1}`),
    index: asNumber(raw.index, index),
    startSec,
    endSec,
    keyframes: {
      start: typeof keyframes.start === 'string' ? keyframes.start : undefined,
      mid: typeof keyframes.mid === 'string' ? keyframes.mid : undefined,
      end: typeof keyframes.end === 'string' ? keyframes.end : undefined,
    },
    characters: Array.isArray(raw.characters)
      ? raw.characters.map(parseDetectedEntity).filter((row): row is DetectedEntity => Boolean(row))
      : [],
    objects: Array.isArray(raw.objects)
      ? raw.objects.map(parseDetectedEntity).filter((row): row is DetectedEntity => Boolean(row))
      : [],
    actions: Array.isArray(raw.actions) ? raw.actions.filter((row): row is string => typeof row === 'string').slice(0, 12) : [],
    lighting: asString(raw.lighting, 'unknown'),
    cameraMotion: asString(raw.cameraMotion, 'unknown'),
    motionIntensity: Math.min(1, Math.max(0, asNumber(raw.motionIntensity, 0))),
    dialogueText: asString(raw.dialogueText),
  };
}

export function parseVideoAnalysisIR(raw: unknown): ValidationResult<VideoAnalysisIR> {
  if (!isRecord(raw)) return { ok: false, error: 'analysis must be an object' };
  const durationSec = Math.max(0, asNumber(raw.durationSec, 0));
  const width = Math.round(asNumber(raw.width, 0));
  const height = Math.round(asNumber(raw.height, 0));
  if (!durationSec || width < 2 || height < 2) return { ok: false, error: 'analysis is missing duration or frame size' };
  const shots = Array.isArray(raw.shots)
    ? raw.shots.map((shot, index) => parseShot(shot, index)).filter((row): row is ShotAnalysis => Boolean(row))
    : [];
  const audio = isRecord(raw.audioProfile) ? raw.audioProfile : {};
  return {
    ok: true,
    value: {
      clipId: asString(raw.clipId, 'clip'),
      durationSec,
      width,
      height,
      fps: Math.max(1, asNumber(raw.fps, 24)),
      hasAudio: asBoolean(raw.hasAudio, false),
      footageOrigin: isFootageOrigin(raw.footageOrigin) ? raw.footageOrigin : 'hybrid',
      styleProfile: asString(raw.styleProfile, 'unspecified'),
      audioProfile: {
        lufs: audio.lufs == null ? null : asNumber(audio.lufs, 0),
        peakDb: audio.peakDb == null ? null : asNumber(audio.peakDb, 0),
        speechSegments: Array.isArray(audio.speechSegments)
          ? audio.speechSegments
              .filter(isRecord)
              .map((row) => ({
                startSec: Math.max(0, asNumber(row.startSec, 0)),
                endSec: Math.max(0, asNumber(row.endSec, 0)),
                text: typeof row.text === 'string' ? row.text : undefined,
              }))
          : [],
        silenceRanges: Array.isArray(audio.silenceRanges)
          ? audio.silenceRanges.filter(isRecord).map((row) => parseTimeRange(row, durationSec))
          : [],
        musicCues: Array.isArray(audio.musicCues)
          ? audio.musicCues.filter(isRecord).map((row) => parseTimeRange(row, durationSec))
          : [],
      },
      shots,
      videoCodec: typeof raw.videoCodec === 'string' ? raw.videoCodec : undefined,
      audioCodec: typeof raw.audioCodec === 'string' ? raw.audioCodec : undefined,
    },
  };
}

function parseVersion(raw: unknown): EditLayerVersion | null {
  if (!isRecord(raw)) return null;
  const versionId = asString(raw.versionId).trim();
  if (!versionId) return null;
  return {
    versionId,
    createdAt: asString(raw.createdAt, new Date().toISOString()),
    label: asString(raw.label, 'V1'),
    executionMode: isExecutionMode(raw.executionMode) ? raw.executionMode : 'local_ffmpeg',
    outputUrl: typeof raw.outputUrl === 'string' ? raw.outputUrl : undefined,
    previewFrameUrl: typeof raw.previewFrameUrl === 'string' ? raw.previewFrameUrl : undefined,
    warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((row): row is string => typeof row === 'string') : [],
  };
}

export function parseEditLayer(raw: unknown, durationSec = 0): ValidationResult<EditLayer> {
  if (!isRecord(raw)) return { ok: false, error: 'layer must be an object' };
  if (!isEditOperation(raw.operation)) return { ok: false, error: 'layer.operation is invalid' };
  const scope = parseTargetScope(raw.targetScope, durationSec);
  if (!scope.ok) return scope;
  const versions = Array.isArray(raw.versions)
    ? raw.versions.map(parseVersion).filter((row): row is EditLayerVersion => Boolean(row))
    : [];
  const layerId = asString(raw.layerId).trim();
  if (!layerId) return { ok: false, error: 'layer.layerId is required' };
  const activeVersionId = asString(raw.activeVersionId, versions[0]?.versionId || '');
  return {
    ok: true,
    value: {
      layerId,
      parentLayerId: typeof raw.parentLayerId === 'string' ? raw.parentLayerId : undefined,
      operation: raw.operation,
      label: asString(raw.label, raw.operation),
      prompt: asString(raw.prompt),
      params: isRecord(raw.params) ? raw.params : {},
      targetScope: scope.value,
      enabled: asBoolean(raw.enabled, true),
      removed: raw.removed === true ? true : undefined,
      activeVersionId,
      versions,
      ...(parseCharacterLocks(raw.lockedCharacters).length ? { lockedCharacters: parseCharacterLocks(raw.lockedCharacters) } : {}),
    },
  };
}

export function parseAgentEditPlan(raw: unknown, durationSec = 0): ValidationResult<AgentEditPlan> {
  if (!isRecord(raw)) return { ok: false, error: 'plan must be an object' };
  if (!isEditOperation(raw.operation) && raw.needsClarification !== true) {
    return { ok: false, error: 'plan.operation is invalid' };
  }
  const scope = parseTargetScope(raw.targetScope, durationSec);
  if (!scope.ok) return scope;
  const executionMode = isExecutionMode(raw.executionMode) ? raw.executionMode : 'local_ffmpeg';
  return {
    ok: true,
    value: {
      summary: asString(raw.summary, 'Edit plan'),
      targetScope: scope.value,
      operation: isEditOperation(raw.operation) ? raw.operation : 'grade',
      params: isRecord(raw.params) ? raw.params : {},
      executionMode,
      executionBadge: asString(raw.executionBadge, executionMode === 'local_ffmpeg' ? LOCAL_FFMPEG_BADGE : PREVIEW_SIMULATION_BADGE),
      confidence: Math.min(1, Math.max(0, asNumber(raw.confidence, 0.5))),
      needsClarification: raw.needsClarification === true,
      clarificationQuestion: typeof raw.clarificationQuestion === 'string' ? raw.clarificationQuestion : undefined,
      warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((row): row is string => typeof row === 'string') : [],
      estimatedCostLabel: asString(raw.estimatedCostLabel, LOCAL_FFMPEG_BADGE),
      engineLabel: typeof raw.engineLabel === 'string' ? raw.engineLabel : undefined,
      vendorPayload: isRecord(raw.vendorPayload) ? raw.vendorPayload : undefined,
      ...(typeof raw.activeStyleProfile === 'string' ? { activeStyleProfile: raw.activeStyleProfile.slice(0, 80) } : {}),
      ...(raw.preserveStyle === true ? { preserveStyle: true } : {}),
      ...(raw.preserveCharacter === true ? { preserveCharacter: true } : {}),
      ...(typeof raw.styleConsistencyNote === 'string' ? { styleConsistencyNote: raw.styleConsistencyNote.slice(0, 240) } : {}),
      ...(raw.unsupported === true ? { unsupported: true } : {}),
      ...(parseCharacterLocks(raw.lockedCharacters).length ? { lockedCharacters: parseCharacterLocks(raw.lockedCharacters) } : {}),
    },
  };
}

export function parseFinishing(raw: unknown): FinishingState {
  const base = defaultFinishing();
  if (!isRecord(raw)) return base;
  const title = isRecord(raw.titleCard) ? raw.titleCard : {};
  const end = isRecord(raw.endCard) ? raw.endCard : {};
  return {
    aspectRatio: isEditorAspectRatio(raw.aspectRatio) ? raw.aspectRatio : base.aspectRatio,
    gradePreset: isGradePreset(raw.gradePreset) ? raw.gradePreset : base.gradePreset,
    normalizeLufs: asBoolean(raw.normalizeLufs, base.normalizeLufs),
    duckMusicUnderDialogue: asBoolean(raw.duckMusicUnderDialogue, base.duckMusicUnderDialogue),
    jlCutCrossfadeMs: Math.min(2000, Math.max(0, asNumber(raw.jlCutCrossfadeMs, base.jlCutCrossfadeMs))),
    titleCard: {
      enabled: asBoolean(title.enabled, false),
      text: asString(title.text).slice(0, 80),
      color: asString(title.color, base.titleCard.color),
      durationSec: Math.min(8, Math.max(0.5, asNumber(title.durationSec, 2))),
    },
    endCard: {
      enabled: asBoolean(end.enabled, false),
      text: asString(end.text).slice(0, 80),
      color: asString(end.color, base.endCard.color),
      durationSec: Math.min(8, Math.max(0.5, asNumber(end.durationSec, 2))),
    },
    brandWatermarkEnabled: asBoolean(raw.brandWatermarkEnabled, false),
  };
}

export function parseEditorProjectState(raw: unknown): ValidationResult<EditorProjectState> {
  if (!isRecord(raw)) return { ok: false, error: 'project state must be an object' };
  const analysis = parseVideoAnalysisIR(raw.analysis);
  if (!analysis.ok) return analysis;
  const sourceRaw = isRecord(raw.source) ? raw.source : {};
  const layers = Array.isArray(raw.editLayers)
    ? raw.editLayers
        .map((layer) => parseEditLayer(layer, analysis.value.durationSec))
        .filter((row): row is { ok: true; value: EditLayer } => row.ok)
        .map((row) => row.value)
    : [];
  return {
    ok: true,
    value: {
      source: {
        clipId: asString(sourceRaw.clipId, analysis.value.clipId),
        title: asString(sourceRaw.title, 'Untitled clip'),
        url: asString(sourceRaw.url),
        origin: isFootageOrigin(sourceRaw.origin) ? sourceRaw.origin : analysis.value.footageOrigin,
      },
      analysis: analysis.value,
      editLayers: layers,
      history: { past: [], future: [] },
      finishing: parseFinishing(raw.finishing),
      ...(parseCharacterLocks(raw.lockedCharacters).length ? { lockedCharacters: parseCharacterLocks(raw.lockedCharacters) } : {}),
    },
  };
}

export function isLocalFfmpegOperation(operation: EditOperation): boolean {
  return (
    operation === 'trim' ||
    operation === 'grade' ||
    operation === 'relight' ||
    operation === 'move_camera' ||
    operation === 'brush_region_edit' ||
    operation === 'audio_mix' ||
    operation === 'title_card'
  );
}

export function isGenerativeOperation(operation: EditOperation): boolean {
  return (
    operation === 'swap_person' ||
    operation === 'swap_object' ||
    operation === 'change_location' ||
    operation === 'change_angle'
  );
}
