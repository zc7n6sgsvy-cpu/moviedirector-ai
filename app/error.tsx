'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('MovieDirector.ai route error:', error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="text-[11px] uppercase tracking-[0.26em] text-[var(--gold)]">
        Production Interrupted
      </p>
      <h1 className="mt-3 font-display text-3xl tracking-tight text-white sm:text-4xl">
        Something went wrong on this stage
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-white/65">
        Your projects and saved work are safe. Reload this view to resume directing, or head back to the Studio.
      </p>
      {error?.digest && (
        <p className="mt-2 font-mono text-[11px] text-white/35">Ref: {error.digest}</p>
      )}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="btn-gold rounded-full px-5 py-2.5 text-sm"
        >
          Try again
        </button>
        <Link href="/studio" className="btn-ghost rounded-full px-5 py-2.5 text-sm">
          Back to Studio
        </Link>
        <Link href="/?view=feed" className="btn-ghost rounded-full px-5 py-2.5 text-sm">
          Browse Feed
        </Link>
      </div>
    </main>
  );
}
