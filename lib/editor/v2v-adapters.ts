import { engineConfigured, engineSpec } from '@/lib/video/engines';
import { resolveEngine } from '@/lib/video/router';
import {
  isGenerativeOperation,
  isLocalFfmpegOperation,
  liveModelBadge,
  LOCAL_FFMPEG_BADGE,
  PREVIEW_SIMULATION_BADGE,
  type AgentEditPlan,
  type EditOperation,
  type ExecutionMode,
} from '@/lib/editor/types';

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
    buildPayload: (plan) => ({
      vendor: 'xai',
      endpoint: 'https://api.x.ai/v1/videos/generations',
      model: 'grok-imagine-video-1.5',
      preview: 'keyframe_plate_first',
      prompt: plan.prompt || plan.operation,
      keepAudio: plan.targetScope.preserveAudio !== false,
      note: 'Preview a keyframe plate before spending on the full V2V pass.',
    }),
  },
  {
    id: 'bytedance/seedance-2.6',
    label: 'Seedance 2.6',
    envKeys: ['REPLICATE_API_TOKEN'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => ({
      vendor: 'replicate',
      model: 'bytedance/seedance-2.6',
      mode: 'edit',
      prompt: plan.prompt || plan.operation,
      keepAudio: true,
      // Seedance 2.6 floor is 720p. 480p Draft -> 1080p Final is a Kling 4.5 Preview path only.
      minResolution: '720p',
      draftResolution: '720p',
      finalResolution: '1080p',
    }),
  },
  {
    id: 'kling-o3-edit',
    label: 'Kling O3 Edit',
    envKeys: ['KLING_API_KEY'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => ({
      vendor: 'kling',
      model: 'kling-o3-edit',
      keepAudio: true,
      prompt: plan.prompt || plan.operation,
    }),
  },
  {
    id: 'kling-4.5-preview',
    label: 'Kling 4.5 Preview',
    envKeys: ['KLING_API_KEY'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => ({
      vendor: 'kling',
      model: 'kling-4.5',
      // Kling 4.5 Preview is the only adapter that drafts at 480p before a 1080p final.
      draftResolution: '480p',
      finalResolution: '1080p',
      prompt: plan.prompt || plan.operation,
    }),
  },
  {
    id: 'runway/aleph-2.0',
    label: 'Runway Aleph 2.0',
    envKeys: ['RUNWAYML_API_SECRET'],
    operations: GENERATIVE_OPS,
    buildPayload: (plan) => ({
      vendor: 'runway',
      model: 'aleph-2.0',
      previewBeforeSpend: true,
      prompt: plan.prompt || plan.operation,
      keepAudio: plan.targetScope.preserveAudio !== false,
    }),
  },
];

function firstConfiguredAdapter(operation: EditOperation): VendorAdapter | undefined {
  return V2V_ADAPTERS.find((adapter) => adapter.operations.includes(operation) && envSet(adapter.envKeys));
}

export function resolveExecution(operation: EditOperation, prompt = ''): AdapterResolution {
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

export function attachVendorPayload(plan: AgentEditPlan): AgentEditPlan {
  const resolved = resolveExecution(plan.operation, plan.summary);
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
          })
        : resolved.vendorPayload,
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
