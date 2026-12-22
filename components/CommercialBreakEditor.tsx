'use client';

import React, { useEffect, useState } from 'react';
import type { CommercialBreakConfig, Project } from '@/lib/types';

type Spot = { id: string; title: string; sponsorName: string };

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export default function CommercialBreakEditor({
  project,
  token,
  onChange,
}: {
  project: Project;
  token: string | null;
  onChange: (next: Project) => void;
}) {
  const [spots, setSpots] = useState<Spot[]>([]);
  const breaks = project.commercialBreaks || [];

  useEffect(() => {
    if (!token) return;
    fetch('/api/commercials', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((data) => setSpots(data.items || []))
      .catch(() => setSpots([]));
  }, [token]);

  function setBreaks(next: CommercialBreakConfig[]) {
    onChange({ ...project, commercialBreaks: next });
  }

  return (
    <div className="mt-8 rounded-3xl border border-[var(--gold)]/25 bg-[#0e0c12] p-5">
      <div className="marquee-kicker mb-2">Sponsor inserts</div>
      <h3 className="font-display text-2xl">Sponsor Breaks</h3>
      <p className="mt-1 text-sm text-white/60">
        Place pre-roll, mid-roll, or post-roll sponsor spots. Mid-rolls play after the chosen shot. Credit each sponsor on the watch page.
      </p>

      {spots.length === 0 ? (
        <p className="mt-4 text-sm text-white/45">
          No spots yet. Create sponsor spots on the Sponsor desk, then attach them here.
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {(['preroll', 'midroll', 'postroll'] as const).map((slot) => (
            <button
              key={slot}
              type="button"
              className="btn-outline rounded-full px-3 py-1.5 text-xs uppercase tracking-widest"
              onClick={() => {
                const commercialId = spots[0]?.id;
                if (!commercialId) return;
                setBreaks([
                  ...breaks,
                  {
                    id: uid(),
                    commercialId,
                    slot,
                    enabled: true,
                    order: breaks.length,
                    afterShotId: slot === 'midroll' ? project.shots[0]?.id : undefined,
                  },
                ]);
              }}
            >
              Add {slot}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 space-y-3">
        {breaks.map((br, idx) => (
          <div key={br.id} className="grid gap-2 rounded-2xl border border-white/10 p-3 sm:grid-cols-5">
            <select
              value={br.commercialId}
              onChange={(e) => setBreaks(breaks.map((row) => (row.id === br.id ? { ...row, commercialId: e.target.value } : row)))}
              className="director-input rounded-xl px-3 py-2 text-sm"
            >
              {spots.map((s) => (
                <option key={s.id} value={s.id}>{s.sponsorName} · {s.title}</option>
              ))}
            </select>
            <select
              value={br.slot}
              onChange={(e) => setBreaks(breaks.map((row) => (row.id === br.id ? { ...row, slot: e.target.value as CommercialBreakConfig['slot'] } : row)))}
              className="director-input rounded-xl px-3 py-2 text-sm"
            >
              <option value="preroll">Pre-roll</option>
              <option value="midroll">Mid-roll</option>
              <option value="postroll">Post-roll</option>
            </select>
            <select
              value={br.afterShotId || ''}
              disabled={br.slot !== 'midroll'}
              onChange={(e) => setBreaks(breaks.map((row) => (row.id === br.id ? { ...row, afterShotId: e.target.value || undefined } : row)))}
              className="director-input rounded-xl px-3 py-2 text-sm"
            >
              <option value="">After last shot</option>
              {project.shots.map((s) => (
                <option key={s.id} value={s.id}>After shot {s.number}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-sm text-white/70">
              <input
                type="checkbox"
                checked={br.enabled}
                onChange={(e) => setBreaks(breaks.map((row) => (row.id === br.id ? { ...row, enabled: e.target.checked } : row)))}
              />
              Enabled
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost text-xs" disabled={idx === 0} onClick={() => {
                const next = [...breaks];
                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                setBreaks(next.map((row, order) => ({ ...row, order })));
              }}>Up</button>
              <button type="button" className="btn-ghost text-xs" onClick={() => setBreaks(breaks.filter((row) => row.id !== br.id))}>Remove</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
