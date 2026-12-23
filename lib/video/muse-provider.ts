import { clampEngineDuration } from '@/lib/video/engines';
import { pollJob } from '@/lib/video/poll';
import {
  aspectRatio,
  collectDroppedControls,
  publicUrl,
  publicUrls,
  readJson,
  throwProviderHttpError,
} from '@/lib/video/adapter-utils';
import { persistBufferAsset } from '@/lib/storage';
import { ProviderError, type VideoGenerateRequest, type VideoGenerateResult, type VideoProvider } from '@/lib/video/types';

export function museApiKey(): string {
  return process.env.META_MUSE_API_KEY || process.env.MODEL_API_KEY || '';
}

export function museConfigured(): boolean {
  return Boolean(museApiKey());
}

export function museBaseUrl(): string {
  return process.env.META_MUSE_BASE_URL || 'https://api.meta.ai/v1';
}

function museHeaders() {
  const key = museApiKey();
  if (!key) {
    throw new ProviderError('Video engine is not configured', {
      provider: 'muse',
      status: 503,
      retryable: false,
    });
  }
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

export function buildMusePayload(input: VideoGenerateRequest): Record<string, unknown> {
  const duration = clampEngineDuration('meta/muse-video-2', input.duration, 10);
  const first = publicUrl(input.imageUrl);
  const refs = publicUrls(input.referenceImageUrls, 20);
  const images = [...(first ? [first] : []), ...refs.filter((url) => url !== first)].slice(0, 20);
  const body: Record<string, unknown> = {
    model: 'muse-video-2.0',
    prompt: input.prompt,
    duration,
    ratio: aspectRatio(input),
    resolution: '720p',
  };
  if (images.length) {
    body.reference_images = images.map((image_url) => ({ image_url }));
  }
  const clip = publicUrl(input.videoUrl);
  if (clip) body.previous_video = { video_url: clip };
  return body;
}

async function museDownloadUrl(videoId: string, completed: Record<string, unknown>): Promise<string> {
  const direct =
    (typeof completed.url === 'string' && completed.url) ||
    (typeof completed.video_url === 'string' && completed.video_url) ||
    '';
  if (direct.startsWith('https://')) return direct;

  const response = await fetch(`${museBaseUrl()}/videos/${videoId}/content`, {
    headers: { Authorization: museHeaders().Authorization },
  });
  if (!response.ok) {
    const data = await readJson(response);
    throwProviderHttpError('muse', response, data, 'Muse Video 2 download failed');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const stored = await persistBufferAsset(buffer, `clips/muse/${videoId}.mp4`, 'video/mp4');
  return stored.url;
}

async function pollMuse(videoId: string): Promise<Record<string, unknown>> {
  return pollJob<Record<string, unknown>>({
    timeoutMessage: 'Muse Video 2 generation timed out',
    initialDelayMs: 4000,
    check: async () => {
      const response = await fetch(`${museBaseUrl()}/videos/${videoId}`, { headers: museHeaders() });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('muse', response, data, 'Muse Video 2 status check failed');
      const status = String(data.status || '');
      if (status === 'completed') return { done: true as const, value: data };
      if (status === 'failed') {
        const error = data.error && typeof data.error === 'object' ? (data.error as { message?: unknown; retryable?: unknown }) : {};
        throw new ProviderError(String(error.message || 'Muse Video 2 generation failed'), {
          provider: 'muse',
          status: 502,
          retryable: error.retryable === true,
        });
      }
      return { done: false as const };
    },
  });
}

export const museVideoProvider: VideoProvider = {
  id: 'muse',
  supports(model) {
    return model === 'meta/muse-video-2';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const droppedControls = collectDroppedControls('meta/muse-video-2', input);
    const body = buildMusePayload(input);
    const response = await fetch(`${museBaseUrl()}/videos`, {
      method: 'POST',
      headers: museHeaders(),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('muse', response, data, 'Muse Video 2 generation failed to start');
    const videoId = typeof data.id === 'string' ? data.id : '';
    if (!videoId) {
      throw new ProviderError('Muse Video 2 returned no video id', {
        provider: 'muse',
        status: 502,
        retryable: true,
      });
    }
    const completed = String(data.status || '') === 'completed' ? data : await pollMuse(videoId);
    const url = await museDownloadUrl(videoId, completed);
    return {
      url,
      duration: typeof body.duration === 'number' ? body.duration : input.duration,
      model: 'meta/muse-video-2',
      provider: 'muse',
      droppedControls,
    };
  },
};
