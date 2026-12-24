import React from 'react';
import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="text-[11px] uppercase tracking-[0.26em] text-[var(--gold)]">
        404 · Missing Reel
      </p>
      <h1 className="mt-3 font-display text-3xl tracking-tight text-white sm:text-4xl">
        This page is not on the lot
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-white/65">
        The film, studio profile, or route you followed may have moved or been unpublished.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link href="/?view=feed" className="btn-gold rounded-full px-5 py-2.5 text-sm">
          Explore Feed
        </Link>
        <Link href="/studio" className="btn-ghost rounded-full px-5 py-2.5 text-sm">
          Open Studio
        </Link>
      </div>
    </main>
  );
}
