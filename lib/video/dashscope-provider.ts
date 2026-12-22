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

function wanResolution(input: VideoGenerateRequest): '720P' | '1080P' {
  return (input.resolution || '').toLowerCase() === '1080p' ? '1080P' : '720P';
}

export function buildDashscopePayload(input: VideoGenerateRequest): Record<string, unknown> {
  const duration = clampEngineDuration('wan/2.7', input.duration, 5);
  const first = publicUrl(input.imageUrl);
  const last = publicUrl(input.lastFrameUrl);
  const clip = publicUrl(input.videoUrl);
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
    return model === 'wan/2.7';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const droppedControls = collectDroppedControls('wan/2.7', input);
    const body = buildDashscopePayload(input);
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
    return { url, duration: parameters.duration, model: 'wan/2.7', provider: 'dashscope', droppedControls };
  },
};
