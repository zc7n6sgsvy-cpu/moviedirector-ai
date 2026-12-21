'use client';

import React, { useState } from 'react';

export default function GuidedStarterFlow({
  token,
  trialTokens,
  compact,
}: {
  token: string;
  trialTokens?: number | null;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function startTemplate() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/onboarding/starter', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not open the starter show');
      const id = data.project?.id;
      if (!id) throw new Error('Starter show saved without an id');
      window.location.href = `/?view=workspace&project=${id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Starter show failed');
      setBusy(false);
    }
  }

  return (
    <section className={compact ? 'mt-8' : 'mt-10'}>
      <div className="marquee-kicker mb-2">Guided starter</div>
      <h2 className="font-display text-3xl tracking-tight">Open a sponsored pilot in one click</h2>
      <p className="mt-2 max-w-2xl text-sm text-white/60">
        A three-scene sci-fi noir show, Continuity Lock slots already named, and a mid-roll sponsor ready to preview.
        First-film trial covers stills plus {trialTokens && trialTokens > 0 ? `${trialTokens}s` : '15s'} of 1.5 Lite.
      </p>

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <article className="director-card rounded-3xl p-5">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">01 · Picture</div>
          <h3 className="mt-2 font-display text-xl">The Last Frequency</h3>
          <p className="mt-2 text-sm text-white/60">Three 5-second shots: rain alley, archive tape, rooftop answer.</p>
        </article>
        <article className="director-card rounded-3xl p-5">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">02 · Continuity</div>
          <h3 className="mt-2 font-display text-xl">Lock the plates</h3>
          <p className="mt-2 text-sm text-white/60">Cast, wardrobe, sets, a detail sheet, and a hand-drawn blocking slot.</p>
        </article>
        <article className="director-card rounded-3xl p-5">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">03 · Sponsor</div>
          <h3 className="mt-2 font-display text-xl">Mid-roll ready</h3>
          <p className="mt-2 text-sm text-white/60">Harbor Tea sits after scene two. Swap the spot whenever you like.</p>
        </article>
      </div>

      {error && <div className="degraded-banner mt-4 rounded-2xl px-4 py-3 text-sm">{error}</div>}

      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => void startTemplate()} className="btn-gold rounded-full px-6 py-2 text-sm">
          {busy ? 'Opening the pilot…' : 'Start from Template'}
        </button>
        <a href="/?view=dashboard" className="btn-outline rounded-full px-6 py-2 text-sm">
          Blank production
        </a>
      </div>
    </section>
  );
}
