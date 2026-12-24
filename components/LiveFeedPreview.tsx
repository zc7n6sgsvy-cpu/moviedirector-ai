'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STUDIO_SAMPLE_RELEASES, type StudioSampleRelease } from '@/lib/studio-samples';

type LiveFeedItem = {
  id: string;
  title?: string;
  logline?: string;
  previewClip?: string;
  publishedAt?: string;
  createdAt?: string;
  format?: string;
  creator?: string;
  creatorUsername?: string;
};

type PreviewCard =
  | { kind: 'live'; item: LiveFeedItem }
  | { kind: 'sample'; item: StudioSampleRelease };

type LiveFeedPreviewProps = {
  heading?: string;
  kicker?: string;
  embedded?: boolean;
};

const POLL_MS = 30_000;
const SLOT_COUNT = 5;

function isVideoUrl(url?: string) {
  if (!url) return false;
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) || url.includes('/clips/') || url.includes('video');
}

function formatStamp(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function LiveFeedPreview({
  heading = 'Latest 5 Releases',
  kicker = 'Now posting',
  embedded = false,
}: LiveFeedPreviewProps) {
  const [items, setItems] = useState<LiveFeedItem[]>([]);
  const [degraded, setDegraded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [modal, setModal] = useState<{ title: string; clip: string; poster: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/feed?sort=latest&limit=5', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      const next = Array.isArray(data.items) ? (data.items as LiveFeedItem[]) : [];
      setItems(next.slice(0, SLOT_COUNT));
      setDegraded(Boolean(data.degraded) || !res.ok);
      setUpdatedAt(new Date());
    } catch {
      if (controller.signal.aborted) return;
      setDegraded(true);
      setUpdatedAt(new Date());
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void load();
    }, POLL_MS);
    return () => {
      window.clearInterval(id);
      abortRef.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal]);

  const cards = useMemo<PreviewCard[]>(() => {
    const live = items.slice(0, SLOT_COUNT).map((item) => ({ kind: 'live' as const, item }));
    if (live.length >= SLOT_COUNT) return live;
    const fill = STUDIO_SAMPLE_RELEASES.slice(0, SLOT_COUNT - live.length).map((item) => ({
      kind: 'sample' as const,
      item,
    }));
    return [...live, ...fill];
  }, [items]);

  const sampleCount = cards.filter((card) => card.kind === 'sample').length;

  return (
    <section className={`relative z-10 w-full text-left ${embedded ? 'mb-4' : 'mx-auto mt-16 max-w-6xl px-4'}`}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="uppercase tracking-[3px] text-xs text-[var(--gold)] mb-2">{kicker}</div>
          <h2 className="font-display text-4xl md:text-5xl tracking-tight">{heading}</h2>
          <p className="mt-2 max-w-2xl text-sm text-white/55">
            The five newest episodes and films posted to the repertory. This slate refreshes on its own.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-white/55">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 uppercase tracking-[0.18em] text-emerald-300">
            <span className="live-pulse" aria-hidden="true" />
            Live
          </span>
          <span>{updatedAt ? `Updated ${formatStamp(updatedAt.toISOString())}` : 'Updating…'}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-outline rounded-full px-3 py-1 text-xs"
          >
            Refresh
          </button>
        </div>
      </div>

      {degraded && (
        <div className="degraded-banner mb-4 rounded-2xl px-4 py-3 text-sm">
          The live slate is temporarily unreachable. Studio Sample cards stay on screen until the archive reconnects.
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="rounded-3xl border border-white/10 px-6 py-10 text-center text-white/45">
          Loading the latest releases…
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((card) => {
            if (card.kind === 'sample') {
              const sample = card.item;
              return (
                <article key={sample.id} className="director-card min-w-0 overflow-hidden rounded-3xl">
                  <button
                    type="button"
                    className="relative block aspect-video w-full bg-black"
                    onClick={() => setModal({ title: sample.title, clip: sample.clip, poster: sample.poster })}
                  >
                    <video
                      src={sample.clip}
                      poster={sample.poster}
                      className="h-full w-full object-cover"
                      muted
                      playsInline
                      loop
                      preload="metadata"
                      onMouseEnter={(e) => {
                        e.currentTarget.play().catch(() => {});
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.pause();
                        e.currentTarget.currentTime = 0;
                      }}
                    />
                    <span className="studio-sample-badge absolute left-2 top-2">Studio Sample</span>
                  </button>
                  <div className="p-4">
                    <div className="text-[10px] uppercase tracking-widest text-white/40">{sample.format}</div>
                    <h3 className="mt-1 font-display text-xl tracking-tight">{sample.title}</h3>
                    <p className="mt-2 line-clamp-3 text-xs text-white/60">{sample.logline}</p>
                  </div>
                </article>
              );
            }

            const live = card.item;
            const preview = live.previewClip;
            const video = isVideoUrl(preview);
            return (
              <article key={live.id} className="director-card min-w-0 overflow-hidden rounded-3xl">
                <a href={`/watch/${live.id}`} className="relative block aspect-video bg-black">
                  {preview ? (
                    video ? (
                      <video
                        src={preview}
                        className="h-full w-full object-cover"
                        muted
                        playsInline
                        preload="metadata"
                        onMouseEnter={(e) => {
                          e.currentTarget.play().catch(() => {});
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.pause();
                          e.currentTarget.currentTime = 0;
                        }}
                      />
                    ) : (
                      <img src={preview} alt={live.title || 'Published title'} className="h-full w-full object-cover" />
                    )
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-white/30">Posted cut</div>
                  )}
                </a>
                <div className="p-4">
                  <div className="text-[10px] uppercase tracking-widest text-white/40">
                    {formatStamp(live.createdAt || live.publishedAt) || 'Just posted'}
                  </div>
                  <h3 className="mt-1 font-display text-xl tracking-tight">{live.title || 'Untitled cut'}</h3>
                  <p className="mt-2 line-clamp-3 text-xs text-white/60">{live.logline || 'Published to the repertory.'}</p>
                  {(live.creator || live.creatorUsername) && (
                    <div className="mt-2 text-[11px] text-[var(--gold)]">@{live.creator || live.creatorUsername}</div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {sampleCount > 0 && (
        <p className="mt-4 text-xs text-white/45">
          Studio Sample slots fill the slate while fewer than five live posts are on the repertory. Each new published episode replaces a sample automatically.
        </p>
      )}

      {modal && (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center bg-black/80 p-6"
          role="dialog"
          aria-modal="true"
          aria-label={modal.title}
          onClick={() => setModal(null)}
        >
          <div
            className="director-card w-full max-w-3xl overflow-hidden rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3">
              <div>
                <span className="studio-sample-badge">Studio Sample</span>
                <div className="mt-2 font-display text-2xl">{modal.title}</div>
              </div>
              <button type="button" className="btn-ghost rounded-full px-3 py-1 text-sm" onClick={() => setModal(null)}>
                Close
              </button>
            </div>
            <video
              src={modal.clip}
              poster={modal.poster}
              className="aspect-video w-full bg-black object-contain"
              muted
              playsInline
              controls
              autoPlay
              loop
            />
          </div>
        </div>
      )}
    </section>
  );
}
