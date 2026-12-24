'use client';

/** "What's performing well" — anonymized script insights + music/pacing suggestions + opt-in/opt-out toggle (MovieDirector.ai). */

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

type Insight = {
  rank: number;
  presetId: string;
  label: string;
  soundtrackPresetId: string;
  soundtrackLabel: string;
  bpm?: number;
  pacingHint?: string;
  endingShape?: string;
  summary: string;
  source: 'live' | 'baseline';
};

type Props = {
  token: string | null;
  onApplyMusic?: (soundtrackPresetId: string, label: string) => void | Promise<void>;
};

export default function LearningInsightsCard({ token, onApplyMusic }: Props) {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [optOut, setOptOut] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/learning/insights', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const data = await res.json();
      setInsights(Array.isArray(data.insights) ? data.insights : []);
      setOptOut(Boolean(data.trainingDataOptOut));
    } catch {
      // Insights are optional.
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!token || optOut === null) return;
    setBusy(true);
    try {
      const res = await fetch('/api/learning/insights', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ trainingDataOptOut: !optOut }),
      });
      if (!res.ok) throw new Error('Could not update preference');
      const data = await res.json();
      setOptOut(Boolean(data.trainingDataOptOut));
      toast.success(data.trainingDataOptOut ? 'Opted out of learning' : 'Opted in to learning');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update preference');
    } finally {
      setBusy(false);
    }
  };

  const applyTopMusic = async (insight: Insight) => {
    if (!onApplyMusic) return;
    setApplying(true);
    try {
      await onApplyMusic(insight.soundtrackPresetId, insight.soundtrackLabel);
    } finally {
      setApplying(false);
    }
  };

  if (!token) return null;
  const top = insights[0];
  return (
    <section className="mb-6 p-4 rounded-2xl border border-white/10 bg-black/30" aria-label="What's performing well">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="uppercase tracking-[3px] text-[10px] text-[var(--gold)]">WHAT&apos;S PERFORMING WELL</div>
        {optOut !== null && (
          <button onClick={toggle} disabled={busy} className="btn-outline px-3 py-1 text-xs rounded-xl">
            {optOut ? 'Opt in to learning' : 'Opt out of learning'}
          </button>
        )}
      </div>
      {top ? (
        <div className="mt-2">
          <p className="text-sm text-white/75">{top.summary}</p>
          {(top.pacingHint || top.bpm) && (
            <p className="text-xs text-[var(--gold)]/85 mt-1">
              Pacing suggestion{top.bpm ? ` (${top.bpm} BPM)` : ''}: {top.pacingHint}
            </p>
          )}
          {onApplyMusic && (
            <button
              type="button"
              onClick={() => void applyTopMusic(top)}
              disabled={applying}
              className="btn-outline mt-2 px-3 py-1 text-xs rounded-xl"
            >
              {applying ? 'Applying music…' : `Apply ${top.soundtrackLabel} music`}
            </button>
          )}
        </div>
      ) : (
        <p className="text-sm text-white/40 mt-2">Insights appear as creators finish and publish scripts.</p>
      )}
      {insights.length > 1 && (
        <ul className="mt-2 flex flex-col gap-1">
          {insights.slice(1, 4).map((row) => (
            <li key={`${row.presetId}-${row.rank}`} className="text-xs text-white/50">
              #{row.rank} {row.label} → {row.soundtrackLabel}
              {row.bpm ? ` (${row.bpm} BPM)` : ''}
              {row.endingShape ? ` · ${row.endingShape} ending` : ''}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[10px] text-white/30 mt-2">
        Anonymized structure signals only, from creators who opted in. Your scripts and email are never shown.
      </p>
    </section>
  );
}
