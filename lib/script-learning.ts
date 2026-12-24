/**
 * Incremental Script Learning Machine (MovieDirector.ai only).
 * Pure, deterministic scoring over anonymized structural signals from
 * AgentTrainingEvent documents. No retraining, no raw script text, no emails.
 * Events from users who opted out, and events tagged for another studio, are excluded.
 */

import { getPresetPairing, getScriptPreset, isEndingShape, isScriptPresetId, type EndingShape } from '@/lib/script-presets';
import { getSoundtrackPreset, isSoundtrackPresetId } from '@/lib/soundtrack';

export const LEARNING_STUDIO = 'moviedirector' as const;

export type LearningEvent = {
  sessionHash?: string;
  studio?: string;
  surface?: string;
  eventType?: string;
  presetId?: string;
  scope?: string;
  mode?: string;
  feedback?: { action?: string } | null;
  /** Optional explicit ending shape if logged in mode/output metadata. */
  endingShape?: string;
  output?: unknown;
  optedOut?: boolean;
  createdAt?: string | Date;
};

export type LearningInsight = {
  rank: number;
  presetId: string;
  label: string;
  scope?: string;
  endingShape?: EndingShape;
  soundtrackPresetId: string;
  soundtrackLabel: string;
  bpm: number;
  pacingHint: string;
  sequences: number;
  accepts: number;
  locks: number;
  regenerates: number;
  publishes: number;
  acceptanceRate: number;
  lockRate: number;
  regenerateRate: number;
  publishRate: number;
  publishAcceptRate: number;
  completionScore: number;
  summary: string;
  source: 'live' | 'baseline';
};

export type ComputeInsightsOptions = {
  /** sessionHash values belonging to users who opted out after logging (excluded). */
  excludedSessionHashes?: Iterable<string>;
  minSequences?: number;
  limit?: number;
  /** Return baseline preset insights when there is no usable live signal. */
  baselineFallback?: boolean;
};

const WEIGHTS = { accept: 1, lock_beat: 0.6, export_publish: 1.8, edit: 0.15, regenerate: -1.2 };

function eventStudio(e: LearningEvent): string {
  if (typeof e.studio === 'string' && e.studio.trim()) return e.studio.trim().toLowerCase();
  const out = e.output as { studio?: unknown } | undefined;
  if (out && typeof out === 'object' && typeof out.studio === 'string') return out.studio.trim().toLowerCase();
  return LEARNING_STUDIO;
}

function endingShapeOf(e: LearningEvent): EndingShape | undefined {
  if (isEndingShape(e.endingShape)) return e.endingShape;
  const out = e.output as { endingShape?: unknown } | undefined;
  if (out && typeof out === 'object' && isEndingShape(out.endingShape)) return out.endingShape;
  return undefined;
}

export type MusicPacingSuggestion = {
  soundtrackPresetId: string;
  soundtrackLabel: string;
  bpm: number;
  pacingHint: string;
  intensity: number;
};

/** Translate a soundtrack preset and ending shape into actionable cut-cadence & music guidance. */
export function pacingSuggestionFor(soundtrackPresetId: string, endingShape?: EndingShape): MusicPacingSuggestion {
  const st = getSoundtrackPreset(soundtrackPresetId);
  const tempoCue =
    st.bpm >= 120
      ? 'fast 2–3s cuts with punchy transitions'
      : st.bpm >= 95
        ? 'crisp 3–4s cadence with reactive cutaways'
        : 'lingering 4–6s holds with breathing room on faces';
  const endingCue =
    endingShape === 'reversal' || endingShape === 'intrusion'
      ? 'cut before the reaction on the final beat'
      : endingShape === 'revelation' || endingShape === 'deadline'
        ? 'drop music 1s before the reveal then swell'
        : endingShape === 'payoff'
          ? 'hold the closing frame while the ending bed fades out'
          : endingShape === 'button' || endingShape === 'tag' || endingShape === 'cta'
            ? 'land a crisp button beat on the final line'
            : 'let the closing cue resolve cleanly over the final shot';
  return {
    soundtrackPresetId: st.id,
    soundtrackLabel: st.label,
    bpm: st.bpm,
    pacingHint: `${tempoCue}; ${endingCue}.`,
    intensity: st.bpm >= 120 ? 0.72 : st.bpm >= 95 ? 0.62 : 0.55,
  };
}

const pct = (n: number) => Math.round(n * 100);

export function baselineInsights(limit = 5): LearningInsight[] {
  const ids = ['emotional-fantasy-journey', 'mystery-drama', 'high-stakes-action', 'slice-of-life-character', 'intense-battle'];
  return ids.slice(0, limit).map((id, i) => {
    const pairing = getPresetPairing(id);
    const st = getSoundtrackPreset(pairing.soundtrackPresetId);
    const pacing = pacingSuggestionFor(pairing.soundtrackPresetId, pairing.endingShape);
    return {
      rank: i + 1,
      presetId: id,
      label: pairing.label,
      endingShape: pairing.endingShape,
      soundtrackPresetId: pairing.soundtrackPresetId,
      soundtrackLabel: st.label,
      bpm: pacing.bpm,
      pacingHint: pacing.pacingHint,
      sequences: 0,
      accepts: 0,
      locks: 0,
      regenerates: 0,
      publishes: 0,
      acceptanceRate: 0,
      lockRate: 0,
      regenerateRate: 0,
      publishRate: 0,
      publishAcceptRate: 0,
      completionScore: 0,
      summary: `${pairing.label} is a strong starting style — pair it with ${st.label} music and a ${pairing.endingShape} ending.`,
      source: 'baseline' as const,
    };
  });
}

