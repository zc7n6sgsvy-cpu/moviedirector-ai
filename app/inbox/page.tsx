'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Mail, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import AuthModal from '@/components/AuthModal';
import FollowButton from '@/components/FollowButton';
import { readSession, writeSession } from '@/lib/session';
import { authHeaders, emitSocialChanged, timeAgo, type NotificationDTO } from '@/lib/social-client';

const LABELS: Record<NotificationDTO['type'], string> = {
  post_reply: 'replied to your post',
  reply_reply: 'replied to your reply',
  mention: 'mentioned you',
  follow: 'started following you',
  like: 'liked your post',
};

export default function InboxPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<NotificationDTO[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showAuth, setShowAuth] = useState(false);

  useEffect(() => {
    const session = readSession();
    queueMicrotask(() => {
      setToken(session.token);
      setReady(true);
    });
  }, []);

  const load = useCallback(async () => {
    if (!token) { setLoading(false); return; }
    setLoading(true);
    try {
      const res = await fetch('/api/notifications?limit=50', { headers: authHeaders(token) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setUnread(Number(data.unreadCount) || 0);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!ready) return;
    queueMicrotask(() => load());
  }, [ready, load]);

  async function mutate(method: 'POST' | 'DELETE', body: Record<string, unknown>) {
    if (!token) return;
    const url = method === 'POST' ? '/api/notifications/read' : '/api/notifications';
    const res = await fetch(url, { method, headers: authHeaders(token, true), body: JSON.stringify(body) });
    if (!res.ok) { toast.error('Could not update notifications'); return; }
    const data = await res.json();
    setUnread(Number(data.unreadCount) || 0);
    emitSocialChanged();
  }

  async function openItem(n: NotificationDTO) {
    if (!n.read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      await mutate('POST', { id: n.id });
    }
    router.push(n.href);
  }

  async function clearOne(id: string) {
    setItems((prev) => prev.filter((x) => x.id !== id));
    await mutate('DELETE', { id });
  }

  async function clearAll() {
    if (!window.confirm('Clear all notifications?')) return;
    setItems([]);
    await mutate('DELETE', { all: true });
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="marquee-kicker">Inbox</div>
      <h1 className="font-display text-3xl tracking-tight sm:text-4xl">Notifications</h1>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--gold)] px-4 py-1.5 text-sm text-black">
          <Bell className="h-4 w-4" /> Notifications{unread > 0 ? ` (${unread})` : ''}
        </span>
        <Link href="/?view=messages" className="btn-ghost inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm">
          <Mail className="h-4 w-4" /> Direct messages
        </Link>
      </div>

      {ready && !token ? (
        <div className="director-card mt-6 rounded-2xl p-8 text-center text-sm text-white/65">
          <p>Sign in to see replies, mentions, and new followers.</p>
          <button onClick={() => setShowAuth(true)} className="btn-gold mt-3 rounded-full px-4 py-1.5 text-sm">Sign in</button>
        </div>
      ) : (
        <>
          {items.length > 0 && (
            <div className="mt-5 flex justify-end gap-2">
              {unread > 0 && (
                <button
                  onClick={async () => { setItems((prev) => prev.map((x) => ({ ...x, read: true }))); await mutate('POST', { all: true }); }}
                  className="btn-ghost rounded-full px-3 py-1 text-xs"
                >
                  Mark all read
                </button>
              )}
              <button onClick={clearAll} className="btn-ghost rounded-full px-3 py-1 text-xs">Clear all</button>
            </div>
          )}

          <ul className="mt-3 space-y-2">
            {items.map((n) => (
              <li key={n.id} className={`director-card flex items-start gap-3 rounded-2xl p-3 sm:p-4 ${n.read ? 'opacity-75' : ''}`}>
                <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-[var(--gold)]'}`} aria-label={n.read ? undefined : 'Unread'} />
                <button type="button" onClick={() => openItem(n)} className="min-w-0 flex-1 text-left">
                  <div className="text-sm">
                    <span className="font-medium text-white">@{n.actorUsername}</span>{' '}
                    <span className="text-white/70">{LABELS[n.type]}</span>
                    <span className="ml-2 text-xs text-white/40">{timeAgo(n.createdAt)}</span>
                  </div>
                  {n.message && n.type !== 'follow' && <div className="mt-1 line-clamp-2 text-xs text-white/50">{n.message}</div>}
                </button>
                {n.type === 'follow' && !n.isFollowing && (
                  <FollowButton
                    username={n.actorUsername}
                    token={token}
                    followBack
                    onAuthRequired={() => setShowAuth(true)}
                    onChange={(f) => setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, isFollowing: f } : x)))}
                  />
                )}
                <button type="button" onClick={() => clearOne(n.id)} aria-label="Clear notification" className="rounded-full p-1.5 text-white/40 hover:text-red-300">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>

          {loading && <div className="py-8 text-center text-sm text-white/45">Loading notifications…</div>}
          {!loading && items.length === 0 && (
            <div className="empty-stage mt-4 rounded-2xl p-8 text-center text-sm text-white/50">
              No notifications yet. When directors reply, mention, or follow you, it shows up here.
            </div>
          )}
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
