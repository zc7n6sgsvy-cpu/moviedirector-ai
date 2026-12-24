import {
  clampEngineDuration,
  engineConfigured,
  engineSpec,
  grokFallbackModel,
} from '@/lib/video/engines';
import { isSeedanceModel } from '@/lib/video/catalog';
import { EngineConstraintError, ProviderError, type VideoGenerateRequest, type VideoGenerateResult } from '@/lib/video/types';
import { assertPinsAndRefs } from '@/lib/video/adapter-utils';
import { SeedanceConstraintError, validateSeedanceRequest } from '@/lib/video/seedance-payload';
import { KLING_ENGINE_ID, klingLiveDispatchReady } from '@/lib/video/kling-provider';

export type EngineFallbackReason = 'unknown_engine' | 'not_configured' | 'runtime_retry';

export type ResolvedEngine = {
  requested: string;
  used: string;
  fallback?: { from: string; reason: EngineFallbackReason };
  legacyDisabled?: boolean;
};

export class EngineUnavailableError extends Error {
  code = 'SEEDANCE_DISABLED' as const;
  status = 503 as const;
}

export function resolveEngine(
  requested: string | undefined,
  opts: { trialEligible: boolean; paidAccess: boolean }
): ResolvedEngine {
  const grok = grokFallbackModel(opts);
  const requestedId = (requested || '').trim() || grok;
  const spec = engineSpec(requestedId);

  if (!spec) {
    return {
      requested: requestedId,
      used: grok,
      fallback: { from: requestedId, reason: 'unknown_engine' },
    };
  }

  if (spec.id === KLING_ENGINE_ID && !klingLiveDispatchReady()) {
    // Kling 4.5 is listed in the catalog, but live dispatch is not wired yet:
    // fall back to Grok Imagine exactly like an unconfigured external engine.
    return {
      requested: requestedId,
      used: grok,
      fallback: { from: requestedId, reason: 'not_configured' },
    };
  }

  if (!engineConfigured(spec)) {
    if (process.env.VIDEO_FALLBACK_DISABLED === '1' && isSeedanceModel(requestedId)) {
      return { requested: requestedId, used: requestedId, legacyDisabled: true };
    }
    if (spec.provider === 'xai') {
      return { requested: requestedId, used: requestedId };
    }
    return {
      requested: requestedId,
      used: grok,
      fallback: { from: requestedId, reason: 'not_configured' },
    };
  }

  if (opts.trialEligible) {
    return { requested: requestedId, used: 'grok-imagine-video-1.5-lite' };
  }

  return { requested: requestedId, used: requestedId };
}

export function validateEngineRequest(model: string, input: VideoGenerateRequest): void {
  if (isSeedanceModel(model)) {
    validateSeedanceRequest(input);
    return;
  }
  assertPinsAndRefs(model, input);
  const spec = engineSpec(model);
  if (spec?.caps.lastFrame && input.lastFrameUrl && !input.imageUrl && spec.provider !== 'minimax') {
    throw new EngineConstraintError('Last-frame pinning requires a first-frame image.');
  }
}

export function durationForEngine(
  model: string,
  duration: number | undefined,
  opts: { trialEligible: boolean; quality: 'draft' | 'final'; seedance: boolean; fallbackDuration: number }
): number {
  if (opts.trialEligible) return Math.min(5, Math.max(1, Math.round(duration || 5)));
  if (opts.seedance) return Math.min(30, Math.max(4, Math.round(duration || 8)));
  if (engineSpec(model) && !model.startsWith('grok-imagine-video')) {
    return clampEngineDuration(model, duration, 8);
  }
  return opts.fallbackDuration;
}

function isRetryableFailure(err: unknown): boolean {
  if (err instanceof ProviderError) return err.retryable;
  if (err instanceof EngineConstraintError || err instanceof SeedanceConstraintError) return false;
  return false;
}

export async function generateWithEngineRouter(
  input: VideoGenerateRequest,
  resolved: ResolvedEngine
): Promise<VideoGenerateResult & { used: string; fallback?: ResolvedEngine['fallback'] }> {
  const used = resolved.used;
  const { generateVideoWithProvider } = await import('@/lib/video');
  try {
    const result = await generateVideoWithProvider({ ...input, model: used });
    return { ...result, used, fallback: resolved.fallback };
  } catch (err) {
    if (
      process.env.VIDEO_RUNTIME_FALLBACK === '1' &&
      isRetryableFailure(err) &&
      !used.startsWith('grok-imagine-video')
    ) {
      const retryModel = grokFallbackModel({
        trialEligible: false,
        paidAccess: true,
      });
      const result = await generateVideoWithProvider({ ...input, model: retryModel });
      return {
        ...result,
        used: retryModel,
        fallback: { from: resolved.requested, reason: 'runtime_retry' },
      };
    }
    throw err;
  }
}

export { EngineConstraintError, SeedanceConstraintError };
