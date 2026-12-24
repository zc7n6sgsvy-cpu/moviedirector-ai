'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import FollowButton from './FollowButton';
import SocialPostCard from './SocialPostCard';
import { authHeaders, type SocialPostDTO } from '@/lib/social-client';

type Person = {
  id: string;
  username: string;
  displayName: string;
  bio?: string;
  isFollowing: boolean;
  isSelf: boolean;
};

export function FollowCounts({
  username,
  followerCount,
  followingCount,
  token,
  onAuthRequired,
}: {
  username: string;
  followerCount: number;
  followingCount: number;
  token: string | null;
  onAuthRequired: () => void;
}) {
  const [open, setOpen] = useState<'followers' | 'following' | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => setLoading(true));
    fetch(`/api/users/${encodeURIComponent(username)}/follows?kind=${open}&limit=50`, { headers: authHeaders(token) })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setPeople(Array.isArray(d.items) ? d.items : []))
      .catch(() => setPeople([]))
      .finally(() => setLoading(false));
  }, [open, username, token]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen('followers')} className="text-left hover:opacity-80">
        <span className="font-mono text-xl text-[var(--gold)]">{followerCount}</span>
        <div className="text-xs text-white/50">Followers</div>
      </button>
      <button type="button" onClick={() => setOpen('following')} className="text-left hover:opacity-80">
        <span className="font-mono text-xl">{followingCount}</span>
        <div className="text-xs text-white/50">Following</div>
      </button>

      {open && (
        <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-6" onClick={() => setOpen(null)} role="dialog" aria-modal="true">
          <div className="max-h-[80vh] w-full max-w-md overflow-hidden rounded-t-3xl border border-white/10 bg-[#0e0c12] sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
              <div className="flex gap-2">
                {(['followers', 'following'] as const).map((k) => (
                  <button key={k} onClick={() => setOpen(k)} className={`rounded-full px-3 py-1 text-xs capitalize ${open === k ? 'bg-[var(--gold)] text-black' : 'text-white/60'}`}>
                    {k}
                  </button>
                ))}
              </div>
              <button onClick={() => setOpen(null)} aria-label="Close" className="rounded-full p-1 text-white/60 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <ul className="max-h-[65vh] space-y-2 overflow-y-auto p-4">
              {loading && <li className="py-6 text-center text-sm text-white/45">Loading…</li>}
              {!loading && people.length === 0 && (
                <li className="py-6 text-center text-sm text-white/45">{open === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</li>
              )}
              {!loading && people.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded-xl border border-white/5 bg-black/20 p-2">
                  <Link href={`/u/${p.username}`} onClick={() => setOpen(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--gold)]/40 font-display text-[var(--gold)]">
                    {(p.displayName || p.username)[0]?.toUpperCase()}
                  </Link>
                  <Link href={`/u/${p.username}`} onClick={() => setOpen(null)} className="min-w-0 flex-1">
                    <div className="truncate text-sm">{p.displayName}</div>
                    <div className="truncate text-xs text-white/45">@{p.username}</div>
                  </Link>
                  {!p.isSelf && (
                    <FollowButton username={p.username} initialFollowing={p.isFollowing} token={token} onAuthRequired={onAuthRequired} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

export function ProfilePosts({ username, token, onAuthRequired }: { username: string; token: string | null; onAuthRequired: () => void }) {
  const [posts, setPosts] = useState<SocialPostDTO[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(() => {
    fetch(`/api/social/posts?username=${encodeURIComponent(username)}&limit=10`, { headers: authHeaders(token) })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setPosts(Array.isArray(d.items) ? d.items : []))
      .catch(() => setPosts([]))
      .finally(() => setLoaded(true));
  }, [username, token]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="mt-10">
      <div className="mb-4 flex items-center justify-between">
        <div className="text-xs uppercase tracking-widest text-[var(--gold)]">Posts</div>
        <Link href="/feed" className="text-xs text-white/50 hover:text-white">Community feed →</Link>
      </div>
      {loaded && posts.length === 0 ? (
        <div className="empty-stage rounded-3xl p-8 text-center text-white/45">No community posts yet.</div>
      ) : (
        <div className="space-y-3">
          {posts.map((p) => (
            <SocialPostCard key={p.id} post={p} token={token} onAuthRequired={onAuthRequired} onDeleted={(id) => setPosts((prev) => prev.filter((x) => x.id !== id))} />
          ))}
        </div>
      )}
    </section>
  );
}
