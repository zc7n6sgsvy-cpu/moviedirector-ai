import { isPublicMediaUrl, uniquePublicUrls } from '@/lib/video/xai-payload';
import type { VideoGenerateRequest } from '@/lib/video/types';

export class SeedanceConstraintError extends Error {
  code = 'SEEDANCE_CONSTRAINT' as const;
}

export function validateSeedanceRequest(input: VideoGenerateRequest): void {
  const hasFirst = isPublicMediaUrl(input.imageUrl);
  const hasLast = isPublicMediaUrl(input.lastFrameUrl);
  const refs = uniquePublicUrls(input.referenceImageUrls || [], 30);
  if (hasLast && !hasFirst) {
    throw new SeedanceConstraintError('Seedance last-frame pinning requires a first-frame image.');
  }
  if ((hasFirst || hasLast) && refs.length) {
    throw new SeedanceConstraintError(
      'Seedance cannot combine first/last frame pinning with reference images. Use one mode or switch to Grok Imagine Video 1.5.'
    );
  }
}

export function buildSeedanceInput(input: VideoGenerateRequest): Record<string, unknown> {
  validateSeedanceRequest(input);
  const duration = Math.min(30, Math.max(4, Math.round(input.duration || 8)));
  const first = isPublicMediaUrl(input.imageUrl) ? input.imageUrl : undefined;
  const last = isPublicMediaUrl(input.lastFrameUrl) ? input.lastFrameUrl : undefined;
  const refs = uniquePublicUrls(input.referenceImageUrls || [], 30);
  const pinning = Boolean(first || last);

  const body: Record<string, unknown> = {
    prompt: input.prompt,
    duration,
    resolution: input.resolution || '720p',
    aspect_ratio: pinning ? 'adaptive' : input.aspectRatio || '16:9',
    generate_audio: true,
    watermark: false,
  };

  if (first) body.image = first;
  if (last) body.last_frame_image = last;
  if (!pinning && refs.length) body.reference_images = refs;
  return body;
}