export function computeScriptInsights(events: LearningEvent[], opts: ComputeInsightsOptions = {}): LearningInsight[] {
  const excluded = new Set(opts.excludedSessionHashes || []);
  const minSequences = opts.minSequences ?? 1;
  const limit = opts.limit ?? 8;

  type Group = {
    presetId: string;
    scope?: string;
    sequences: number;
    accepts: number;
    locks: number;
    edits: number;
    regenerates: number;
    publishes: number;
    endings: Map<string, number>;
  };
  const groups = new Map<string, Group>();

  for (const e of events || []) {
    if (!e || typeof e !== 'object') continue;
    if (e.optedOut === true) continue;
    if (e.sessionHash && excluded.has(e.sessionHash)) continue;
    if (eventStudio(e) !== LEARNING_STUDIO) continue;
    if (!isScriptPresetId(e.presetId)) continue;
    const scope = typeof e.scope === 'string' && e.scope ? e.scope : undefined;
    const key = `${e.presetId}|${scope || ''}`;
    let g = groups.get(key);
    if (!g) {
      g = { presetId: e.presetId, scope, sequences: 0, accepts: 0, locks: 0, edits: 0, regenerates: 0, publishes: 0, endings: new Map() };
      groups.set(key, g);
    }
    if (e.eventType === 'generation') g.sequences += 1;
    const action = e.feedback?.action;
    if (action === 'accept') g.accepts += 1;
    else if (action === 'lock_beat') g.locks += 1;
    else if (action === 'edit') g.edits += 1;
    else if (action === 'regenerate') g.regenerates += 1;
    else if (action === 'export_publish') g.publishes += 1;
    const ending = endingShapeOf(e);
    if (ending && (action === 'accept' || action === 'export_publish' || action === 'lock_beat')) {
      g.endings.set(ending, (g.endings.get(ending) || 0) + 1);
    }
  }

  const insights: LearningInsight[] = [];
  for (const g of groups.values()) {
    const feedbackTotal = g.accepts + g.locks + g.edits + g.regenerates + g.publishes;
    const sequences = g.sequences > 0 ? g.sequences : Math.max(g.accepts + g.publishes, feedbackTotal > 0 ? 1 : 0);
    if (sequences < minSequences) continue;
    const denom = Math.max(1, sequences);
    const acceptanceRate = Math.min(1, g.accepts / denom);
    const lockRate = Math.min(1, g.locks / denom);
    const regenerateRate = Math.min(1, g.regenerates / denom);
    const publishRate = Math.min(1, g.publishes / denom);
    const publishAcceptRate = Math.min(1, (g.accepts + g.publishes) / denom);
    const raw =
      g.accepts * WEIGHTS.accept +
      g.locks * WEIGHTS.lock_beat +
      g.edits * WEIGHTS.edit +
      g.publishes * WEIGHTS.export_publish +
      g.regenerates * WEIGHTS.regenerate;
    // Confidence grows with sample size so one lucky sequence can't dominate.
    const confidence = sequences / (sequences + 3);
    const completionScore = Math.round(((raw / denom) * confidence + publishRate * 0.5 + acceptanceRate * 0.25) * 1000) / 1000;

    const pairing = getPresetPairing(g.presetId);
    let endingShape: EndingShape = pairing.endingShape;
    let best = 0;
    for (const [shape, count] of g.endings) {
      if (count > best && isEndingShape(shape)) {
        best = count;
        endingShape = shape;
      }
    }
    const soundtrackPresetId = isSoundtrackPresetId(pairing.soundtrackPresetId)
      ? pairing.soundtrackPresetId
      : 'emotional-slice-of-life';
    const st = getSoundtrackPreset(soundtrackPresetId);
    const pacing = pacingSuggestionFor(soundtrackPresetId, endingShape);
    const label = getScriptPreset(g.presetId as never).label;
    insights.push({
      rank: 0,
      presetId: g.presetId,
      label,
      scope: g.scope,
      endingShape,
      soundtrackPresetId,
      soundtrackLabel: st.label,
      bpm: pacing.bpm,
      pacingHint: pacing.pacingHint,
      sequences,
      accepts: g.accepts,
      locks: g.locks,
      regenerates: g.regenerates,
      publishes: g.publishes,
      acceptanceRate: Math.round(acceptanceRate * 1000) / 1000,
      lockRate: Math.round(lockRate * 1000) / 1000,
      regenerateRate: Math.round(regenerateRate * 1000) / 1000,
      publishRate: Math.round(publishRate * 1000) / 1000,
      publishAcceptRate: Math.round(publishAcceptRate * 1000) / 1000,
      completionScore,
      summary: `${label} is leading with ${pct(publishAcceptRate)}% publish/accept rate across ${sequences} sequence${sequences === 1 ? '' : 's'} — try pairing with ${st.label} music and a ${endingShape} ending.`,
      source: 'live',
    });
  }

  insights.sort(
    (a, b) =>
      b.completionScore - a.completionScore ||
      b.sequences - a.sequences ||
      a.presetId.localeCompare(b.presetId)
  );
  const ranked = insights.slice(0, limit).map((row, i) => ({ ...row, rank: i + 1 }));
  if (!ranked.length && opts.baselineFallback !== false) return baselineInsights(Math.min(limit, 5));
  return ranked;
}
