import { clampEngineDuration, engineSpec } from '@/lib/video/engines';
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

const RUNWAY_BASE = 'https://api.dev.runwayml.com/v1';

function runwayHeaders() {
  return {
    Authorization: `Bearer ${requireProviderKey('RUNWAYML_API_SECRET', 'runway')}`,
    'Content-Type': 'application/json',
    'X-Runway-Version': '2024-11-06',
  };
}

function runwayRatio(input: VideoGenerateRequest, model: string): string {
  const portrait = aspectRatio(input) === '9:16';
  if (model === 'runway/seedance-2.5') return portrait ? '720:1280' : '1280:720';
  return portrait ? '720:1280' : '1280:720';
}

export function buildRunwayPayload(input: VideoGenerateRequest): { path: string; body: Record<string, unknown> } {
  const model = input.model || 'runway/gen-4.5';
  const spec = engineSpec(model);
  const vendorModel = spec?.vendorModel || 'gen4.5';
  const duration = clampEngineDuration(model, input.duration, 5);
  const promptText = (input.prompt || '').slice(0, vendorModel === 'gen4.5' ? 1000 : 15000);
  const first = publicUrl(input.imageUrl);
  const last = publicUrl(input.lastFrameUrl);
  const refs = publicUrls(input.referenceImageUrls, 9);
  assertPinsAndRefs(model, input);

  if (vendorModel === 'gen4.5') {
    const body: Record<string, unknown> = {
      model: 'gen4.5',
      promptText,
      ratio: runwayRatio(input, model),
      duration,
    };
    if (first) {
      body.promptImage = first;
      return { path: '/image_to_video', body };
    }
    return { path: '/text_to_video', body };
  }

  if ((first || last) && refs.length) {
    throw new EngineConstraintError('Seedance cannot combine first/last frame pins with reference images.');
  }
  if (last && !first) {
    throw new EngineConstraintError('Last-frame pinning requires a first-frame image.');
  }

  const body: Record<string, unknown> = {
    model: 'seedance2_5',
    promptText,
    ratio: runwayRatio(input, model),
    duration,
    audio: true,
  };
  if (first && last) {
    body.promptImage = [
      { uri: first, position: 'first' },
      { uri: last, position: 'last' },
    ];
    return { path: '/image_to_video', body };
  }
  if (first) {
    body.promptImage = first;
    return { path: '/image_to_video', body };
  }
  if (refs.length) {
    body.promptImage = refs.map((uri) => ({ uri }));
    return { path: '/image_to_video', body };
  }
  return { path: '/text_to_video', body };
}

async function pollRunwayTask(id: string): Promise<string> {
  return pollJob<string>({
    timeoutMessage: 'Runway generation timed out',
    check: async () => {
      const response = await fetch(`${RUNWAY_BASE}/tasks/${id}`, { headers: runwayHeaders() });
      const data = await readJson(response);
      if (!response.ok) throwProviderHttpError('runway', response, data, 'Runway status check failed');
      const status = String(data.status || '');
      if (status === 'SUCCEEDED') {
        const output = data.output;
        const url = Array.isArray(output) ? output[0] : output;
        if (!url || typeof url !== 'string') {
          throw new ProviderError('Runway returned no video URL', { provider: 'runway', status: 502, retryable: true });
        }
        return { done: true as const, value: url };
      }
      if (status === 'FAILED') {
        throw new ProviderError(String(data.failure || 'Runway generation failed'), {
          provider: 'runway',
          status: 502,
          retryable: true,
        });
      }
      return { done: false as const };
    },
  });
}

export const runwayVideoProvider: VideoProvider = {
  id: 'runway',
  supports(model) {
    return engineSpec(model)?.provider === 'runway';
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const model = input.model || 'runway/gen-4.5';
    const droppedControls = collectDroppedControls(model, input);
    const { path, body } = buildRunwayPayload({ ...input, model });
    const response = await fetch(`${RUNWAY_BASE}${path}`, {
      method: 'POST',
      headers: runwayHeaders(),
      body: JSON.stringify(body),
    });
    const data = await readJson(response);
    if (!response.ok) throwProviderHttpError('runway', response, data, 'Runway generation failed to start');
    const id = typeof data.id === 'string' ? data.id : '';
    if (!id) throw new ProviderError('Runway returned no task id', { provider: 'runway', status: 502, retryable: true });
    const url = await pollRunwayTask(id);
    return { url, duration: Number(body.duration) || input.duration, model, provider: 'runway', droppedControls };
  },
};
