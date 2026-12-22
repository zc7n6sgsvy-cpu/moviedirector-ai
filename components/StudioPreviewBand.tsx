'use client';

import Link from 'next/link';
import { STUDIO_SAMPLE_STILLS } from '@/lib/studio-samples';

const STEPS = [
  '1. Concept & Script',
  '2. Cast, Sets & Props',
  '3. Episode Shots',
  '4. Sponsor Breaks',
  '5. Render & Publish',
];

export default function StudioPreviewBand() {
  return (
    <section className="mb-10">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker mb-2">Studio / Produce</div>
          <h1 className="font-display text-4xl tracking-tight md:text-5xl">The directing console, already in the cut</h1>
          <p className="mt-3 max-w-2xl text-white/65">
            Five steps, in order. Storyboard locked, cast held, timeline ready, clip playing.
          </p>
        </div>
        <span className="example-preview-badge">Example Preview</span>
      </div>

      <ol className="mb-5 grid gap-2 text-sm text-white/70 sm:grid-cols-5">
        {STEPS.map((step) => (
          <li key={step} className="rounded-2xl border border-white/10 px-3 py-2">
            {step}
          </li>
        ))}
      </ol>

      <div className="grid items-start gap-5 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="director-card rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-xs uppercase tracking-widest text-white/45">Storyboard strip</div>
            <span className="example-preview-badge">Example Preview</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {STUDIO_SAMPLE_STILLS.map((src, idx) => (
              <div key={src} className="overflow-hidden rounded-2xl border border-white/10 bg-black">
                <img src={src} alt="" className="aspect-video w-full object-cover" />
                <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-white/45">Shot {idx + 1}</div>
              </div>
            ))}
          </div>

          <div className="mt-5">
            <div className="mb-2 text-xs uppercase tracking-widest text-white/45">Timeline preview</div>
            <div className="timeline-strip flex gap-2 overflow-x-auto rounded-2xl p-3">
              {STUDIO_SAMPLE_STILLS.map((src, idx) => (
                <div key={`tl-${src}`} className="timeline-shot w-28 shrink-0 overflow-hidden rounded-xl">
                  <img src={src} alt="" className="aspect-video w-full object-cover" />
                  <div className="px-2 py-1 text-[10px] text-white/50">00:0{idx + 1}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <article className="director-card overflow-hidden rounded-3xl">
            <div className="relative">
              <img src="/generated/alex-ref.jpg" alt="" className="aspect-[4/5] w-full object-cover" />
              <span className="example-preview-badge absolute left-3 top-3">Example Preview</span>
            </div>
            <div className="p-4">
              <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Cast lock</div>
              <div className="mt-1 font-display text-2xl">Alex Rivera</div>
              <p className="mt-1 text-sm text-white/55">Lead held to the reference plate for every later shot.</p>
            </div>
          </article>

          <article className="director-card overflow-hidden rounded-3xl">
            <video
              src="/generated/alex-clip.mp4"
              poster="/generated/1.jpg"
              className="aspect-video w-full bg-black object-cover"
              muted
              playsInline
              controls
              loop
              preload="metadata"
            />
            <div className="flex items-center justify-between px-4 py-3">
              <div className="text-xs uppercase tracking-widest text-white/45">Muted clip preview</div>
              <span className="example-preview-badge">Example Preview</span>
            </div>
          </article>
        </div>
      </div>

      <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <Link href="/signup" className="btn-gold rounded-full px-8 py-3 text-sm">
          Direct Your Free First Cut
        </Link>
        <Link href="/login" className="btn-outline rounded-full px-6 py-3 text-sm">
          Sign in
        </Link>
      </div>
    </section>
  );
}
