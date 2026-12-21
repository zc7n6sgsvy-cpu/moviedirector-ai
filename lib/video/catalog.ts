export type VideoEngineId =
  | 'grok-imagine-video-1.5-lite'
  | 'grok-imagine-video-1.5'
  | 'bytedance/seedance-2.5'
  | 'bytedance/seedance-2.6';

export type VideoEngineInfo = {
  id: VideoEngineId;
  provider: 'xai' | 'replicate';
  label: string;
  tier: 'trial' | 'pro';
  maxDurationSec: number;
  enabled: boolean;
  disabledReason?: string;
  notes: string;
};

export function replicateConfigured(): boolean {
  return Boolean(process.env.REPLICATE_API_TOKEN);
}

export function listVideoEngines(): VideoEngineInfo[] {
  const replicateOn = replicateConfigured();
  const seedanceReason = replicateOn ? undefined : 'Connect REPLICATE_API_TOKEN to enable';
  return [
    {
      id: 'grok-imagine-video-1.5-lite',
      provider: 'xai',
      label: 'Grok Imagine Video 1.5 Lite',
      tier: 'trial',
      maxDurationSec: 8,
      enabled: true,
      notes: 'Fast drafts and starter trial tokens at 480p.',
    },
    {
      id: 'grok-imagine-video-1.5',
      provider: 'xai',
      label: 'Grok Imagine Video 1.5',
      tier: 'pro',
      maxDurationSec: 15,
      enabled: true,
      notes: 'Continuity Lock: 14 image refs, 3 voices, first/last frame, 4 keyframes.',
    },
    {
      id: 'bytedance/seedance-2.5',
      provider: 'replicate',
      label: 'Seedance 2.5',
      tier: 'pro',
      maxDurationSec: 30,
      enabled: replicateOn,
      disabledReason: seedanceReason,
      notes: 'Multi-shot dialogue scenes up to 30s. Cannot combine first/last frame pins with reference images.',
    },
    {
      id: 'bytedance/seedance-2.6',
      provider: 'replicate',
      label: 'Seedance 2.6',
      tier: 'pro',
      maxDurationSec: 30,
      enabled: replicateOn,
      disabledReason: seedanceReason,
      notes: 'Newer Seedance dialogue engine, up to 30s. Same first/last vs reference constraint.',
    },
  ];
}

export function isSeedanceModel(model?: string | null): boolean {
  return Boolean(model && model.includes('seedance'));
}
