'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import CinemaPlayer from '@/components/CinemaPlayer';
import type { ProgramClip } from '@/lib/commercials';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import AuthorshipTrailDrawer from '@/components/AuthorshipTrailDrawer';
import type { BrandWatermarkSettings } from '@/lib/brand-watermark';

type WatchPayload = {
  id?: string;
  title?: string;
  logline?: string;
  creatorUsername?: string;
  degraded?: boolean;
  error?: string;
  playlist?: ProgramClip[];
  sponsors?: Array<{ name: string; tagline?: string; ctaUrl?: string }>;
  format?: string;
  masterEpisodeUrl?: string | null;
  aspectRatio?: string;
  brandWatermark?: BrandWatermarkSettings | null;
};

export default function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const [id, setId] = useState('');
  const [data, setData] = useState<WatchPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    params.then((p) => {
      if (!cancelled) setId(p.id);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    queueMicrotask(() => setLoading(true));
    fetch(`/api/watch/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return { error: 'Could not open this screening', degraded: true } as WatchPayload;
        }
        return body as WatchPayload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) setData(payload);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setData({ error: 'Could not open this screening', degraded: true });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id]);

  if (loading) {
    return <div className="px-6 py-20 text-center text-white/50">Dimming the house lights…</div>;
  }

  if (!data || data.degraded || data.error || !data.title) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20">
        <div className="degraded-banner rounded-3xl p-8 text-center">
          {data?.error || 'This screening is temporarily unavailable. The repertory will return when the archive reconnects.'}
        </div>
        <div className="mt-6 text-center">
          <Link href="/?view=feed" className="text-[var(--gold)]">Back to the repertory</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8">
      <div className="marquee-kicker mb-2">{data.format === 'show' ? 'Series screening' : 'Feature screening'}</div>
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">{data.title}</h1>
      {data.creatorUsername && (
        <Link href={`/u/${data.creatorUsername}`} className="mt-2 inline-block text-sm text-[var(--gold)]">
          @{data.creatorUsername}
        </Link>
      )}
      <p className="mt-3 max-w-3xl text-white/70">{data.logline}</p>

      <div className="mt-8">
        {data.masterEpisodeUrl ? (
          <div className={`overflow-hidden rounded-3xl border border-white/10 bg-black ${data.aspectRatio === '9:16' ? 'mx-auto max-w-sm' : ''}`}>
            <video src={data.masterEpisodeUrl} controls playsInline className="w-full" />
          </div>
        ) : (
          <CinemaPlayer
            playlist={data.playlist || []}
            title={data.title}
            aspectRatio={data.aspectRatio}
            brandWatermark={data.brandWatermark}
          />
        )}
      </div>

      {id && <AuthorshipTrailDrawer watchId={id} />}

      {(data.sponsors || []).length > 0 && (
        <div className="mt-8 rounded-3xl border border-white/10 p-5">
          <div className="marquee-kicker mb-3">Sponsor credits</div>
          <div className="flex flex-wrap gap-3">
            {data.sponsors!.map((sponsor) => (
              <div key={sponsor.name} className="rounded-2xl border border-white/10 px-4 py-3">
                <div className="font-medium">{sponsor.name}</div>
                {sponsor.tagline && <div className="text-sm text-white/50">{sponsor.tagline}</div>}
                {sanitizeHttpsUrl(sponsor.ctaUrl) && (
                  <a href={sanitizeHttpsUrl(sponsor.ctaUrl)} target="_blank" rel="noreferrer" className="text-xs text-[var(--gold)]">
                    Visit sponsor
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
