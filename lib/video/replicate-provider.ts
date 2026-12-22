import { engineSpec } from '@/lib/video/engines';
import { buildSeedanceInput } from '@/lib/video/seedance-payload';
import type { VideoGenerateRequest, VideoGenerateResult, VideoProvider } from '@/lib/video/types';

function getToken() {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) throw new Error('REPLICATE_API_TOKEN is not configured');
  return token;
}

async function pollPrediction(id: string, timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await fetch(`https://api.replicate.com/v1/predictions/${id}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    const data = await response.json();
    if (data.status === 'succeeded') {
      const output = data.output;
      const url = Array.isArray(output) ? output[0] : output;
      if (!url || typeof url !== 'string') throw new Error('Seedance returned no video URL');
      return url;
    }
    if (data.status === 'failed' || data.status === 'canceled') {
      throw new Error(data.error || 'Seedance generation failed');
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error('Seedance generation timed out');
}

export const replicateVideoProvider: VideoProvider = {
  id: 'replicate',
  supports(model) {
    if (!model) return false;
    const spec = engineSpec(model);
    if (spec) return spec.provider === 'replicate';
    return model.startsWith('bytedance/') && model.includes('seedance');
  },
  async generate(input: VideoGenerateRequest): Promise<VideoGenerateResult> {
    const model = input.model || 'bytedance/seedance-2.5';
    const response = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getToken()}`,
        'Content-Type': 'application/json',
        Prefer: 'wait',
      },
      body: JSON.stringify({ input: buildSeedanceInput(input) }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data?.detail || data?.error || 'Seedance generation failed to start');
    }
    const url =
      data.status === 'succeeded'
        ? Array.isArray(data.output)
          ? data.output[0]
          : data.output
        : await pollPrediction(data.id);
    if (!url || typeof url !== 'string') throw new Error('Seedance returned no video URL');
    return { url, duration: input.duration, model, provider: 'replicate' };
  },
};
