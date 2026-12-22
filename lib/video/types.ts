export type VideoMode = 'text-to-video' | 'image-to-video' | 'reference-to-video' | 'extend-video';

export type VideoQuality = 'draft' | 'final';

export type VideoKeyframe = {
  imageUrl: string;
  timestampSec: number;
};

export type VideoMediaRef = {
  url?: string;
  fileId?: string;
};

export type VideoGenerateRequest = {
  prompt: string;
  mode?: VideoMode;
  quality?: VideoQuality;
  model?: string;
  imageUrl?: string;
  imageFileId?: string;
  lastFrameUrl?: string;
  lastFrameFileId?: string;
  videoUrl?: string;
  referenceImageUrls?: string[];
  referenceImages?: VideoMediaRef[];
  referenceVoiceIds?: string[];
  keyframes?: VideoKeyframe[];
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
};

export type VideoGenerateResult = {
  url: string;
  duration?: number;
  model?: string;
  provider: string;
  droppedControls?: string[];
};

export interface VideoProvider {
  id: string;
  supports(model?: string): boolean;
  generate(input: VideoGenerateRequest): Promise<VideoGenerateResult>;
}

export class ProviderError extends Error {
  provider: string;
  status: number;
  retryable: boolean;

  constructor(message: string, opts: { provider: string; status: number; retryable: boolean }) {
    super(message);
    this.name = 'ProviderError';
    this.provider = opts.provider;
    this.status = opts.status;
    this.retryable = opts.retryable;
  }
}

export class EngineConstraintError extends Error {
  code = 'ENGINE_CONSTRAINT' as const;
  status = 400 as const;
}

export const XAI_VIDEO_MODEL_FINAL = 'grok-imagine-video-1.5';
export const XAI_VIDEO_MODEL_DRAFT = 'grok-imagine-video-1.5-lite';

/** grok-imagine-video-1.5 Continuity Lock cap */
export const MAX_VIDEO_REFERENCE_IMAGES_15 = 14;
/** Older grok-imagine-video cap, kept for fallback routing */
export const MAX_VIDEO_REFERENCE_IMAGES_LEGACY = 7;
export const MAX_VIDEO_REFERENCE_VOICES = 3;
export const MAX_VIDEO_KEYFRAMES = 4;
