'use client';

import React from 'react';
import type { SocialMediaItem } from '@/lib/social';
import { isPublicHttpsUrl } from '@/lib/safe-url';

export default function SocialMediaGrid({ media, compact = false }: { media: SocialMediaItem[]; compact?: boolean }) {
  const safe = (media || []).filter((m) => m && isPublicHttpsUrl(m.url));
  if (!safe.length) return null;
  return (
    <div className={`mt-3 grid gap-2 ${safe.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {safe.map((m, i) => (
        <div key={`${m.url}-${i}`} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
          {m.kind === 'video' ? (
            <video src={m.url} controls playsInline preload="metadata" className={`w-full ${compact ? 'max-h-56' : 'max-h-[28rem]'} object-contain`} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={m.url} alt={m.alt || 'Post media'} loading="lazy" className={`w-full ${compact ? 'max-h-56' : 'max-h-[28rem]'} object-cover`} />
          )}
        </div>
      ))}
    </div>
  );
}
