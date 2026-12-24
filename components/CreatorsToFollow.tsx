'use client';

import React from 'react';
import Link from 'next/link';
import FollowButton from './FollowButton';
import type { CreatorDTO } from '@/lib/social-client';

export default function CreatorsToFollow({
  creators,
  token,
  onAuthRequired,
  onFollowed,
  layout = 'sidebar',
}: {
  creators: CreatorDTO[];
  token: string | null;
  onAuthRequired: () => void;
  onFollowed?: (username: string, following: boolean) => void;
  layout?: 'sidebar' | 'strip';
}) {
  if (!creators.length) return null;
  const strip = layout === 'strip';
  return (
    <section className={`director-card rounded-2xl p-4 ${strip ? '' : ''}`} aria-label="Creators to follow">
      <div className="mb-3 text-xs uppercase tracking-widest text-[var(--gold)]">Creators to follow</div>
      <ul className={strip ? 'flex gap-3 overflow-x-auto pb-1' : 'space-y-3'}>
        {creators.map((c) => (
          <li key={c.id} className={`flex items-center gap-3 ${strip ? 'min-w-[15rem] rounded-xl border border-white/10 bg-black/20 p-2' : ''}`}>
            <Link href={`/u/${c.username}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--gold)]/40 bg-[#14121a] font-display text-[var(--gold)]">
              {(c.displayName || c.username)[0]?.toUpperCase()}
            </Link>
            <div className="min-w-0 flex-1">
              <Link href={`/u/${c.username}`} className="block truncate text-sm hover:text-[var(--gold)]">{c.displayName}</Link>
              <div className="truncate text-xs text-white/45">@{c.username}{c.followerCount ? ` · ${c.followerCount} followers` : ''}</div>
            </div>
            <FollowButton username={c.username} initialFollowing={c.isFollowing} token={token} onAuthRequired={onAuthRequired} onChange={(f) => onFollowed?.(c.username, f)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
