'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { MessageCircle, Share2, Trash2, Film, Tv } from 'lucide-react';
import { toast } from 'sonner';
import FollowButton from './FollowButton';
import SocialMentionText from './SocialMentionText';
import SocialMediaGrid from './SocialMediaGrid';
import SocialLikeButton from './SocialLikeButton';
import { authHeaders, readError, timeAgo, type SocialPostDTO } from '@/lib/social-client';

type Props = {
  post: SocialPostDTO;
  token: string | null;
  onAuthRequired: () => void;
  onDeleted?: (id: string) => void;
  onReplyClick?: () => void;
  detail?: boolean;
};

export default function SocialPostCard({ post, token, onAuthRequired, onDeleted, onReplyClick, detail }: Props) {
  const [deleting, setDeleting] = useState(false);

  async function share() {
    const url = `${window.location.origin}/feed/${post.id}`;
    try {
      if (navigator.share) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        toast.success('Post link copied');
      }
    } catch {
      /* share cancelled */
    }
  }

  async function remove() {
    if (!token || !window.confirm('Delete this post and its replies?')) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/social/posts/${post.id}`, { method: 'DELETE', headers: authHeaders(token) });
      if (!res.ok) { toast.error(await readError(res, 'Could not delete post')); return; }
      toast.success('Post deleted');
      onDeleted?.(post.id);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article className="director-card rounded-2xl p-4 sm:p-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={`/u/${post.authorUsername}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--gold)]/40 bg-[#14121a] font-display text-lg text-[var(--gold)]">
            {(post.authorDisplayName || post.authorUsername)[0]?.toUpperCase()}
          </Link>
          <div className="min-w-0">
            <Link href={`/u/${post.authorUsername}`} className="block truncate font-medium hover:text-[var(--gold)]">
              {post.authorDisplayName || post.authorUsername}
            </Link>
            <div className="truncate text-xs text-white/45">
              @{post.authorUsername} ·{' '}
              <Link href={`/feed/${post.id}`} className="hover:text-white/80">{timeAgo(post.createdAt)}</Link>
            </div>
          </div>
        </div>
        {!post.isOwn && (
          <FollowButton username={post.authorUsername} initialFollowing={post.isFollowingAuthor} token={token} onAuthRequired={onAuthRequired} />
        )}
      </header>

      {post.content && (
        detail ? (
          <SocialMentionText text={post.content} className="mt-3 text-[15px] leading-relaxed text-white/90" />
        ) : (
          <Link href={`/feed/${post.id}`} className="block">
            <SocialMentionText text={post.content} className="mt-3 text-[15px] leading-relaxed text-white/90" />
          </Link>
        )
      )}

      <SocialMediaGrid media={post.media} />

      {(post.sharedFilm || post.sharedChannel) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {post.sharedFilm && (
            <Link href={`/watch/${post.sharedFilm.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gold)]/30 px-3 py-1 text-xs text-[var(--gold)]">
              <Film className="h-3.5 w-3.5" /> {post.sharedFilm.title}
            </Link>
          )}
          {post.sharedChannel && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-xs text-white/75">
              <Tv className="h-3.5 w-3.5" /> {post.sharedChannel.name}
            </span>
          )}
        </div>
      )}

      <footer className="mt-3 flex items-center gap-2 border-t border-white/5 pt-2">
        <SocialLikeButton targetType="post" targetId={post.id} initialLiked={post.isLiked} initialCount={post.likeCount} token={token} onAuthRequired={onAuthRequired} />
        {onReplyClick ? (
          <button type="button" onClick={onReplyClick} className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-white/55 hover:text-white">
            <MessageCircle className="h-4 w-4" /> {post.replyCount}
          </button>
        ) : (
          <Link href={`/feed/${post.id}`} className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-white/55 hover:text-white">
            <MessageCircle className="h-4 w-4" /> {post.replyCount}
          </Link>
        )}
        <button type="button" onClick={share} className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-white/55 hover:text-white" aria-label="Share post">
          <Share2 className="h-4 w-4" /> Share
        </button>
        {post.isOwn && onDeleted && (
          <button type="button" onClick={remove} disabled={deleting} className="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-white/45 hover:text-red-300" aria-label="Delete post">
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </footer>
    </article>
  );
}
