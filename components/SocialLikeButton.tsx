'use client';

import React, { useState } from 'react';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { authHeaders, readError } from '@/lib/social-client';

export default function SocialLikeButton({
  targetType,
  targetId,
  initialLiked,
  initialCount,
  token,
  onAuthRequired,
}: {
  targetType: 'post' | 'reply';
  targetId: string;
  initialLiked: boolean;
  initialCount: number;
  token: string | null;
  onAuthRequired: () => void;
}) {
  const [liked, setLiked] = useState(initialLiked);
  const [count, setCount] = useState(initialCount);
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!token) { onAuthRequired(); return; }
    if (busy) return;
    const prevLiked = liked;
    const prevCount = count;
    setLiked(!prevLiked);
    setCount(Math.max(0, prevCount + (prevLiked ? -1 : 1)));
    setBusy(true);
    try {
      const res = await fetch('/api/social/likes', {
        method: 'POST',
        headers: authHeaders(token, true),
        body: JSON.stringify({ targetType, targetId }),
      });
      if (!res.ok) {
        setLiked(prevLiked);
        setCount(prevCount);
        toast.error(await readError(res, 'Could not update like'));
        return;
      }
      const data = await res.json();
      setLiked(Boolean(data.liked));
      setCount(Number(data.likeCount) || 0);
    } catch {
      setLiked(prevLiked);
      setCount(prevCount);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={liked}
      aria-label={liked ? 'Unlike' : 'Like'}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs transition ${liked ? 'text-[var(--gold)]' : 'text-white/55 hover:text-white'}`}
    >
      <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} /> {count}
    </button>
  );
}
