'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { authHeaders, emitSocialChanged, readError } from '@/lib/social-client';

type Props = {
  username: string;
  initialFollowing?: boolean;
  token: string | null;
  onAuthRequired: () => void;
  onChange?: (following: boolean, counts?: { followerCount: number; followingCount: number }) => void;
  size?: 'sm' | 'md';
  followBack?: boolean;
  className?: string;
};

export default function FollowButton({ username, initialFollowing = false, token, onAuthRequired, onChange, size = 'sm', followBack = false, className }: Props) {
  const [following, setFollowing] = useState(initialFollowing);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setFollowing(initialFollowing));
  }, [initialFollowing]);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!token) { onAuthRequired(); return; }
    if (busy) return;
    const prev = following;
    setFollowing(!prev);
    setBusy(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, {
        method: 'POST',
        headers: authHeaders(token),
      });
      if (!res.ok) {
        setFollowing(prev);
        toast.error(await readError(res, 'Could not update follow'));
        return;
      }
      const data = await res.json();
      setFollowing(Boolean(data.following));
      onChange?.(Boolean(data.following), { followerCount: data.followerCount, followingCount: data.followingCount });
      emitSocialChanged();
    } catch {
      setFollowing(prev);
      toast.error('Could not update follow');
    } finally {
      setBusy(false);
    }
  }

  const pad = size === 'sm' ? 'px-3 py-1 text-xs' : 'px-5 py-2 text-sm';
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={following}
      className={`rounded-full ${pad} transition disabled:opacity-60 ${following ? 'btn-ghost border border-white/15' : 'btn-gold'} ${className || ''}`}
    >
      {following ? 'Following' : followBack ? 'Follow back' : 'Follow'}
    </button>
  );
}
