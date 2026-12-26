import { clampEngineDuration, engineConfigured, engineSpec } from '@/lib/video/engines';
import { ProviderError, type VideoGenerateResult, type VideoProvider } from '@/lib/video/types';

export const KLING_ENGINE_ID = 'kling-4.5';
/** Dec 25, 2026 Kling 4.5 API changelog: refer_image supports up to 9 reference images. */
export const KLING_MAX_REFERENCE_IMAGES = 9;

/**
 * Live Kling dispatch is intentionally not wired yet. Even when KLING_API_KEY is
 * present, the router falls back to Grok Imagine and this provider refuses to
 * call the vendor, so no Kling credits can be spent by accident.
 */
export const KLING_LIVE_DISPATCH_ENABLED = false;

export function klingConfigured(): boolean {
  const spec = engineSpec(KLING_ENGINE_ID);
  return Boolean(spec && engineConfigured(spec));
}

export function klingLiveDispatchReady(): boolean {
  return KLING_LIVE_DISPATCH_ENABLED && klingConfigured();
}

export type KlingDispatchPlan = {
  engine: typeof KLING_ENGINE_ID;
  provider: 'kling';
  vendorModel: string;
  configured: boolean;
  dispatched: false;
  dryRun: true;
  status: 'coming_soon' | 'dry_run_only';
  durationSec: number;
  payload: Record<string, unknown>;
};

/** Build the vendor payload shape without contacting Kling or reading the key value. */
export function planKlingDispatch(input: {
  prompt: string;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  imageUrl?: string;
  lastFrameUrl?: string;
  referenceImageUrls?: string[];
  introOptimization?: boolean;
  draftMode?: boolean;
}): KlingDispatchPlan {
  const spec = engineSpec(KLING_ENGINE_ID);
  const configured = klingConfigured();
  const durationSec = clampEngineDuration(KLING_ENGINE_ID, input.duration, 8);
  const payload: Record<string, unknown> = {
    vendor: 'kling',
    model: spec?.vendorModel || KLING_ENGINE_ID,
    prompt: input.prompt,
    duration: durationSec,
    aspect_ratio: input.aspectRatio || '16:9',
    resolution: input.resolution || '720p',
  };
  if (input.imageUrl) payload.image = input.imageUrl;
  if (input.lastFrameUrl) payload.image_tail = input.lastFrameUrl;
  if (input.referenceImageUrls?.length) {
    payload.reference_images = input.referenceImageUrls.slice(0, KLING_MAX_REFERENCE_IMAGES);
    payload.refer_image_cap = KLING_MAX_REFERENCE_IMAGES;
  }
  payload.intro_optimization = input.introOptimization ?? Boolean(input.referenceImageUrls?.length);
  payload.draft_mode = input.draftMode ?? (payload.resolution === '480p');
  return {
    engine: KLING_ENGINE_ID,
    provider: 'kling',
    vendorModel: spec?.vendorModel || KLING_ENGINE_ID,
    configured,
    dispatched: false,
    dryRun: true,
    status: configured ? 'dry_run_only' : 'coming_soon',
    durationSec,
    payload,
  };
}

export const klingVideoProvider: VideoProvider = {
  id: 'kling',
  supports(model) {
    return model === KLING_ENGINE_ID;
  },
  async generate(): Promise<VideoGenerateResult> {
    // Never performs a network call and never includes key material in errors.
    throw new ProviderError(
      klingConfigured() ? 'Kling 4.5 live dispatch is not enabled yet' : 'Video engine is not configured',
      { provider: 'kling', status: 503, retryable: false }
    );
  },
};
