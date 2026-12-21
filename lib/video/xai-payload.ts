import {
  MAX_VIDEO_KEYFRAMES,
  MAX_VIDEO_REFERENCE_IMAGES_15,
  MAX_VIDEO_REFERENCE_IMAGES_LEGACY,
  MAX_VIDEO_REFERENCE_VOICES,
  XAI_VIDEO_MODEL_DRAFT,
  XAI_VIDEO_MODEL_FINAL,
  type VideoGenerateRequest,
  type VideoMode,
} from '@/lib/video/types';

const HTTPS = /^https?:\/\//i;

export function isPublicMediaUrl(url: unknown): url is string {
  return typeof url === 'string' && HTTPS.test(url);
}

export function uniquePublicUrls(urls: unknown[], max: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    if (!isPublicMediaUrl(raw)) continue;
    const key = raw.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
    if (out.length >= max) break;
  }
  return out;
}

export function snapKeyframeTimestamp(timestampSec: number, durationSec: number): number | null {
  if (!Number.isFinite(timestampSec) || !Number.isFinite(durationSec)) return null;
  const snapped = Math.round(timestampSec * 3) / 3;
  if (snapped <= 0 || snapped >= durationSec) return null;
  return Number(snapped.toFixed(3));
}

export function resolveVideoModel(input: VideoGenerateRequest): string {
  if (input.model) return input.model;
  const needsContinuity =
    Boolean(input.referenceImageUrls?.length) ||
    Boolean(input.referenceVoiceIds?.length) ||
    Boolean(input.lastFrameUrl) ||
    Boolean(input.keyframes?.length);
  if (input.quality === 'draft' && !needsContinuity) {
    return process.env.XAI_VIDEO_DRAFT_MODEL || XAI_VIDEO_MODEL_DRAFT;
  }
  return process.env.XAI_VIDEO_MODEL || XAI_VIDEO_MODEL_FINAL;
}

export function maxReferenceImagesForModel(model: string): number {
  if (model.includes('1.5') && !model.includes('lite')) return MAX_VIDEO_REFERENCE_IMAGES_15;
  if (model.includes('lite')) return 0;
  return MAX_VIDEO_REFERENCE_IMAGES_LEGACY;
}

export function resolveVideoMode(input: VideoGenerateRequest): VideoMode {
  if (input.mode) return input.mode;
  if (input.videoUrl) return 'extend-video';
  if (input.imageUrl) return 'image-to-video';
  if (input.referenceImageUrls?.length || input.referenceVoiceIds?.length || input.lastFrameUrl || input.keyframes?.length) {
    return 'reference-to-video';
  }
  return 'text-to-video';
}

/**
 * Build the xAI /v1/videos/generations body.
 * On 1.5, `image` may pin the first frame alongside reference_images.
 * When that happens, image takes <IMAGE_0> and refs start at <IMAGE_1>.
 */
export function buildXaiVideoBody(input: VideoGenerateRequest): Record<string, unknown> {
  const duration = Math.min(15, Math.max(1, Math.round(input.duration || 8)));
  const model = resolveVideoModel(input);
  const mode = resolveVideoMode(input);
  const isLite = model.includes('lite');
  const is15 = model.includes('1.5') && !isLite;

  const wants1080 = (input.resolution || '').toLowerCase() === '1080p';
  const resolution =
    (!isLite && (input.referenceImageUrls?.length || input.lastFrameUrl || input.keyframes?.length) && wants1080)
      ? '720p'
      : input.resolution || '720p';

  const body: Record<string, unknown> = {
    model,
    prompt: input.prompt,
    duration,
    aspect_ratio: input.aspectRatio || '16:9',
    resolution: isLite ? ((input.resolution || '').toLowerCase() === '480p' ? '480p' : '720p') : resolution,
  };

  const firstFrame = isPublicMediaUrl(input.imageUrl) ? input.imageUrl : undefined;
  const lastFrame = is15 && isPublicMediaUrl(input.lastFrameUrl) ? input.lastFrameUrl : undefined;
  const maxRefs = maxReferenceImagesForModel(model);
  const refs = uniquePublicUrls(input.referenceImageUrls || [], maxRefs).filter(
    (url) => url !== firstFrame && url !== lastFrame
  );

  if (firstFrame) {
    body.image = { url: firstFrame };
  }

  if (!isLite && refs.length) {
    body.reference_images = refs.map((url) => ({ url }));
  }

  if (lastFrame) {
    body.last_frame = { url: lastFrame };
  }

  if (is15 && input.keyframes?.length) {
    const frames = [];
    for (const kf of input.keyframes) {
      if (!isPublicMediaUrl(kf.imageUrl)) continue;
      const ts = snapKeyframeTimestamp(kf.timestampSec, duration);
      if (ts == null) continue;
      frames.push({ image: { url: kf.imageUrl }, timestamp_s: ts });
      if (frames.length >= MAX_VIDEO_KEYFRAMES) break;
    }
    if (frames.length) body.keyframes = frames;
  }

  const voices = (input.referenceVoiceIds || [])
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .slice(0, MAX_VIDEO_REFERENCE_VOICES);
  if (!isLite && voices.length) {
    body.reference_audios = voices.map((voice_id) => ({ voice_id }));
  }

  // Lite cannot take refs/pins — if caller asked for continuity, caller should have routed to 1.5.
  if (isLite) {
    delete body.reference_images;
    delete body.reference_audios;
    delete body.last_frame;
    delete body.keyframes;
  }

  void mode;
  return body;
}

export function imageTagOffset(hasPinnedFirstFrame: boolean): number {
  return hasPinnedFirstFrame ? 1 : 0;
}
