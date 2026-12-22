import { engineSpec, type EngineCaps } from '@/lib/video/engines';
import { isPublicMediaUrl, uniquePublicUrls } from '@/lib/video/xai-payload';
import { EngineConstraintError, ProviderError, type VideoGenerateRequest } from '@/lib/video/types';

export function requireProviderKey(envName: string, provider: string): string {
  const value = process.env[envName];
  if (!value) {
    throw new ProviderError('Video engine is not configured', {
      provider,
      status: 503,
      retryable: false,
    });
  }
  return value;
}

export function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const data = await response.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function throwProviderHttpError(
  provider: string,
  response: Response,
  data: Record<string, unknown>,
  fallback: string
): never {
  const nested = data.error;
  const message =
    (typeof data.message === 'string' && data.message) ||
    (typeof data.detail === 'string' && data.detail) ||
    (typeof nested === 'string' && nested) ||
    (nested && typeof nested === 'object' && typeof (nested as { message?: unknown }).message === 'string'
      ? String((nested as { message: string }).message)
      : '') ||
    fallback;
  throw new ProviderError(message, {
    provider,
    status: response.status,
    retryable: retryableStatus(response.status),
  });
}

export function publicUrl(url?: string): string | undefined {
  return isPublicMediaUrl(url) ? url : undefined;
}

export function publicUrls(urls: unknown[] | undefined, max: number): string[] {
  return uniquePublicUrls(urls || [], max);
}

export function collectDroppedControls(model: string, input: VideoGenerateRequest): string[] {
  const caps = engineSpec(model)?.caps;
  if (!caps) return [];
  const dropped: string[] = [];
  const refs = publicUrls(input.referenceImageUrls, 30);
  if (!caps.firstFrame && publicUrl(input.imageUrl)) dropped.push('firstFrame');
  if (!caps.lastFrame && publicUrl(input.lastFrameUrl)) dropped.push('lastFrame');
  if (!caps.referenceImages && refs.length) dropped.push('referenceImages');
  if (!caps.referenceVoices && input.referenceVoiceIds?.length) dropped.push('referenceVoices');
  if (!caps.keyframes && input.keyframes?.length) dropped.push('keyframes');
  if (!caps.extend && input.videoUrl) dropped.push('extend');
  return dropped;
}

export function assertPinsAndRefs(model: string, input: VideoGenerateRequest): void {
  const caps: EngineCaps | undefined = engineSpec(model)?.caps;
  if (!caps || caps.pinsWithRefs) return;
  const hasPin = Boolean(publicUrl(input.imageUrl) || publicUrl(input.lastFrameUrl));
  const refs = publicUrls(input.referenceImageUrls, 30);
  if (hasPin && refs.length) {
    throw new EngineConstraintError(
      'This engine cannot combine first/last frame pins with reference images. Clear one set before generating.'
    );
  }
}

export function aspectRatio(input: VideoGenerateRequest): '9:16' | '16:9' {
  return input.aspectRatio === '9:16' ? '9:16' : '16:9';
}
