import { buildXaiVideoBody, resolveVideoMode, resolveVideoModel } from '@/lib/video/xai-payload';
import type { VideoGenerateRequest, VideoGenerateResult, VideoProvider } from '@/lib/video/types';

function getApiKey() {
  const key = process.env.XAI_API_KEY;
  if (!key) throw new Error('XAI_API_KEY is not configured');
  return key;
}

async function startVideoJob(body: Record<string, unknown>) {
  const response = await fetch('https://api.x.ai/v1/videos/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.error || 'Video generation failed to start');
  }
  return data.request_id as string;
}

async function pollVideoJob(requestId: string, timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`https://api.x.ai/v1/videos/${requestId}`, {
      headers: { Authorization: `Bearer ${getApiKey()}` },
    });
    const data = await response.json();
    if (data.status === 'done') {
      return {
        url: data.video.url as string,
        duration: data.video.duration as number | undefined,
        model: data.model as string | undefined,
      };
    }
    if (data.status === 'failed') {
      throw new Error(data.error?.message || 'Video generation failed');
    }
    if (data.status === 'expired') {
      throw new Error('Video generation request expired');
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error('Video generation timed out');
}

async function extendVideo(input: VideoGenerateRequest) {
  if (!input.videoUrl) throw new Error('videoUrl required for extend-video');
  const model = resolveVideoModel(input);
  const response = await fetch('https://api.x.ai/v1/videos/extensions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      prompt: input.prompt,
      video: { url: input.videoUrl },
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message || 'Video extension failed to start');
  return pollVideoJob(data.request_id);
}

export const xaiVideoProvider: VideoProvider = {
  id: 'xai',
  supports(model) {
    if (!model) return true;
    return model.startsWith('grok-imagine-video');
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const mode = resolveVideoMode(input);
    const result = mode === 'extend-video' ? await extendVideo(input) : await pollVideoJob(await startVideoJob(buildXaiVideoBody(input)));
    return { ...result, provider: 'xai' };
  },
};
