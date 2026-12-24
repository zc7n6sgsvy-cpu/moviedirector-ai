'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import AuthModal from '@/components/AuthModal';
import SocialComposer from '@/components/SocialComposer';
import SocialPostCard from '@/components/SocialPostCard';
import CreatorsToFollow from '@/components/CreatorsToFollow';
import { readSession, writeSession } from '@/lib/session';
import { authHeaders, type CreatorDTO, type SocialPostDTO } from '@/lib/social-client';

type Tab = 'following' | 'public';

export default function CommunityFeedPage() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>('public');
  const [posts, setPosts] = useState<SocialPostDTO[]>([]);
  const [creators, setCreators] = useState<CreatorDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  const [replyOpen, setReplyOpen] = useState<Record<string, boolean>>({});
  const [replied, setReplied] = useState<Record<string, number>>({});

  useEffect(() => {
    const session = readSession();
    queueMicrotask(() => {
      setToken(session.token);
      if (session.token) setTab('following');
      setReady(true);
    });
  }, []);

  const load = useCallback(async (next?: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ tab, limit: '20', suggested: '1' });
      if (next) qs.set('cursor', next);
      const res = await fetch(`/api/social/posts?${qs}`, { headers: authHeaders(token) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not load the community feed');
        if (!next) setPosts([]);
        return;
      }
      const items: SocialPostDTO[] = Array.isArray(data.items) ? data.items : [];
      setPosts((prev) => (next ? [...prev, ...items] : items));
      setCursor(data.nextCursor || null);
      setRequiresAuth(Boolean(data.requiresAuth));
      if (Array.isArray(data.suggestedCreators)) setCreators(data.suggestedCreators);
    } catch {
      setError('Could not load the community feed');
    } finally {
      setLoading(false);
    }
  }, [tab, token]);

  useEffect(() => {
    if (!ready) return;
    queueMicrotask(() => load(null));
  }, [ready, load]);

  const removePost = (id: string) => setPosts((prev) => prev.filter((p) => p.id !== id));

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker">Community</div>
          <h1 className="font-display text-3xl tracking-tight sm:text-4xl">Creator Feed</h1>
          <p className="mt-1 text-sm text-white/55">Follow directors, share stills and clips, and grow your audience.</p>
        </div>
        <Link href="/?view=feed" className="btn-ghost rounded-full px-3 py-1.5 text-xs">Repertory films →</Link>
      </div>

      {creators.length > 0 && (
        <div className="mb-5 lg:hidden">
          <CreatorsToFollow creators={creators} token={token} onAuthRequired={() => setShowAuth(true)} layout="strip" onFollowed={() => load(null)} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          <div className="flex gap-1 rounded-full border border-white/10 bg-black/30 p-1 w-fit" role="tablist">
            {(['following', 'public'] as Tab[]).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`rounded-full px-4 py-1.5 text-sm capitalize ${tab === t ? 'bg-[var(--gold)] text-black' : 'text-white/65 hover:text-white'}`}
              >
                {t}
              </button>
            ))}
          </div>

          <SocialComposer
            token={token}
            onAuthRequired={() => setShowAuth(true)}
            maxMedia={4}
            onPosted={(post) => setPosts((prev) => [post, ...prev])}
          />

          {error && <div role="alert" className="degraded-banner rounded-2xl px-4 py-3 text-sm">{error}</div>}

          {requiresAuth && tab === 'following' && (
            <div className="director-card rounded-2xl p-6 text-center text-sm text-white/65">
              <p>Sign in to see posts from directors you follow.</p>
              <button onClick={() => setShowAuth(true)} className="btn-gold mt-3 rounded-full px-4 py-1.5 text-sm">Sign in</button>
            </div>
          )}

          {!loading && !error && !requiresAuth && posts.length === 0 && (
            <div className="empty-stage rounded-2xl p-8 text-center text-sm text-white/50">
              {tab === 'following'
                ? 'Nothing here yet. Follow creators from the suggestions, or share the first post.'
                : 'No community posts yet. Be the first to share.'}
            </div>
          )}

          {posts.map((post) => (
            <div key={post.id} className="space-y-2">
              <SocialPostCard
                post={{ ...post, replyCount: post.replyCount + (replied[post.id] || 0) }}
                token={token}
                onAuthRequired={() => setShowAuth(true)}
                onDeleted={removePost}
                onReplyClick={() => setReplyOpen((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
              />
              {replyOpen[post.id] && (
                <div className="ml-3 border-l border-white/10 pl-3 sm:ml-6 sm:pl-4">
                  <SocialComposer
                    mode="reply"
                    postId={post.id}
                    token={token}
                    onAuthRequired={() => setShowAuth(true)}
                    maxMedia={2}
                    compact
                    onPosted={() => {
                      setReplied((prev) => ({ ...prev, [post.id]: (prev[post.id] || 0) + 1 }));
                      setReplyOpen((prev) => ({ ...prev, [post.id]: false }));
                    }}
                    onCancel={() => setReplyOpen((prev) => ({ ...prev, [post.id]: false }))}
                  />
                  <Link href={`/feed/${post.id}`} className="mt-1 inline-block text-xs text-[var(--gold)]/80 hover:text-[var(--gold)]">
                    View full thread →
                  </Link>
                </div>
              )}
            </div>
          ))}

          {loading && <div className="py-6 text-center text-sm text-white/45">Loading posts…</div>}

          {cursor && !loading && (
            <div className="text-center">
              <button onClick={() => load(cursor)} className="btn-ghost rounded-full px-4 py-1.5 text-sm">Load more</button>
            </div>
          )}
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-20 space-y-4">
            <CreatorsToFollow creators={creators} token={token} onAuthRequired={() => setShowAuth(true)} onFollowed={() => { if (tab === 'following') load(null); }} />
            <div className="director-card rounded-2xl p-4 text-xs text-white/55">
              Tip: mention a director with <span className="text-[var(--gold)]">@username</span> to notify them.
            </div>
          </div>
        </aside>
      </div>

      <AuthModal
        open={showAuth}
        onClose={() => setShowAuth(false)}
        onSuccess={(data) => {
          setToken(data.token);
          writeSession(data.token, data.user);
          setShowAuth(false);
        }}
      />
    </div>
  );
}
