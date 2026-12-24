'use client';

import type { SocialMediaItem } from '@/lib/social';

export type SocialPostDTO = {
  id: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl?: string;
  content: string;
  media: SocialMediaItem[];
  mentions: string[];
  sharedFilm: { id: string; title: string } | null;
  sharedChannel: { id: string; name: string } | null;
  likeCount: number;
  replyCount: number;
  createdAt: string;
  isLiked: boolean;
  isFollowingAuthor: boolean;
  isOwn: boolean;
};

export type SocialReplyDTO = {
  id: string;
  postId: string;
  authorId: string;
  authorUsername: string;
  content: string;
  media: SocialMediaItem[];
  parentReplyId: string | null;
  mentions: string[];
  likeCount: number;
  createdAt: string;
  isLiked: boolean;
  isFollowingAuthor: boolean;
  isOwn: boolean;
};

export type CreatorDTO = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  followerCount: number;
  isFollowing: boolean;
};

export type NotificationDTO = {
  id: string;
  type: 'post_reply' | 'reply_reply' | 'mention' | 'follow' | 'like';
  actorId: string;
  actorUsername: string;
  postId: string | null;
  replyId: string | null;
  message: string;
  read: boolean;
  createdAt: string;
  href: string;
  isFollowing?: boolean;
};

export function authHeaders(token: string | null | undefined, json = false): Record<string, string> {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return typeof data?.error === 'string' ? data.error : fallback;
  } catch {
    return fallback;
  }
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(iso).toLocaleDateString();
}

export const SOCIAL_CHANGED_EVENT = 'moviedirector:social-changed';
export function emitSocialChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SOCIAL_CHANGED_EVENT));
}
