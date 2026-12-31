'use client';

import React, { useState } from 'react';
import ScriptBuilderPanel from '@/components/ScriptBuilderPanel';

type SparkId = 'sitcom' | 'film' | 'commercial' | 'trailer';

const SPARKS: Array<{
  id: SparkId;
  label: string;
  logline: string;
  arc: string[];
  shots: string[];
  hook: string;
  posters: string[];
}> = [
  {
    id: 'sitcom',
    label: 'Sitcom Series',
    logline: 'A failing agency tries to win Lumina with a campaign made in one night — then has to live with the truth they almost sold.',
    arc: ['Cold open: the brief lands', 'A-plot: the pitch war room', 'B-plot: the creative who will not fake it', 'Tag: the cut that tells the truth'],
    shots: ['Night office wide', 'Brief insert', 'Alex close-up', 'War-room two-shot'],
    hook: 'They asked for honesty. The agency sold Lumina a feeling.',
    posters: ['/generated/1.jpg', '/generated/2.jpg', '/generated/3.jpg', '/generated/alex-ref.jpg'],
  },
  {
    id: 'film',
    label: 'Short Film',
    logline: 'After midnight, a locked silhouette waits beside a black coupe while the city refuses to power down.',
    arc: ['Arrival on the roof', 'The watch that does not move', 'A choice under neon', 'Hold on the skyline'],
    shots: ['Rooftop establishing', 'Coupe detail', 'Silhouette profile', 'Final hold'],
    hook: 'One roof. One car. No second take on the truth.',
    posters: ['/generated/4.jpg', '/generated/1.jpg', '/generated/alex-ref.jpg', '/generated/3.jpg'],
  },
  {
    id: 'commercial',
    label: 'Brand Commercial',
    logline: 'Lumina wants a campaign that sounds human. The studio builds it from locked frames, not stock smiles.',
    arc: ['Product in the real room', 'The brief, marked up', 'Talent holds the line', 'End card with the offer'],
    shots: ['Desk still', 'Brief insert', 'Talent portrait', 'Pack shot'],
    hook: 'The brand asked for truth. The cut kept it.',
    posters: ['/generated/1.jpg', '/generated/3.jpg', '/generated/alex-ref.jpg', '/generated/2.jpg'],
  },
  {
    id: 'trailer',
    label: 'Launch Trailer',
    logline: 'A 30-second launch trailer that moves from the war room to the rooftop without losing the lead.',
    arc: ['Hook frame', 'World in three shots', 'Character lock', 'Title and CTA'],
    shots: ['Hook still', 'War room', 'Rooftop', 'Title card'],
    hook: 'Direct the whole picture. Then drop the trailer.',
    posters: ['/generated/2.jpg', '/generated/4.jpg', '/generated/alex-ref.jpg', '/generated/1.jpg'],
  },
];

type IdeaLabShowcaseProps = {
  onFirstCut: () => void;
  onViewPricing: () => void;
  onStartFree: () => void;
  signedIn?: boolean;
  token?: string | null;
  onAuthRequired?: () => void;
  onCreatedProject?: (project: Record<string, unknown>) => void;
};

