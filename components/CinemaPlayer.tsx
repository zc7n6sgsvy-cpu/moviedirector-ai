'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ProgramClip } from '@/lib/commercials';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import BrandWatermarkOverlay from '@/components/BrandWatermarkOverlay';
import type { BrandWatermarkSettings } from '@/lib/brand-watermark';

type CinemaPlayerProps = {
  playlist: ProgramClip[];
  title: string;
  aspectRatio?: string;
  brandWatermark?: BrandWatermarkSettings | null;
};

export default function CinemaPlayer({ playlist, title, aspectRatio, brandWatermark }: CinemaPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [index, setIndex] = useState(0);
  const clip = playlist[index];
  const [remaining, setRemaining] = useState(() => clip?.durationSec || 8);
  const isAd = clip?.kind === 'commercial';

  const canSkip = isAd && remaining <= Math.max(0, (clip?.durationSec || 15) - 5);

  useEffect(() => {
    queueMicrotask(() => setIndex(0));
  }, [playlist]);

  useEffect(() => {
    if (!clip) return;
    queueMicrotask(() => setRemaining(clip.durationSec || 8));
    const video = videoRef.current;
    if (video && clip.videoUrl) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  }, [clip]);

  useEffect(() => {
    if (!clip) return;
    const timer = window.setInterval(() => {
      setRemaining((n) => {
        if (n <= 1) {
          if (!clip.videoUrl && index < playlist.length - 1) {
            setIndex((i) => Math.min(playlist.length - 1, i + 1));
          }
          return 0;
        }
        return n - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [clip, index, playlist.length]);

  const progressLabel = useMemo(() => {
    if (!clip) return '';
    if (isAd) return `Sponsor / Commercial Break · ${remaining}s`;
    return `${clip.title}`;
  }, [clip, isAd, remaining]);

  function advance() {
    setIndex((i) => Math.min(playlist.length - 1, i + 1));
  }

  if (!playlist.length) {
    return (
      <div className="empty-stage flex aspect-video items-center justify-center rounded-3xl text-white/50">
        No screening media yet.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-white/10 bg-black">
      <div className={`relative bg-black ${aspectRatio === '9:16' ? 'aspect-[9/16] mx-auto max-w-sm' : 'aspect-video'}`}>
        {clip?.videoUrl ? (
          <video
            ref={videoRef}
            key={clip.id}
            src={clip.videoUrl}
            className="h-full w-full object-contain"
            playsInline
            controls={!isAd}
            onEnded={advance}
          />
        ) : clip?.imageUrl ? (
          <img src={clip.imageUrl} alt={clip.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full items-center justify-center text-white/40">Missing media</div>
        )}
        {!isAd && <BrandWatermarkOverlay settings={brandWatermark} />}

        {isAd && (
          <div className="absolute inset-x-0 top-0 flex items-start justify-between p-4">
            <span className="sponsor-badge">Sponsor / Commercial Break</span>
            <div className="rounded-full bg-black/70 px-3 py-1 text-xs text-white/80">
              {canSkip ? (
                <button type="button" onClick={advance} className="text-[var(--gold)]">
                  Skip break
                </button>
              ) : (
                <>Break · {remaining}s</>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3 text-sm">
        <div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-white/40">{title}</div>
          <div className="text-white/80">{progressLabel}</div>
        </div>
        {isAd && clip.commercial && sanitizeHttpsUrl(clip.commercial.ctaUrl) && (
          <a
            href={sanitizeHttpsUrl(clip.commercial.ctaUrl)}
            target="_blank"
            rel="noreferrer"
            className="btn-gold rounded-full px-4 py-1.5 text-xs"
          >
            {clip.commercial.sponsorName} · Learn more
          </a>
        )}
        {!isAd && index < playlist.length - 1 && (
          <button type="button" onClick={advance} className="btn-outline rounded-full px-4 py-1.5 text-xs">
            Next
          </button>
        )}
      </div>
    </div>
  );
}
