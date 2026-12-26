export type EngineProviderId =
  | 'xai'
  | 'replicate'
  | 'runway'
  | 'minimax'
  | 'ltx'
  | 'pixverse'
  | 'dashscope'
  | 'muse'
  | 'kling';

export type EngineCaps = {
  firstFrame: boolean;
  lastFrame: boolean;
  referenceImages: boolean;
  referenceVoices: boolean;
  keyframes: boolean;
  extend: boolean;
  nativeAudio: boolean;
  pinsWithRefs: boolean;
};

export type EngineSpec = {
  id: string;
  provider: EngineProviderId;
  vendorModel: string;
  label: string;
  tier: 'trial' | 'pro';
  maxDurationSec: number;
  caps: EngineCaps;
  requiredEnv: string[];
  bestFor: string;
};

const GROK_15_CAPS: EngineCaps = {
  firstFrame: true,
  lastFrame: true,
  referenceImages: true,
  referenceVoices: true,
  keyframes: true,
  extend: true,
  nativeAudio: true,
  pinsWithRefs: true,
};

export const ENGINE_SPECS: EngineSpec[] = [
  {
    id: 'grok-imagine-video-1.5-lite',
    provider: 'xai',
    vendorModel: 'grok-imagine-video-1.5-lite',
    label: 'Grok Imagine Video 1.5 Lite',
    tier: 'trial',
    maxDurationSec: 8,
    caps: {
      firstFrame: true,
      lastFrame: false,
      referenceImages: false,
      referenceVoices: false,
      keyframes: false,
      extend: true,
      nativeAudio: true,
      pinsWithRefs: true,
    },
    requiredEnv: ['XAI_API_KEY'],
    bestFor: 'Fast drafts and starter trial tokens at 480p.',
  },
  {
    id: 'grok-imagine-video-1.5',
    provider: 'xai',
    vendorModel: 'grok-imagine-video-1.5',
    label: 'Grok Imagine Video 1.5',
    tier: 'pro',
    maxDurationSec: 15,
    caps: GROK_15_CAPS,
    requiredEnv: ['XAI_API_KEY'],
    bestFor: 'Continuity Lock: 14 image refs, 3 voices, first/last frame, 4 keyframes.',
  },
  {
    id: 'bytedance/seedance-2.5',
    provider: 'replicate',
    vendorModel: 'bytedance/seedance-2.5',
    label: 'Seedance 2.5',
    tier: 'pro',
    maxDurationSec: 30,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['REPLICATE_API_TOKEN'],
    bestFor: 'Multi-shot dialogue scenes up to 30s. Cannot combine first/last frame pins with reference images.',
  },
  {
    id: 'bytedance/seedance-2.6',
    provider: 'replicate',
    vendorModel: 'bytedance/seedance-2.6',
    label: 'Seedance 2.6',
    tier: 'pro',
    maxDurationSec: 30,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['REPLICATE_API_TOKEN'],
    bestFor: 'Flagship cinematic Seedance 2.6 with native audio, up to 30s. Same first/last vs reference constraint.',
  },
  {
    id: 'bytedance/seedance-2.6-flash',
    provider: 'replicate',
    vendorModel: 'bytedance/seedance-2.6-flash',
    label: 'Seedance 2.6 Flash',
    tier: 'pro',
    maxDurationSec: 30,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['REPLICATE_API_TOKEN'],
    bestFor: 'Fast iteration tier for pre-final takes, about one-third the spend of Seedance 2.6, with native audio.',
  },
  {
    id: 'runway/gen-4.5',
    provider: 'runway',
    vendorModel: 'gen4.5',
    label: 'Runway Gen-4.5',
    tier: 'pro',
    maxDurationSec: 10,
    caps: {
      firstFrame: true,
      lastFrame: false,
      referenceImages: false,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: false,
      pinsWithRefs: true,
    },
    requiredEnv: ['RUNWAYML_API_SECRET'],
    bestFor: 'Cinematic 2–10s coverage with a strong first-frame lock.',
  },
  {
    id: 'runway/seedance-2.5',
    provider: 'runway',
    vendorModel: 'seedance2_5',
    label: 'Seedance 2.5 (Runway)',
    tier: 'pro',
    maxDurationSec: 15,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['RUNWAYML_API_SECRET'],
    bestFor: 'Seedance backup path. First/last frames or reference images, never both.',
  },
  {
    id: 'minimax/h3',
    provider: 'minimax',
    vendorModel: 'MiniMax-H3',
    label: 'MiniMax H3',
    tier: 'pro',
    maxDurationSec: 15,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: true,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['MINIMAX_API_KEY'],
    bestFor: '4–15s shots at 768P or 2K, first/last frame, up to 9 image refs and 3 audio refs.',
  },
  {
    id: 'ltx/2.5-fast',
    provider: 'ltx',
    vendorModel: 'ltx-2-5-fast',
    label: 'LTX 2.5 Fast',
    tier: 'pro',
    maxDurationSec: 20,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: false,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: true,
    },
    requiredEnv: ['LTX_API_KEY'],
    bestFor: 'Fast previz and coverage passes.',
  },
  {
    id: 'pixverse/v7',
    provider: 'pixverse',
    vendorModel: 'v7',
    label: 'PixVerse V7',
    tier: 'pro',
    maxDurationSec: 15,
    caps: {
      firstFrame: true,
      lastFrame: false,
      referenceImages: false,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: true,
    },
    requiredEnv: ['PIXVERSE_API_KEY'],
    bestFor: 'Stylized shots and social cut-downs.',
  },
  {
    id: 'wan/2.7',
    provider: 'dashscope',
    vendorModel: 'wan2.7-t2v',
    label: 'Wan 2.7',
    tier: 'pro',
    maxDurationSec: 15,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: false,
      referenceVoices: false,
      keyframes: false,
      extend: true,
      nativeAudio: true,
      pinsWithRefs: true,
    },
    requiredEnv: ['DASHSCOPE_API_KEY'],
    bestFor: 'Text-to-video and first/last-frame image-to-video coverage.',
  },
  {
    id: 'wan/3.0-prime',
    provider: 'dashscope',
    vendorModel: 'wan3.0-video-prime',
    label: 'Wan 3.0 Prime',
    tier: 'pro',
    maxDurationSec: 30,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: true,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['DASHSCOPE_API_KEY'],
    bestFor: 'Alibaba Wan 3.0 Prime multimodal coverage up to 30s, replacing deprecated Wan 2.5/2.6 paths.',
  },
  {
    id: 'meta/muse-video-2',
    provider: 'muse',
    vendorModel: 'muse-video-2.0',
    label: 'Meta Muse Video 2',
    tier: 'pro',
    maxDurationSec: 30,
    caps: {
      firstFrame: true,
      lastFrame: false,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: true,
      nativeAudio: true,
      pinsWithRefs: true,
    },
    requiredEnv: ['META_MUSE_API_KEY'],
    bestFor: 'Dialogue plus synced sound-effects budget tier, 4–30s at 720p.',
  },
  {
    id: 'kling-4.5',
    provider: 'kling',
    vendorModel: 'kling-4.5',
    label: 'Kling 4.5',
    tier: 'pro',
    maxDurationSec: 45,
    caps: {
      firstFrame: true,
      lastFrame: true,
      referenceImages: true,
      referenceVoices: false,
      keyframes: false,
      extend: false,
      nativeAudio: true,
      pinsWithRefs: false,
    },
    requiredEnv: ['KLING_API_KEY'],
    bestFor: 'Up to 45s multi-shot chapters, 9 refer_image refs, native audio, 480p draft mode, and Video Intro Optimization (auto-trims turnaround grids). Live Kling dispatch is not enabled yet, so requests fall back to Grok Imagine.',
  },
];

