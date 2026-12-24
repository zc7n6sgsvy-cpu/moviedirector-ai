import {
  ENGINE_SPECS,
  engineConfigured,
  engineSpec,
  type EngineCaps,
  type EngineProviderId,
  type EngineSpec,
} from '@/lib/video/engines';

export type VideoEngineId =
  | 'grok-imagine-video-1.5-lite'
  | 'grok-imagine-video-1.5'
  | 'bytedance/seedance-2.5'
  | 'bytedance/seedance-2.6'
  | 'bytedance/seedance-2.6-flash'
  | 'runway/gen-4.5'
  | 'runway/seedance-2.5'
  | 'minimax/h3'
  | 'ltx/2.5-fast'
  | 'pixverse/v7'
  | 'wan/2.7'
  | 'wan/3.0-prime'
  | 'meta/muse-video-2'
  | 'kling-4.5';

export type VideoEngineInfo = {
  id: VideoEngineId;
  provider: EngineProviderId;
  label: string;
  tier: 'trial' | 'pro';
  maxDurationSec: number;
  enabled: boolean;
  disabledReason?: string;
  notes: string;
  caps: EngineCaps;
};

export function replicateConfigured(): boolean {
  return Boolean(process.env.REPLICATE_API_TOKEN);
}

function toEngineInfo(spec: EngineSpec): VideoEngineInfo {
  const enabled = engineConfigured(spec);
  return {
    id: spec.id as VideoEngineId,
    provider: spec.provider,
    label: spec.label,
    tier: spec.tier,
    maxDurationSec: spec.maxDurationSec,
    enabled,
    disabledReason: enabled ? undefined : 'Coming soon',
    notes: spec.bestFor,
    caps: spec.caps,
  };
}

export function listVideoEngines(): VideoEngineInfo[] {
  return ENGINE_SPECS.map(toEngineInfo);
}

export function isSeedanceModel(model?: string | null): boolean {
  if (!model) return false;
  const spec = engineSpec(model);
  if (spec) return spec.provider === 'replicate' && spec.id.includes('seedance');
  return model.startsWith('bytedance/') && model.includes('seedance');
}

export { engineSpec };
export type { EngineSpec, EngineCaps, EngineProviderId };
