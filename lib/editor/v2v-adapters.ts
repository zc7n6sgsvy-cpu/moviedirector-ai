import { engineConfigured, engineSpec } from '@/lib/video/engines';
import { resolveEngine } from '@/lib/video/router';
import {
  isGenerativeOperation,
  isLocalFfmpegOperation,
  liveModelBadge,
  LOCAL_FFMPEG_BADGE,
  PREVIEW_SIMULATION_BADGE,
  parseCharacterLocks,
  type AgentEditPlan,
  type EditOperation,
  type EditorCharacterLock,
  type ExecutionMode,
} from '@/lib/editor/types';
import {
  lockedCastSideDetailsRestatement,
  withCharacterReferenceSheetRules,
} from '@/lib/character-sheet-rules';

/** Compact Character Lock entry embedded in vendor payloads. */
export type VendorCharacterLock = {
  id: string;
  name: string;
  wardrobe?: string;
  doNotChange?: string[];
  referenceImageUrl?: string;
};

export function toVendorCharacterLocks(locks: EditorCharacterLock[]): VendorCharacterLock[] {
  return locks.map((lock) => ({
    id: lock.id,
    name: lock.name,
    ...(lock.wardrobe ? { wardrobe: lock.wardrobe } : {}),
    ...(lock.doNotChange?.length ? { doNotChange: [...lock.doNotChange] } : {}),
    ...(lock.referenceImageUrl ? { referenceImageUrl: lock.referenceImageUrl } : {}),
  }));
}

/** Continuity block appended to vendor prompts when Character Lock is active. */
export function characterLockPromptBlock(locks: EditorCharacterLock[]): string {
  const parts = locks.map((lock) => {
    const bits: string[] = [];
    if (lock.faceNotes) bits.push(`face: ${lock.faceNotes}`);
    if (lock.wardrobe) bits.push(`wardrobe: ${lock.wardrobe}`);
    if (lock.doNotChange?.length) bits.push(`do not change: ${lock.doNotChange.join(', ')}`);
    if (lock.referenceImageUrl) bits.push('use the reference image');
    return bits.length ? `${lock.name} (${bits.join('; ')})` : lock.name;
  });
  const sideDetails = lockedCastSideDetailsRestatement(locks);
  return withCharacterReferenceSheetRules(
    `CHARACTER LOCK (preserve exact identity): ${parts.join('; ')}. Keep each locked character's face, hair, and wardrobe identical to the source unless the edit explicitly targets them.${
      sideDetails ? ` ${sideDetails}` : ''
    }`
  );
}

/**
 * Add Character Lock data to a vendor payload: a structured characterLocks array
 * plus the continuity block appended to the prompt. Returns the payload unchanged
 * when there are no locks.
 */
export function withCharacterLocksInPayload(
  payload: Record<string, unknown> | undefined,
  locks: EditorCharacterLock[]
): Record<string, unknown> | undefined {
  if (!locks.length) return payload;
  const base: Record<string, unknown> = { ...(payload || {}) };
  const block = characterLockPromptBlock(locks);
  base.characterLocks = toVendorCharacterLocks(locks);
  base.characterLockPrompt = block;
  if (typeof base.prompt === 'string') {
    if (!base.prompt.includes('CHARACTER LOCK (preserve exact identity)')) base.prompt = `${base.prompt}\\n\\n${block}`;
  } else {
    base.prompt = block;
  }
  return base;
}

export type AdapterResolution = {
  mode: ExecutionMode;
  badge: string;
  engineLabel?: string;
  vendorPayload?: Record<string, unknown>;
  envKey?: string;
};

type VendorAdapter = {
  id: string;
  label: string;
  envKeys: string[];
  operations: EditOperation[];
  buildPayload: (plan: {
    operation: AgentEditPlan['operation'];
    prompt?: string;
    params: AgentEditPlan['params'];
    targetScope: AgentEditPlan['targetScope'];
    lockedCharacters?: EditorCharacterLock[];
  }) => Record<string, unknown>;
};

function envSet(keys: string[]): boolean {
  return keys.every((key) => Boolean(process.env[key]));
}

const GENERATIVE_OPS: EditOperation[] = ['swap_person', 'swap_object', 'change_location', 'change_angle'];