const ENGINE_BY_ID = new Map(ENGINE_SPECS.map((spec) => [spec.id, spec]));

export function engineSpec(id?: string | null): EngineSpec | undefined {
  if (!id) return undefined;
  return ENGINE_BY_ID.get(id);
}

export function engineConfigured(spec: EngineSpec): boolean {
  if (spec.provider === 'muse') {
    return Boolean(process.env.META_MUSE_API_KEY || process.env.MODEL_API_KEY);
  }
  return spec.requiredEnv.every((key) => Boolean(process.env[key]));
}

export function minDurationForEngine(id: string): number {
  switch (id) {
    case 'runway/gen-4.5':
    case 'wan/2.7':
    case 'wan/3.0-prime':
      return 2;
    case 'pixverse/v7':
      return 3;
    case 'bytedance/seedance-2.5':
    case 'bytedance/seedance-2.6':
    case 'bytedance/seedance-2.6-flash':
    case 'runway/seedance-2.5':
    case 'minimax/h3':
    case 'meta/muse-video-2':
      return 4;
    case 'ltx/2.5-fast':
      return 6;
    case 'kling-4.5':
      return 3;
    default:
      return 1;
  }
}

export function clampEngineDuration(id: string, duration?: number, fallback = 8): number {
  const spec = engineSpec(id);
  const max = spec?.maxDurationSec ?? 15;
  const min = minDurationForEngine(id);
  let next = Math.round(duration || fallback);
  if (!Number.isFinite(next)) next = fallback;
  next = Math.min(max, Math.max(min, next));
  if (id === 'ltx/2.5-fast') {
    const even = next % 2 === 0 ? next : next + 1;
    return Math.min(max, Math.max(min, even));
  }
  return next;
}

export function grokFallbackModel(opts: { trialEligible: boolean; paidAccess: boolean }): string {
  if (opts.trialEligible || !opts.paidAccess) return 'grok-imagine-video-1.5-lite';
  return 'grok-imagine-video-1.5';
}
