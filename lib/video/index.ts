import { xaiVideoProvider } from '@/lib/video/xai-provider';
import { replicateVideoProvider } from '@/lib/video/replicate-provider';
import { runwayVideoProvider } from '@/lib/video/runway-provider';
import { minimaxVideoProvider } from '@/lib/video/minimax-provider';
import { ltxVideoProvider } from '@/lib/video/ltx-provider';
import { pixverseVideoProvider } from '@/lib/video/pixverse-provider';
import { dashscopeVideoProvider } from '@/lib/video/dashscope-provider';
import { museVideoProvider } from '@/lib/video/muse-provider';
import { klingVideoProvider } from '@/lib/video/kling-provider';
import { engineSpec } from '@/lib/video/engines';
import type { VideoGenerateRequest, VideoGenerateResult, VideoProvider } from '@/lib/video/types';

const providers: VideoProvider[] = [
  replicateVideoProvider,
  runwayVideoProvider,
  minimaxVideoProvider,
  ltxVideoProvider,
  pixverseVideoProvider,
  dashscopeVideoProvider,
  museVideoProvider,
  klingVideoProvider,
  xaiVideoProvider,
];

export function registerVideoProvider(provider: VideoProvider) {
  const idx = providers.findIndex((p) => p.id === provider.id);
  if (idx >= 0) providers[idx] = provider;
  else providers.push(provider);
}

export function resolveVideoProvider(model?: string): VideoProvider {
  const spec = engineSpec(model);
  if (spec) {
    const exact = providers.find((p) => p.id === spec.provider);
    if (exact) return exact;
  }
  const match = providers.find((p) => p.supports(model));
  if (!match) {
    throw new Error(`No video provider registered for model ${model || 'default'}`);
  }
  return match;
}

export async function generateVideoWithProvider(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
  const provider = resolveVideoProvider(input.model);
  return provider.generate(input);
}

export {
  MAX_VIDEO_KEYFRAMES,
  MAX_VIDEO_REFERENCE_IMAGES_15 as MAX_VIDEO_REFERENCE_IMAGES,
  MAX_VIDEO_REFERENCE_VOICES,
  XAI_VIDEO_MODEL_DRAFT,
  XAI_VIDEO_MODEL_FINAL,
} from '@/lib/video/types';
export { buildXaiVideoBody, resolveVideoModel } from '@/lib/video/xai-payload';
export { listVideoEngines, isSeedanceModel, replicateConfigured, engineSpec } from '@/lib/video/catalog';
export { validateSeedanceRequest, SeedanceConstraintError } from '@/lib/video/seedance-payload';
export { resolveEngine, generateWithEngineRouter } from '@/lib/video/router';
