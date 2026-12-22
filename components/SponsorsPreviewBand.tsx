'use client';

import Link from 'next/link';

const ROSTER = [
  { name: 'Lumina', frame: '/generated/1.jpg', slot: 'Pre-roll' },
  { name: 'Night Desk Coffee', frame: '/generated/3.jpg', slot: 'Mid-roll' },
  { name: 'Supreme', frame: '/generated/4.jpg', slot: 'Post-roll' },
];

export default function SponsorsPreviewBand() {
  return (
    <section className="mb-10">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker mb-2">Sponsor Breaks</div>
          <h1 className="font-display text-4xl tracking-tight md:text-5xl">Sponsor breaks, cut into the episode</h1>
          <p className="mt-3 max-w-2xl text-white/65">
            Pre-roll, mid-roll, and post-roll sit on the timeline. The watch page credits the partner. The roster stays current.
          </p>
        </div>
        <span className="example-preview-badge">Example Preview</span>
      </div>

      <div className="director-card rounded-3xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-xs uppercase tracking-widest text-white/45">Episode timeline</div>
          <span className="example-preview-badge">Example Preview</span>
        </div>
        <div className="flex h-12 overflow-hidden rounded-2xl border border-white/10 text-[10px] uppercase tracking-wider">
          <div className="flex w-[14%] items-center justify-center bg-[var(--gold)]/80 text-black">Pre-roll</div>
          <div className="flex flex-1 items-center justify-center bg-white/10 text-white/70">Episode</div>
          <div className="flex w-[16%] items-center justify-center bg-[var(--cyan)]/70 text-black">Mid-roll</div>
          <div className="flex flex-1 items-center justify-center bg-white/10 text-white/70">Episode</div>
          <div className="flex w-[14%] items-center justify-center bg-[var(--gold)]/80 text-black">Post-roll</div>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <article className="director-card overflow-hidden rounded-3xl">
          <div className="relative aspect-video bg-black">
            <img src="/generated/1.jpg" alt="" className="h-full w-full object-cover" />
            <span className="example-preview-badge absolute left-3 top-3">Example Preview</span>
          </div>
          <div className="p-5">
            <div className="sponsor-badge mb-2">Lumina</div>
            <h2 className="font-display text-2xl">Watch-page sponsor credit</h2>
            <p className="mt-2 text-sm text-white/60">
              After the pre-roll, the episode opens and the partner stays credited under the cut.
            </p>
          </div>
        </article>

        <div className="director-card rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-xs uppercase tracking-widest text-white/45">Partner Roster</div>
            <span className="example-preview-badge">Example Preview</span>
          </div>
          <div className="space-y-3">
            {ROSTER.map((partner) => (
              <div key={partner.name} className="flex items-center gap-3 rounded-2xl border border-white/10 p-2">
                <img src={partner.frame} alt="" className="h-14 w-20 rounded-xl object-cover" />
                <div>
                  <div className="font-display text-lg">{partner.name}</div>
                  <div className="text-[11px] uppercase tracking-widest text-white/40">{partner.slot}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <Link href="/signup" className="btn-gold rounded-full px-8 py-3 text-sm">
          Place Sponsor Breaks — Sign Up Free
        </Link>
        <Link href="/login" className="btn-outline rounded-full px-6 py-3 text-sm">
          Sign in
        </Link>
      </div>
    </section>
  );
}