export default function IdeaLabShowcase({
  onFirstCut,
  onViewPricing,
  onStartFree,
  signedIn,
  token,
  onAuthRequired,
  onCreatedProject,
}: IdeaLabShowcaseProps) {
  const [sparkId, setSparkId] = useState<SparkId>('sitcom');
  const spark = SPARKS.find((item) => item.id === sparkId) || SPARKS[0];

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-8">
      <section className="mb-12">
        <div className="uppercase tracking-[4px] text-xs text-[var(--gold)] mb-2">Idea Lab</div>
        <h1 className="font-display text-5xl tracking-tight md:text-6xl">From one sentence to a full season, cast, and shoot list.</h1>
        <p className="mt-4 max-w-2xl text-lg text-white/70">
          Drop a spark. MovieDirector builds the logline, beat arc, locked cast, and shot list before a single paid frame is spent.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className="btn-gold rounded-full px-7 py-3 text-sm text-black" onClick={onFirstCut}>
            Direct your free first cut
          </button>
          <button type="button" className="btn-outline rounded-full px-6 py-3 text-sm" onClick={onViewPricing}>
            View pricing
          </button>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
          {['/generated/1.jpg', '/generated/2.jpg', '/generated/3.jpg', '/generated/4.jpg'].map((src) => (
            <div key={src} className="relative overflow-hidden rounded-2xl border border-white/10">
              <img src={src} alt="" className="aspect-video w-full object-cover" />
              <span className="example-preview-badge absolute left-2 top-2">Example Preview</span>
            </div>
          ))}
        </div>
        {signedIn && (
          <div className="mt-8">
            <ScriptBuilderPanel
              signedIn={signedIn}
              token={token}
              onAuthRequired={onAuthRequired}
              onCreatedProject={onCreatedProject}
            />
          </div>
        )}
      </section>

      <section className="mb-12">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="font-display text-4xl tracking-tight">Concept-to-screen preview</h2>
          <span className="example-preview-badge">Example Preview</span>
        </div>
        <div className="mb-5 flex flex-wrap gap-2">
          {SPARKS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSparkId(item.id)}
              className={`rounded-full px-4 py-2 text-sm ${sparkId === item.id ? 'btn-gold text-black' : 'btn-outline'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="director-card rounded-3xl p-6">
          <div className="text-xs uppercase tracking-widest text-white/45">Logline</div>
          <p className="mt-2 text-lg text-white/85">{spark.logline}</p>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div>
              <div className="mb-2 text-xs uppercase tracking-widest text-[var(--gold)]">Season / beat arc</div>
              <div className="space-y-2">
                {spark.arc.map((beat) => (
                  <div key={beat} className="rounded-2xl border border-white/10 px-4 py-3 text-sm text-white/75">
                    {beat}
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs uppercase tracking-widest text-[var(--gold)]">Shot list preview</div>
              <div className="space-y-2">
                {spark.shots.map((shot, idx) => (
                  <div key={shot} className="rounded-2xl border border-white/10 px-4 py-3 text-sm text-white/75">
                    Shot {idx + 1} · {shot}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="mt-6">
            <div className="mb-2 text-xs uppercase tracking-widest text-[var(--gold)]">Locked cast / visual anchors</div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {spark.posters.map((src) => (
                <img key={src} src={src} alt="" className="aspect-video w-full rounded-2xl object-cover" />
              ))}
            </div>
          </div>
          <div className="mt-6 rounded-2xl border border-[var(--gold)]/25 bg-[var(--gold)]/5 p-4">
            <div className="text-xs uppercase tracking-widest text-[var(--gold)]">Social drop hook</div>
            <p className="mt-2 text-sm text-white/80">{spark.hook}</p>
          </div>
        </div>
      </section>

      <section className="mb-12">
        <h2 className="font-display text-4xl tracking-tight">Blank chat vs directed studio</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-3xl border border-white/10 p-6">
            <div className="text-xs uppercase tracking-widest text-white/40">Blank chat box</div>
            <ul className="mt-4 space-y-2 text-sm text-white/60">
              <li>One prompt, no locked cast</li>
              <li>Beats stay in a paragraph</li>
              <li>Clips drift from shot to shot</li>
              <li>Captions get written after the fact</li>
            </ul>
          </div>
          <div className="rounded-3xl border border-[var(--gold)]/35 bg-[var(--gold)]/5 p-6">
            <div className="text-xs uppercase tracking-widest text-[var(--gold)]">MovieDirector studio</div>
            <ul className="mt-4 space-y-2 text-sm text-white/80">
              <li>Character continuity holds the lead</li>
              <li>Beat-to-shot planning before generation</li>
              <li>Direct-to-clip rendering on the locked frame</li>
              <li>Multi-platform packaging from the same cut</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--gold)]/30 bg-[#111] p-8 text-center">
        <div className="text-xs uppercase tracking-[3px] text-[var(--gold)]">$0 pre-rendered sample</div>
        <h2 className="mt-2 font-display text-4xl tracking-tight">Plan free. Preview the sample.</h2>
        <p className="mx-auto mt-3 max-w-xl text-sm text-white/60">
          Plan the season for free and preview the $0 pre-rendered sample. Then start the $9 / 10-day mini-trial (up to 90s video, 15 stills, and 3,000 voice characters) when you want to generate your own.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" className="btn-gold rounded-full px-7 py-3 text-sm text-black" onClick={onStartFree}>
            Start free
          </button>
          <button type="button" className="btn-outline rounded-full px-6 py-3 text-sm" onClick={onViewPricing}>
            View plans
          </button>
        </div>
      </section>
    </div>
  );
}
