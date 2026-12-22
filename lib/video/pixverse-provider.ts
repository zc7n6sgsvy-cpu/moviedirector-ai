import { randomUUID } from 'crypto';
import { clampEngineDuration } from '@/lib/video/engines';
import { pollJob } from '@/lib/video/poll';
import {
  aspectRatio,
  collectDroppedControls,
  publicUrl,
  readJson,
  requireProviderKey,
  throwProviderHttpError,
} from '@/lib/video/adapter-utils';
import { ProviderError, type VideoGenerateRequest, type VideoGenerateResult, type VideoProvider } from '@/lib/video/types';

function pixverseHeaders() {
  return {
    'API-KEY': requireProviderKey('PIXVERSE_API_KEY', 'pixverse'),
    'Ai-trace-id': randomUUID(),
    'Content-Type': 'application/json',
  };
}

function pixverseQuality(input: VideoGenerateRequest): string {
  const raw = (input.resolution || '720p').toLowerCase();
  if (raw === '480p' || raw === '720p' || raw === '1080p' || raw === '2k') return raw;
  return '720p';
}

export function buildPixversePayload(input: VideoGenerateRequest): { path: string; body: Record<string, unknown> } {
  const duration = clampEngineDuration('pixverse/v7', input.duration, 5);
  const first = publicUrl(input.imageUrl);
  const quality = pixverseQuality(input);
  if (first) {
    return {
      path: '/openapi/v2/video/img/generate',
      body: {
        model: 'v7',
        prompt: input.prompt,
        duration,
        quality,
        img_url: first,
        generate_audio_switch: true,
      },
    };
  }
  return {
    path: '/openapi/v2/video/text/generate',
    body: {
      model: 'v7',
      prompt: input.prompt,
      duration,
      quality,
      aspect_ratio: aspectRatio(input),
      generate_audio_switch: true,
    },
  };
}

function assertPixverseOk(data: Record<string, unknown>, fallback: string) {
  const errCode = Number(data.ErrCode ?? 0);
  if (errCode !== 0) {
    throw new ProviderError(String(data.ErrMsg || fallback), {
      provider: 'pixverse',
      status: 400,
      retryable: errCode === 500 || errCode === 429,
    });
  }
}

async function pollPixverse(videoId: string | number): Promise<string> {
  return pollJob<string>({
    timeoutMessage: 'PixVerse generation timed out',
    check: async () => {
      const response = await fetch(`https://app-api.pixverse.ai/openapi/v2/video/result/${videoId}`, {
        headers: pixverseHeaders(),
      });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('pixverse', response, data, 'PixVerse status check failed');
      assertPixverseOk(data, 'PixVerse status check failed');
      const resp = data.Resp && typeof data.Resp === 'object' ? (data.Resp as Record<string, unknown>) : {};
      const status = Number(resp.status);
      if (status === 1) {
        const url = typeof resp.url === 'string' ? resp.url : '';
        if (!url) throw new ProviderError('PixVerse returned no video URL', { provider: 'pixverse', status: 502, retryable: true });
        return { done: true as const, value: url };
      }
      if (status === 7 || status === 8) {
        throw new ProviderError(status === 7 ? 'PixVerse moderation failed' : 'PixVerse generation failed', {
          provider: 'pixverse',
          status: 502,
          retryable: status === 8,
        });
      }
      return { done: false as const };
    },
  });
}

export const pixverseVideoProvider: VideoProvider = {
  id: 'pixverse',
  supports(model) {
    return model === 'pixverse/v7';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const droppedControls = collectDroppedControls('pixverse/v7', input);
    const { path, body } = buildPixversePayload(input);
    const response = await fetch(`https://app-api.pixverse.ai${path}`, {
      method: 'POST',
      headers: pixverseHeaders(),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('pixverse', response, data, 'PixVerse generation failed to start');
    assertPixverseOk(data, 'PixVerse generation failed to start');
    const resp = data.Resp && typeof data.Resp === 'object' ? (data.Resp as { video_id?: unknown }) : {};
    if (resp.video_id == null) {
      throw new ProviderError('PixVerse returned no video id', { provider: 'pixverse', status: 502, retryable: true });
    }
    const url = await pollPixverse(resp.video_id as string | number);
    return { url, duration: Number(body.duration), model: 'pixverse/v7', provider: 'pixverse', droppedControls };
  },
};
