'use client';

import React, { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { toast } from 'sonner';
import type { SocialMediaItem } from '@/lib/social';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from '@/lib/social';
import { authHeaders, readError, type SocialPostDTO, type SocialReplyDTO } from '@/lib/social-client';

type BaseProps = {
  token: string | null;
  onAuthRequired: () => void;
  maxMedia: number;
  placeholder?: string;
  compact?: boolean;
};

type PostProps = BaseProps & {
  mode?: 'post';
  onPosted: (post: SocialPostDTO) => void;
  sharedFilmId?: string;
  sharedChannelId?: string;
};

type ReplyProps = BaseProps & {
  mode: 'reply';
  postId: string;
  parentReplyId?: string | null;
  onPosted: (reply: SocialReplyDTO) => void;
  onCancel?: () => void;
};

const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,video/quicktime';

export default function SocialComposer(props: PostProps | ReplyProps) {
  const { token, onAuthRequired, maxMedia, compact } = props;
  const isReply = props.mode === 'reply';
  const [text, setText] = useState('');
  const [media, setMedia] = useState<SocialMediaItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function pickFiles(files: FileList | null) {
    if (!files?.length) return;
    if (!token) { onAuthRequired(); return; }
    setError(null);
    const room = maxMedia - media.length;
    if (room <= 0) { setError(`Attach at most ${maxMedia} media items`); return; }
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, room)) {
        const isVideo = file.type.startsWith('video/');
        if (isVideo && file.size > MAX_VIDEO_BYTES) { setError(`${file.name}: videos must be 25 MB or smaller`); continue; }
        if (!isVideo && file.size > MAX_IMAGE_BYTES) { setError(`${file.name}: images must be 5 MB or smaller`); continue; }
        const form = new FormData();
        form.append('file', file);
        const res = await fetch('/api/social/upload', { method: 'POST', headers: authHeaders(token), body: form });
        if (!res.ok) { setError(await readError(res, 'Upload failed')); continue; }
        const data = (await res.json()) as SocialMediaItem;
        setMedia((prev) => (prev.length < maxMedia ? [...prev, data] : prev));
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function submit() {
    if (!token) { onAuthRequired(); return; }
    if (!text.trim() && media.length === 0) { setError(isReply ? 'Write a reply or attach media' : 'Write something or attach media'); return; }
    setPosting(true);
    setError(null);
    try {
      const url = isReply ? `/api/social/posts/${(props as ReplyProps).postId}/replies` : '/api/social/posts';
      const payload: Record<string, unknown> = { content: text, media };
      if (isReply) {
        const parent = (props as ReplyProps).parentReplyId;
        if (parent) payload.parentReplyId = parent;
      } else {
        const p = props as PostProps;
        if (p.sharedFilmId) payload.sharedFilmId = p.sharedFilmId;
        if (p.sharedChannelId) payload.sharedChannelId = p.sharedChannelId;
      }
      const res = await fetch(url, { method: 'POST', headers: authHeaders(token, true), body: JSON.stringify(payload) });
      if (!res.ok) { setError(await readError(res, 'Could not post')); return; }
      const data = await res.json();
      setText('');
      setMedia([]);
      if (isReply) (props as ReplyProps).onPosted(data.reply);
      else (props as PostProps).onPosted(data.post);
      toast.success(isReply ? 'Reply posted' : 'Posted to the community');
    } catch {
      setError('Could not post. Check your connection and try again.');
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className={`director-card rounded-2xl ${compact ? 'p-3' : 'p-4'}`}>
      {!token ? (
        <button type="button" onClick={onAuthRequired} className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-left text-sm text-white/55">
          Sign in to {isReply ? 'reply' : 'share with the community'}
        </button>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 2000))}
            rows={compact ? 2 : 3}
            maxLength={2000}
            placeholder={props.placeholder || (isReply ? 'Write a reply… use @ to mention a director' : 'What are you directing today? Use @ to mention a director')}
            className="director-input w-full resize-y rounded-xl px-3 py-2 text-sm"
          />
          {media.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {media.map((m, i) => (
                <div key={`${m.url}-${i}`} className="relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-black/40">
                  {m.kind === 'video' ? (
                    <video src={m.url} muted className="h-full w-full object-cover" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.url} alt={m.alt || 'Attachment preview'} className="h-full w-full object-cover" />
                  )}
                  <button
                    type="button"
                    aria-label="Remove attachment"
                    onClick={() => setMedia((prev) => prev.filter((_, idx) => idx !== i))}
                    className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {error && <div role="alert" className="mt-2 rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</div>}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input ref={fileRef} type="file" accept={ACCEPT} multiple={maxMedia > 1} className="hidden" onChange={(e) => pickFiles(e.target.files)} />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading || media.length >= maxMedia}
                className="btn-ghost inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4" /> {uploading ? 'Uploading…' : 'Photo / video'}
              </button>
              <span className="text-[11px] text-white/40">{text.length}/2000</span>
            </div>
            <div className="flex items-center gap-2">
              {isReply && (props as ReplyProps).onCancel && (
                <button type="button" onClick={(props as ReplyProps).onCancel} className="btn-ghost rounded-full px-3 py-1.5 text-xs">Cancel</button>
              )}
              <button type="button" onClick={submit} disabled={posting || uploading} className="btn-gold rounded-full px-4 py-1.5 text-sm disabled:opacity-60">
                {posting ? 'Posting…' : isReply ? 'Reply' : 'Post'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