export const V2V_ADAPTERS: VendorAdapter[] = [
  {
    id: 'grok-imagine-video-1.5',
    label: 'Grok Imagine',
    envKeys: ['XAI_API_KEY'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => withCharacterLocksInPayload({
      vendor: 'xai',
      endpoint: 'https://api.x.ai/v1/videos/generations',
      model: 'grok-imagine-video-1.5',
      preview: 'keyframe_plate_first',
      prompt: plan.prompt || plan.operation,
      keepAudio: plan.targetScope.preserveAudio !== false,
      note: 'Preview a keyframe plate before spending on the full V2V pass.',
    }, plan.lockedCharacters || []) as Record<string, unknown>,
  },
  {
    id: 'bytedance/seedance-2.6',
    label: 'Seedance 2.6',
    envKeys: ['REPLICATE_API_TOKEN'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => withCharacterLocksInPayload({
      vendor: 'replicate',
      model: 'bytedance/seedance-2.6',
      mode: 'edit',
      prompt: plan.prompt || plan.operation,
      keepAudio: true,
      // Seedance 2.6 floor is 720p. 480p Draft -> 1080p Final is a Kling 4.5 Preview path only.
      minResolution: '720p',
      draftResolution: '720p',
      finalResolution: '1080p',
    }, plan.lockedCharacters || []) as Record<string, unknown>,
  },
  {
    id: 'kling-o3-edit',
    label: 'Kling O3 Edit',
    envKeys: ['KLING_API_KEY'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => withCharacterLocksInPayload({
      vendor: 'kling',
      model: 'kling-o3-edit',
      keepAudio: true,
      prompt: plan.prompt || plan.operation,
    }, plan.lockedCharacters || []) as Record<string, unknown>,
  },
  {
    id: 'kling-4.5-preview',
    label: 'Kling 4.5 Preview',
    envKeys: ['KLING_API_KEY'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => withCharacterLocksInPayload({
      vendor: 'kling',
      model: 'kling-4.5',
      // Kling 4.5 Preview is the only adapter that drafts at 480p before a 1080p final.
      draftResolution: '480p',
      finalResolution: '1080p',
      prompt: plan.prompt || plan.operation,
    }, plan.lockedCharacters || []) as Record<string, unknown>,
  },
  {
    id: 'runway/aleph-2.0',
    label: 'Runway Aleph 2.0',
    envKeys: ['RUNWAYML_API_SECRET'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => withCharacterLocksInPayload({
      vendor: 'runway',
      model: 'aleph-2.0',
      previewBeforeSpend: true,
      prompt: plan.prompt || plan.operation,
      keepAudio: plan.targetScope.preserveAudio !== false,
    }, plan.lockedCharacters || []) as Record<string, unknown>,
  },
];

function firstConfiguredAdapter(operation: EditOperation): VendorAdapter | undefined {
  return V2V_ADAPTERS.find((adapter) => adapter.operations.includes(operation) && envSet(adapter.envKeys));
}

export function resolveExecution(
  operation: EditOperation,
  prompt = '',
  lockedCharacters?: EditorCharacterLock[]
): AdapterResolution {
  const locks = parseCharacterLocks(lockedCharacters);
  const resolved = resolveExecutionCore(operation, prompt, locks);
  if (!locks.length) return resolved;
  return { ...resolved, vendorPayload: withCharacterLocksInPayload(resolved.vendorPayload, locks) };
}

function resolveExecutionCore(operation: EditOperation, prompt: string, locks: EditorCharacterLock[]): AdapterResolution {
  if (isLocalFfmpegOperation(operation)) {
    return { mode: 'local_ffmpeg', badge: LOCAL_FFMPEG_BADGE, engineLabel: 'local_ffmpeg' };
  }
  if (isGenerativeOperation(operation) || /generative|inpaint|v2v/.test(prompt)) {
    const adapter = firstConfiguredAdapter(operation);
    if (adapter) {
      const spec = engineSpec(adapter.id);
      if (spec && !engineConfigured(spec) && adapter.envKeys[0] !== 'KLING_API_KEY') {
        // fall through to live adapter only when keys exist; engine catalog may not list Kling/Aleph
      }
      return {
        mode: 'live_model',
        badge: liveModelBadge(adapter.label),
        engineLabel: adapter.label,
        envKey: adapter.envKeys[0],
        vendorPayload: adapter.buildPayload({
          operation,
          prompt,
          lockedCharacters: locks,
          params: {},
          targetScope: {
            shotIds: [],
            timeRange: { startSec: 0, endSec: 0 },
            regionType: 'full_frame',
            preserveAudio: true,
          },
        }),
      };
    }
    const fallbackEngine = resolveEngine('grok-imagine-video-1.5', { trialEligible: false, paidAccess: true });
    return {
      mode: 'preview_simulation',
      badge: PREVIEW_SIMULATION_BADGE,
      engineLabel: fallbackEngine.used,
      vendorPayload: {
        ready: false,
        reason: 'API key required',
        preferred: V2V_ADAPTERS.filter((adapter) => adapter.operations.includes(operation)).map((adapter) => ({
          id: adapter.id,
          label: adapter.label,
          envKeys: adapter.envKeys,
        })),
      },
    };
  }
  return { mode: 'local_ffmpeg', badge: LOCAL_FFMPEG_BADGE };
}

export function attachVendorPayload(plan: AgentEditPlan, lockedCharacters?: EditorCharacterLock[]): AgentEditPlan {
  const locks = parseCharacterLocks(lockedCharacters ?? plan.lockedCharacters);
  const resolved = resolveExecution(plan.operation, plan.summary, locks);
  const adapter = firstConfiguredAdapter(plan.operation);
  return {
    ...plan,
    executionMode: resolved.mode,
    executionBadge: resolved.badge,
    estimatedCostLabel: resolved.badge,
    engineLabel: resolved.engineLabel,
    vendorPayload:
      resolved.mode === 'live_model' && adapter
        ? adapter.buildPayload({
            operation: plan.operation,
            prompt: plan.summary,
            params: plan.params,
            targetScope: plan.targetScope,
            lockedCharacters: locks,
          })
        : resolved.vendorPayload,
    ...(locks.length ? { lockedCharacters: locks, preserveCharacter: true } : {}),
  };
}

export function listAdapterStatus(): Array<{ id: string; label: string; configured: boolean; envKeys: string[] }> {
  return [
    { id: 'local_ffmpeg', label: 'Local FFmpeg', configured: true, envKeys: [] },
    ...V2V_ADAPTERS.map((adapter) => ({
      id: adapter.id,
      label: adapter.label,
      configured: envSet(adapter.envKeys),
      envKeys: adapter.envKeys,
    })),
  ];
}
