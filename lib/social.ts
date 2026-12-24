/**
 * Shared helpers for the MovieDirector.ai creator social layer
 * (follows, posts, replies, likes, notifications).
 * Pure helpers are dependency-free so they can run on client and server.
 */
import { isPublicHttpsUrl } from '@/lib/safe-url';

export const USERNAME_RE = /^[a-z0-9_]{3,24}$/;
export const MAX_POST_CHARS = 2000;
export const MAX_POST_MEDIA = 4;
export const MAX_REPLY_MEDIA = 2;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_MENTIONS = 10;

export const SOCIAL_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const SOCIAL_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;

export type SocialMediaItem = {
  url: string;
  kind: 'image' | 'video';
  contentType: string;
  sizeBytes: number;
  alt?: string;
};

const MENTION_RE = /(^|[^\w@/])@([A-Za-z0-9_]{3,24})(?![A-Za-z0-9_])/g;

/** Lowercase, unique @handles (3-24 chars of [a-z0-9_]), capped at 10. */
export function extractMentions(text: string): string[] {
  if (typeof text !== 'string' || !text) return [];
  const out: string[] = [];
  for (const match of text.matchAll(MENTION_RE)) {
    const handle = match[2].toLowerCase();
    if (!out.includes(handle)) out.push(handle);
    if (out.length >= MAX_MENTIONS) break;
  }
  return out;
}

export type TextSegment = { type: 'text' | 'mention'; value: string };

/**
 * Splits text into plain and mention segments. Callers render segments as React
 * text nodes / <Link>, so no HTML is ever interpreted.
 */
export function splitTextWithMentions(text: string): TextSegment[] {
  if (typeof text !== 'string' || !text) return [];
  const segments: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(MENTION_RE)) {
    const prefix = match[1] || '';
    const at = (match.index ?? 0) + prefix.length;
    if (at > last) segments.push({ type: 'text', value: text.slice(last, at) });
    const mention = '@' + match[2];
    segments.push({ type: 'mention', value: mention });
    last = at + mention.length;
  }
  if (last < text.length) segments.push({ type: 'text', value: text.slice(last) });
  return segments;
}

export type MediaValidation =
  | { ok: true; media: SocialMediaItem[] }
  | { ok: false; error: string };

/**
 * Validates client-supplied media descriptors for posts/replies.
 * Only public https URLs, allowed image/video MIME types, and size caps
 * (image 5 MB, video 25 MB) are accepted.
 */
export function validateMediaItems(raw: unknown, maxItems = MAX_POST_MEDIA): MediaValidation {
  if (raw == null) return { ok: true, media: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'media must be an array' };
  if (raw.length > maxItems) return { ok: false, error: `Attach at most ${maxItems} media items` };
  const media: SocialMediaItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return { ok: false, error: 'Invalid media item' };
    const m = item as Record<string, unknown>;
    if (typeof m.url !== 'string' || !isPublicHttpsUrl(m.url.trim())) {
      return { ok: false, error: 'Media must use a public https URL' };
    }
    const contentType = typeof m.contentType === 'string' ? m.contentType.toLowerCase().trim() : '';
    const isImage = (SOCIAL_IMAGE_TYPES as readonly string[]).includes(contentType);
    const isVideo = (SOCIAL_VIDEO_TYPES as readonly string[]).includes(contentType);
    if (!isImage && !isVideo) return { ok: false, error: 'Unsupported media type' };
    const kind = isImage ? 'image' : 'video';
    if (m.kind != null && m.kind !== kind) return { ok: false, error: 'Media kind does not match its type' };
    const sizeBytes = typeof m.sizeBytes === 'number' && Number.isFinite(m.sizeBytes) ? Math.max(0, Math.round(m.sizeBytes)) : 0;
    if (kind === 'image' && sizeBytes > MAX_IMAGE_BYTES) return { ok: false, error: 'Images must be 5 MB or smaller' };
    if (kind === 'video' && sizeBytes > MAX_VIDEO_BYTES) return { ok: false, error: 'Videos must be 25 MB or smaller' };
    const alt = typeof m.alt === 'string' ? m.alt.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) : undefined;
    media.push({ url: m.url.trim(), kind, contentType, sizeBytes, ...(alt ? { alt } : {}) });
  }
  return { ok: true, media };
}

export type ReplyLike = { id: string; parentReplyId?: string | null; createdAt?: string | Date };
export type ReplyNode<T extends ReplyLike> = T & { children: ReplyNode<T>[]; depth: number };

/**
 * Builds a nested reply tree. Siblings are ordered oldest-first. Replies whose
 * parent is missing (deleted) or part of a cycle are promoted to roots so no
 * reply is ever dropped.
 */
export function buildReplyTree<T extends ReplyLike>(replies: T[]): ReplyNode<T>[] {
  const list = Array.isArray(replies) ? replies.filter((r) => r && typeof r.id === 'string') : [];
  const byId = new Map<string, ReplyNode<T>>();
  for (const r of list) byId.set(r.id, { ...r, children: [], depth: 0 });

  const time = (r: ReplyLike) => (r.createdAt ? new Date(r.createdAt).getTime() || 0 : 0);
  const ordered = [...byId.values()].sort((a, b) => time(a) - time(b));

  const parentOf = (node: ReplyNode<T>): string | null => {
    const p = node.parentReplyId ? String(node.parentReplyId) : null;
    if (!p || p === node.id || !byId.has(p)) return null;
    // Walk up; if we loop back to this node, treat as orphan.
    const seen = new Set<string>([node.id]);
    let cur: string | null = p;
    while (cur) {
      if (seen.has(cur)) return null;
      seen.add(cur);
      const next: ReplyNode<T> | undefined = byId.get(cur);
      const up: string | null = next?.parentReplyId ? String(next.parentReplyId) : null;
      cur = up && byId.has(up) ? up : null;
    }
    return p;
  };

  const roots: ReplyNode<T>[] = [];
  for (const node of ordered) {
    const p = parentOf(node);
    if (p) byId.get(p)!.children.push(node);
    else roots.push(node);
  }
  const setDepth = (nodes: ReplyNode<T>[], depth: number) => {
    for (const n of nodes) {
      n.depth = depth;
      setDepth(n.children, depth + 1);
    }
  };
  setDepth(roots, 0);
  return roots;
}

export function countDescendants<T extends ReplyLike>(node: ReplyNode<T>): number {
  return node.children.reduce((sum, c) => sum + 1 + countDescendants(c), 0);
}

export function previewText(text: string, max = 160): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Strips control characters from user text while keeping newlines. */
export function cleanSocialText(value: unknown, max = MAX_POST_CHARS): { ok: true; text: string } | { ok: false; error: string } {
  if (value == null) return { ok: true, text: '' };
  if (typeof value !== 'string') return { ok: false, error: 'content must be text' };
  const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (text.length > max) return { ok: false, error: `Keep it under ${max} characters` };
  return { ok: true, text };
}

