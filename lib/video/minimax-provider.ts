import { clampEngineDuration } from '@/lib/video/engines';
import { pollJob } from '@/lib/video/poll';
import {
  aspectRatio,
  assertPinsAndRefs,
  collectDroppedControls,
  publicUrl,
  publicUrls,
  readJson,
  requireProviderKey,
  throwProviderHttpError,
} from '@/lib/video/adapter-utils';
import { EngineConstraintError, ProviderError, type VideoGenerateRequest, type VideoGenerateResult, type VideoProvider } from '@/lib/video/types';

function minimaxHeaders() {
  return {
    Authorization: `Bearer ${requireProviderKey('MINIMAX_API_KEY', 'minimax')}`,
    'Content-Type': 'application/json',
  };
}

function minimaxResolution(input: VideoGenerateRequest): '768P' | '2K' {
  const raw = (input.resolution || '').toUpperCase();
  if (raw === '2K' || raw === '1080P' || raw === '1080') return '2K';
  return '768P';
}

export function buildMinimaxPayload(input: VideoGenerateRequest): Record<string, unknown> {
  assertPinsAndRefs('minimax/h3', input);
  const first = publicUrl(input.imageUrl);
  const last = publicUrl(input.lastFrameUrl);
  const refs = publicUrls(input.referenceImageUrls, 9);
  if ((first || last) && refs.length) {
    throw new EngineConstraintError('MiniMax H3 cannot combine first/last frame pins with reference images.');
  }

  const content: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
  if (refs.length) {
    for (const url of refs) content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' });
  } else {
    if (first) content.push({ type: 'image_url', image_url: { url: first }, role: 'first_frame' });
    if (last) content.push({ type: 'image_url', image_url: { url: last }, role: 'last_frame' });
  }

  const duration = clampEngineDuration('minimax/h3', input.duration, 5);
  const pinning = Boolean(first || last) && !refs.length;
  return {
    model: 'MiniMax-H3',
    content,
    duration,
    resolution: minimaxResolution(input),
    ratio: pinning ? 'adaptive' : aspectRatio(input),
    generate_audio: true,
  };
}

async function pollMinimaxTask(taskId: string): Promise<{ url: string; duration?: number }> {
  return pollJob<{ url: string; duration?: number }>({
    timeoutMessage: 'MiniMax generation timed out',
    check: async () => {
      const response = await fetch(`https://api.minimax.io/v2/query/video_generation/${taskId}`, {
        headers: minimaxHeaders(),
      });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('minimax', response, data, 'MiniMax status check failed');
      const task = (data.task && typeof data.task === 'object' ? data.task : data) as Record<string, unknown>;
      const status = String(task.status || '');
      if (status === 'succeeded') {
        const content = task.content && typeof task.content === 'object' ? (task.content as { url?: unknown }) : {};
        const url = typeof content.url === 'string' ? content.url : '';
        if (!url) throw new ProviderError('MiniMax returned no video URL', { provider: 'minimax', status: 502, retryable: true });
        return { done: true as const, value: { url, duration: typeof task.duration === 'number' ? task.duration : undefined } };
      }
      if (status === 'failed' || status === 'cancelled') {
        throw new ProviderError('MiniMax generation failed', { provider: 'minimax', status: 502, retryable: true });
      }
      return { done: false as const };
    },
  });
}

export const minimaxVideoProvider: VideoProvider = {
  id: 'minimax',
  supports(model) {
    return model === 'minimax/h3';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const droppedControls = collectDroppedControls('minimax/h3', input);
    const body = buildMinimaxPayload(input);
    const response = await fetch('https://api.minimax.io/v2/video_generation', {
      method: 'POST',
      headers: minimaxHeaders(),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('minimax', response, data, 'MiniMax generation failed to start');
    const taskId = typeof data.task_id === 'string' ? data.task_id : '';
    if (!taskId) throw new ProviderError('MiniMax returned no task id', { provider: 'minimax', status: 502, retryable: true });
    const result = await pollMinimaxTask(taskId);
    return { url: result.url, duration: result.duration || Number(body.duration), model: 'minimax/h3', provider: 'minimax', droppedControls };
  },
};
