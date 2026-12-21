'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { readSession } from '@/lib/session';
import type { Project } from '@/lib/types';
import GuidedStarterFlow from '@/components/GuidedStarterFlow';

export default function StudioPage() {
  const [token, setToken] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [trialTokens, setTrialTokens] = useState<number | null>(null);
  const [trialStills, setTrialStills] = useState<number | null>(null);
  const [showStarter, setShowStarter] = useState(false);
  const [startingTemplate, setStartingTemplate] = useState(false);

  async function startFromTemplate() {
    if (!token || startingTemplate) return;
    setStartingTemplate(true);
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
      setStartingTemplate(false);
      setShowStarter(true);
    }
  }

  useEffect(() => {
    const session = readSession();
    queueMicrotask(() => setToken(session.token));
    if (!session.token) {
      queueMicrotask(() => setLoading(false));
      return;
    }
    fetch('/api/users/me', { headers: { Authorization: `Bearer ${session.token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.trialTokensRemaining === 'number') setTrialTokens(data.trialTokensRemaining);
        if (data && typeof data.trialStillsRemaining === 'number') setTrialStills(data.trialStillsRemaining);
      })
      .catch(() => {});
    fetch('/api/projects', { headers: { Authorization: `Bearer ${session.token}` } })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Could not load productions');
        setProjects(Array.isArray(data) ? data : []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Studio unavailable'))
      .finally(() => setLoading(false));
  }, []);

  if (!token && !loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 text-center">
        <div className="marquee-kicker mb-3">Studio / Produce</div>
        <h1 className="font-display text-4xl">Open a studio to produce shows and movies</h1>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/signup" className="btn-gold rounded-full px-6 py-2">Create account</Link>
          <Link href="/login" className="btn-outline rounded-full px-6 py-2">Sign in</Link>
        </div>
      </div>
    );
  }

  const shows = projects.filter((p) => p.format === 'show' || p.type === 'sitcom');
  const movies = projects.filter((p) => !shows.includes(p));

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="marquee-kicker mb-2">Studio / Produce</div>
          <h1 className="font-display text-5xl tracking-tight">Production slate</h1>
          <p className="mt-2 max-w-2xl text-white/65">
            Five steps, in order: Concept & Script, Cast Sets & Props, Episode Shots, Sponsor Breaks, then Render & Publish.
          </p>
          {((trialTokens != null && trialTokens > 0) || (trialStills != null && trialStills > 0)) && (
            <div className="mt-3 inline-flex rounded-full border border-[var(--gold)]/40 px-3 py-1 text-[10px] uppercase tracking-widest text-[var(--gold)]">
              First film trial · {trialStills ?? 0} stills + {trialTokens ?? 0}s of 1.5 Lite
            </div>
          )}
          <ol className="mt-5 grid gap-2 text-sm text-white/70 sm:grid-cols-5">
            {['1. Concept & Script', '2. Cast, Sets & Props', '3. Episode Shots', '4. Sponsor Breaks', '5. Render & Publish'].map((step) => (
              <li key={step} className="rounded-2xl border border-white/10 px-3 py-2">{step}</li>
            ))}
          </ol>
        </div>
        <div className="flex flex-wrap gap-2">
          {token && (
            <button
              type="button"
              className="btn-outline rounded-full px-6 py-2 text-sm"
              disabled={startingTemplate}
              onClick={() => void startFromTemplate()}
            >
              {startingTemplate ? 'Opening the pilot…' : 'Start from Template'}
            </button>
          )}
          <Link href="/?view=dashboard" className="btn-gold rounded-full px-6 py-2 text-sm">New production</Link>
        </div>
      </div>

      {error && <div className="degraded-banner mt-6 rounded-2xl px-4 py-3 text-sm">{error}</div>}
      {loading && <div className="mt-10 text-white/50">Loading the slate…</div>}

      {!loading && projects.length === 0 && !error && token && (
        <div id="starter-flow">
          <GuidedStarterFlow token={token} trialTokens={trialTokens} />
        </div>
      )}

      {!loading && projects.length > 0 && token && showStarter && (
        <div id="starter-flow">
          <GuidedStarterFlow token={token} trialTokens={trialTokens} compact />
        </div>
      )}

      <Section title="Shows" items={shows} />
      <Section title="Movies" items={movies} />
    </div>
  );
}

function Section({ title, items }: { title: string; items: Project[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-4 text-xs uppercase tracking-[0.22em] text-[var(--gold)]">{title}</h2>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {items.map((project) => (
          <Link key={project.id} href={`/?view=workspace&project=${project.id}`} className="director-card rounded-3xl p-5">
            <div className="text-[10px] uppercase tracking-widest text-white/40">{project.format || project.type}</div>
            <div className="mt-2 font-display text-2xl">{project.title}</div>
            <p className="mt-2 line-clamp-2 text-sm text-white/60">{project.logline}</p>
            <div className="mt-4 text-xs text-white/40">{project.shots?.length || 0} shots</div>
            {project.authorshipFingerprint && (
              <div className="mt-2 truncate font-mono text-[10px] text-[var(--gold)]/80">
                Trail · {project.authorshipFingerprint.slice(0, 16)}
              </div>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
