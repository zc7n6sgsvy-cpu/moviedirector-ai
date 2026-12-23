/**
 * Client-safe helper for non-blocking director feedback events.
 * Never throws into UI flows.
 */

export type TrainingFeedbackPayload = {
  surface: 'first_ad' | 'script_presets' | 'pro_beats' | 'narrative_engine' | 'director_controls';
  action: 'accept' | 'edit' | 'lock_beat' | 'regenerate' | 'export_publish';
  mode?: string;
  presetId?: string;
  scope?: string;
  beforeText?: string;
  afterText?: string;
  lockedBeatIds?: string[];
  chosenOutput?: string;
  rejectedOutput?: string;
  input?: unknown;
  output?: unknown;
  projectId?: string;
  isDemo?: boolean;
};

export function fireTrainingFeedback(token: string | null | undefined, payload: TrainingFeedbackPayload): void {
  try {
    if (!token) return;
    if (payload.isDemo || (payload.projectId && payload.projectId.startsWith('demo-'))) return;
    void fetch('/api/training/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Training feedback must never interrupt directing.
  }
}

export function fireFirstAdPulse(
  token: string | null | undefined,
  payload: {
    mode?: string;
    action?: string;
    projectId?: string;
    isDemo?: boolean;
    context?: unknown;
  }
): void {
  try {
    if (!token) return;
    if (payload.isDemo || (payload.projectId && payload.projectId.startsWith('demo-'))) return;
    void fetch('/api/first-ad', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // First AD logging must never interrupt navigation.
  }
}
