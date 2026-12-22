'use client';

import Link from 'next/link';

const SERIES = [
  {
    name: 'The Last Pitch',
    poster: '/generated/1.jpg',
    episodes: ['/generated/1.jpg', '/generated/2.jpg', '/generated/3.jpg'],
    season: 'Season 1',
  },
  {
    name: 'Night Desk',
    poster: '/generated/3.jpg',
    episodes: ['/generated/3.jpg', '/generated/2.jpg', '/generated/4.jpg'],
    season: 'Season 1',
  },
  {
    name: 'Rooftop After Midnight',
    poster: '/generated/4.jpg',
    episodes: ['/generated/4.jpg', '/generated/1.jpg', '/generated/alex-ref.jpg'],
    season: 'Feature',
  },
];

export default function ChannelsPreviewBand() {
  return (
    <section className="mb-12">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="uppercase tracking-[4px] text-xs text-[var(--gold)] mb-1">Channel preview</div>
          <h2 className="font-display text-4xl tracking-tight">A series home, already in use</h2>
          <p className="mt-2 max-w-2xl text-sm text-white/60">
            Poster, season strip, and follow state — the way a returning viewer lands on your channel.
          </p>
        </div>
        <span className="example-preview-badge">Example Preview</span>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {SERIES.map((series) => (
          <article key={series.name} className="director-card overflow-hidden rounded-3xl">
            <div className="relative aspect-[16/10] bg-black">
              <img src={series.poster} alt="" className="h-full w-full object-cover" />
              <span className="example-preview-badge absolute left-3 top-3">Example Preview</span>
            </div>
            <div className="p-5">
              <div className="text-[10px] uppercase tracking-widest text-white/40">{series.season}</div>
              <h3 className="mt-1 font-display text-2xl tracking-tight">{series.name}</h3>
              <div className="mt-4 flex gap-2">
                {series.episodes.map((src, idx) => (
                  <div key={`${series.name}-${idx}`} className="flex-1 overflow-hidden rounded-xl border border-white/10">
                    <img src={src} alt="" className="aspect-video w-full object-cover" />
                    <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-white/45">Ep {idx + 1}</div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between gap-2">
                <span className="rounded-full border border-[var(--gold)]/40 px-3 py-1 text-[11px] uppercase tracking-widest text-[var(--gold)]">
                  Following
                </span>
                <span className="text-[11px] text-white/40">Subscribe preview</span>
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <Link href="/signup" className="btn-gold rounded-full px-8 py-3 text-sm">
          Start Your Channel — Join Free
        </Link>
        <p className="text-xs text-white/45">Example Preview cards. Your published series replace this band after you sign in.</p>
      </div>
    </section>
  );
}
