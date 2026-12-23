import { clampEngineDuration } from '@/lib/video/engines';
import { pollJob } from '@/lib/video/poll';
import {
  aspectRatio,
  collectDroppedControls,
  publicUrl,
  publicUrls,
  readJson,
  requireProviderKey,
  throwProviderHttpError,
} from '@/lib/video/adapter-utils';
import { ProviderError, type VideoGenerateRequest, type VideoGenerateResult, type VideoProvider } from '@/lib/video/types';

export function dashscopeBaseUrl(): string {
  return process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/api/v1';
}

function dashscopeHeaders(asyncMode = false) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${requireProviderKey('DASHSCOPE_API_KEY', 'dashscope')}`,
    'Content-Type': 'application/json',
  };
  if (asyncMode) headers['X-DashScope-Async'] = 'enable';
  return headers;
}

function wanResolution(input: VideoGenerateRequest, allow480 = false): '480P' | '720P' | '1080P' {
  const raw = (input.resolution || '').toLowerCase();
  if (raw === '1080p') return '1080P';
  if (allow480 && raw === '480p') return '480P';
  return '720P';
}

function wanEngineId(model?: string): 'wan/2.7' | 'wan/3.0-prime' {
  return model === 'wan/3.0-prime' ? 'wan/3.0-prime' : 'wan/2.7';
}

export function buildDashscopePayload(input: VideoGenerateRequest): Record<string, unknown> {
  const engineId = wanEngineId(input.model);
  const duration = clampEngineDuration(engineId, input.duration, 5);
  const first = publicUrl(input.imageUrl);
  const last = publicUrl(input.lastFrameUrl);
  const clip = publicUrl(input.videoUrl);
  const refs = publicUrls(input.referenceImageUrls, 10);

  if (engineId === 'wan/3.0-prime') {
    const media: Array<{ type: string; url: string }> = [];
    if (clip) media.push({ type: 'reference_video', url: clip });
    else if (first) media.push({ type: 'first_frame', url: first });
    if (last && first) media.push({ type: 'last_frame', url: last });
    if (!first && !last && !clip) {
      for (const url of refs) media.push({ type: 'reference_image', url });
    }
    const payload: Record<string, unknown> = {
      model: 'wan3.0-video-prime',
      input: media.length ? { prompt: input.prompt, media } : { prompt: input.prompt },
      parameters: {
        resolution: wanResolution(input, true),
        duration,
        prompt_extend: true,
        watermark: false,
        audio: true,
        ratio: first || last || clip ? 'adaptive' : aspectRatio(input),
      },
    };
    return payload;
  }

  if (first || last || clip) {
    const media: Array<{ type: string; url: string }> = [];
    if (clip) media.push({ type: 'first_clip', url: clip });
    else if (first) media.push({ type: 'first_frame', url: first });
    if (last) media.push({ type: 'last_frame', url: last });
    return {
      model: 'wan2.7-i2v',
      input: { prompt: input.prompt, media },
      parameters: { resolution: wanResolution(input), duration, prompt_extend: true, watermark: false },
    };
  }
  return {
    model: 'wan2.7-t2v',
    input: { prompt: input.prompt },
    parameters: {
      resolution: wanResolution(input),
      ratio: aspectRatio(input),
      duration,
      prompt_extend: true,
      watermark: false,
    },
  };
}

async function pollDashscope(taskId: string): Promise<string> {
  return pollJob<string>({
    timeoutMessage: 'Wan generation timed out',
    initialDelayMs: 4000,
    check: async () => {
      const response = await fetch(`${dashscopeBaseUrl()}/tasks/${taskId}`, { headers: dashscopeHeaders() });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('dashscope', response, data, 'Wan status check failed');
      const output = data.output && typeof data.output === 'object' ? (data.output as Record<string, unknown>) : {};
      const status = String(output.task_status || '');
      if (status === 'SUCCEEDED') {
        const url = typeof output.video_url === 'string' ? output.video_url : '';
        if (!url) throw new ProviderError('Wan returned no video URL', { provider: 'dashscope', status: 502, retryable: true });
        return { done: true as const, value: url };
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
        throw new ProviderError(String(output.message || 'Wan generation failed'), {
          provider: 'dashscope',
          status: 502,
          retryable: status === 'FAILED',
        });
      }
      return { done: false as const };
    },
  });
}

export const dashscopeVideoProvider: VideoProvider = {
  id: 'dashscope',
  supports(model) {
    return model === 'wan/2.7' || model === 'wan/3.0-prime';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const engineId = wanEngineId(input.model);
    const droppedControls = collectDroppedControls(engineId, input);
    const body = buildDashscopePayload({ ...input, model: engineId });
    const response = await fetch(`${dashscopeBaseUrl()}/services/aigc/video-generation/video-synthesis`, {
      method: 'POST',
      headers: dashscopeHeaders(true),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('dashscope', response, data, 'Wan generation failed to start');
    const output = data.output && typeof data.output === 'object' ? (data.output as { task_id?: unknown }) : {};
    const taskId = typeof output.task_id === 'string' ? output.task_id : '';
    if (!taskId) throw new ProviderError('Wan returned no task id', { provider: 'dashscope', status: 502, retryable: true });
    const url = await pollDashscope(taskId);
    const parameters = body.parameters as { duration?: number };
    return { url, duration: parameters.duration, model: engineId, provider: 'dashscope', droppedControls };
  },
};
