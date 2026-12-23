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

function ltxHeaders() {
  return {
    Authorization: `Bearer ${requireProviderKey('LTX_API_KEY', 'ltx')}`,
    'Content-Type': 'application/json',
  };
}

function ltxResolution(input: VideoGenerateRequest): string {
  const portrait = aspectRatio(input) === '9:16';
  const wants1080 = (input.resolution || '').toLowerCase() === '1080p';
  if (wants1080) return portrait ? '1080x1920' : '1920x1080';
  return portrait ? '720x1280' : '1280x720';
}

export function buildLtxPayload(input: VideoGenerateRequest): { endpoint: 'text-to-video' | 'image-to-video'; body: Record<string, unknown> } {
  const duration = clampEngineDuration('ltx/2.5-fast', input.duration, 8);
  const first = publicUrl(input.imageUrl);
  const last = publicUrl(input.lastFrameUrl);
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    model: 'ltx-2-5-fast',
    duration,
    resolution: ltxResolution(input),
    fps: 24,
    generate_audio: true,
  };
  if (first) {
    body.image_uri = first;
    if (last) body.last_frame_uri = last;
    return { endpoint: 'image-to-video', body };
  }
  return { endpoint: 'text-to-video', body };
}

async function pollLtxJob(endpoint: string, id: string): Promise<string> {
  return pollJob<string>({
    timeoutMessage: 'LTX generation timed out',
    initialDelayMs: 5000,
    check: async () => {
      const response = await fetch(`https://api.ltx.io/v2/${endpoint}/${id}`, { headers: ltxHeaders() });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('ltx', response, data, 'LTX status check failed');
      const status = String(data.status || '');
      if (status === 'completed') {
        const result = data.result && typeof data.result === 'object' ? (data.result as { video_url?: unknown }) : {};
        const url = typeof result.video_url === 'string' ? result.video_url : '';
        if (!url) throw new ProviderError('LTX returned no video URL', { provider: 'ltx', status: 502, retryable: true });
        return { done: true as const, value: url };
      }
      if (status === 'failed') {
        throw new ProviderError(String(data.error || 'LTX generation failed'), { provider: 'ltx', status: 502, retryable: true });
      }
      return { done: false as const };
    },
  });
}

export const ltxVideoProvider: VideoProvider = {
  id: 'ltx',
  supports(model) {
    return model === 'ltx/2.5-fast';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const droppedControls = collectDroppedControls('ltx/2.5-fast', input);
    if (!publicUrl(input.imageUrl) && publicUrl(input.lastFrameUrl)) droppedControls.push('lastFrame');
    const { endpoint, body } = buildLtxPayload(input);
    const response = await fetch(`https://api.ltx.io/v2/${endpoint}`, {
      method: 'POST',
      headers: ltxHeaders(),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('ltx', response, data, 'LTX generation failed to start');
    const id = typeof data.id === 'string' ? data.id : '';
    if (!id) throw new ProviderError('LTX returned no job id', { provider: 'ltx', status: 502, retryable: true });
    const url = await pollLtxJob(endpoint, id);
    return { url, duration: Number(body.duration), model: 'ltx/2.5-fast', provider: 'ltx', droppedControls };
  },
};
