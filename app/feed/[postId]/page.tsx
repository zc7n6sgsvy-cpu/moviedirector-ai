'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthModal from '@/components/AuthModal';
import SocialPostCard from '@/components/SocialPostCard';
import SocialComposer from '@/components/SocialComposer';
import SocialReplyThread from '@/components/SocialReplyThread';
import { readSession, writeSession } from '@/lib/session';
import { authHeaders, type SocialPostDTO, type SocialReplyDTO } from '@/lib/social-client';

export default function SocialPostPage({ params }: { params: Promise<{ postId: string }> }) {
  const router = useRouter();
  const [postId, setPostId] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [post, setPost] = useState<SocialPostDTO | null>(null);
  const [replies, setReplies] = useState<SocialReplyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  useEffect(() => {
    params.then((p) => setPostId(p.postId));
    const session = readSession();
    const hash = window.location.hash.match(/^#reply-([a-f\d]{24})$/i);
    queueMicrotask(() => {
      setToken(session.token);
      if (hash) setHighlightId(hash[1]);
    });
  }, [params]);

  const load = useCallback(async () => {
    if (!postId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/social/posts/${encodeURIComponent(postId)}`, { headers: authHeaders(token) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Could not load this post');
        setPost(null);
        return;
      }
      setError(null);
      setPost(data.post);
      setReplies(Array.isArray(data.replies) ? data.replies : []);
    } catch {
      setError('Could not load this post');
    } finally {
      setLoading(false);
    }
  }, [postId, token]);

  useEffect(() => {
    queueMicrotask(() => load());
  }, [load]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <Link href="/feed" className="mb-4 inline-block text-sm text-white/50 hover:text-white">← Community feed</Link>

      {loading && <div className="py-16 text-center text-sm text-white/45">Opening post…</div>}
      {!loading && error && <div role="alert" className="degraded-banner rounded-2xl px-4 py-6 text-center text-sm">{error}</div>}

      {!loading && post && (
        <>
          <SocialPostCard
            post={post}
            token={token}
            detail
            onAuthRequired={() => setShowAuth(true)}
            onDeleted={() => router.push('/feed')}
          />

          <div className="mt-5">
            <SocialComposer
              mode="reply"
              postId={post.id}
              token={token}
              onAuthRequired={() => setShowAuth(true)}
              maxMedia={2}
              onPosted={(reply) => {
                setReplies((prev) => [...prev, reply]);
                setPost((p) => (p ? { ...p, replyCount: p.replyCount + 1 } : p));
              }}
            />
          </div>

          <section className="mt-6">
            <div className="mb-2 text-xs uppercase tracking-widest text-[var(--gold)]">
              {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
            </div>
            <SocialReplyThread
              postId={post.id}
              replies={replies}
              token={token}
              onAuthRequired={() => setShowAuth(true)}
              highlightId={highlightId}
              onReplied={(reply) => {
                setReplies((prev) => [...prev, reply]);
                setPost((p) => (p ? { ...p, replyCount: p.replyCount + 1 } : p));
              }}
            />
          </section>
        </>
      )}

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
