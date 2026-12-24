'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import SocialMentionText from './SocialMentionText';
import SocialMediaGrid from './SocialMediaGrid';
import SocialLikeButton from './SocialLikeButton';
import SocialComposer from './SocialComposer';
import { buildReplyTree, countDescendants, type ReplyNode } from '@/lib/social';
import { timeAgo, type SocialReplyDTO } from '@/lib/social-client';

type Node = ReplyNode<SocialReplyDTO>;

type Common = {
  postId: string;
  token: string | null;
  onAuthRequired: () => void;
  onReplied: (reply: SocialReplyDTO) => void;
  highlightId?: string | null;
};

function ReplyItem({ node, ...common }: Common & { node: Node }) {
  const { postId, token, onAuthRequired, onReplied, highlightId } = common;
  const [replying, setReplying] = useState(false);
  const descendants = countDescendants(node);
  const deep = node.depth >= 1 && node.children.length > 0;
  const containsHighlight = useMemo(() => {
    if (!highlightId) return false;
    const walk = (n: Node): boolean => n.id === highlightId || n.children.some(walk);
    return node.children.some(walk);
  }, [highlightId, node]);
  const [expanded, setExpanded] = useState(!(descendants > 3 || deep));
  const showChildren = expanded || containsHighlight;
  const highlighted = highlightId === node.id;

  return (
    <div id={`reply-${node.id}`} className={`scroll-mt-24 rounded-xl ${highlighted ? 'ring-1 ring-[var(--gold)]/70 bg-[var(--gold)]/5' : ''}`}>
      <div className="py-2">
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-white/45">
          <Link href={`/u/${node.authorUsername}`} className="font-medium text-white/85 hover:text-[var(--gold)]">@{node.authorUsername}</Link>
          <span>· {timeAgo(node.createdAt)}</span>
        </div>
        {node.content && <SocialMentionText text={node.content} className="mt-1 text-sm leading-relaxed text-white/85" />}
        <SocialMediaGrid media={node.media} compact />
        <div className="mt-1 flex items-center gap-2">
          <SocialLikeButton targetType="reply" targetId={node.id} initialLiked={node.isLiked} initialCount={node.likeCount} token={token} onAuthRequired={onAuthRequired} />
          <button
            type="button"
            onClick={() => { if (!token) { onAuthRequired(); return; } setReplying((v) => !v); }}
            className="rounded-full px-2 py-1 text-xs text-white/55 hover:text-white"
          >
            Reply
          </button>
        </div>
        {replying && (
          <div className="mt-2">
            <SocialComposer
              mode="reply"
              postId={postId}
              parentReplyId={node.id}
              token={token}
              onAuthRequired={onAuthRequired}
              maxMedia={2}
              compact
              placeholder={`Reply to @${node.authorUsername}`}
              onPosted={(r) => { setReplying(false); setExpanded(true); onReplied(r); }}
              onCancel={() => setReplying(false)}
            />
          </div>
        )}
      </div>

      {node.children.length > 0 && (
        <div className="ml-2 border-l border-white/10 pl-3 sm:ml-4 sm:pl-4">
          {showChildren ? (
            <>
              {node.children.map((child) => <ReplyItem key={child.id} node={child} {...common} />)}
              {(descendants > 3 || deep) && (
                <button type="button" onClick={() => setExpanded(false)} className="py-1 text-xs text-[var(--gold)]/80 hover:text-[var(--gold)]">
                  Hide replies
                </button>
              )}
            </>
          ) : (
            <button type="button" onClick={() => setExpanded(true)} className="py-1 text-xs text-[var(--gold)]/80 hover:text-[var(--gold)]">
              Show {descendants} {descendants === 1 ? 'reply' : 'replies'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function SocialReplyThread({ replies, ...common }: Common & { replies: SocialReplyDTO[] }) {
  const tree = useMemo(() => buildReplyTree(replies), [replies]);
  const { highlightId } = common;

  useEffect(() => {
    if (!highlightId) return;
    const t = window.setTimeout(() => {
      document.getElementById(`reply-${highlightId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
    return () => window.clearTimeout(t);
  }, [highlightId, replies.length]);

  if (!tree.length) {
    return <div className="empty-stage rounded-2xl p-6 text-center text-sm text-white/45">No replies yet. Start the conversation.</div>;
  }
  return (
    <div className="space-y-1 divide-y divide-white/5">
      {tree.map((node) => <ReplyItem key={node.id} node={node} {...common} />)}
    </div>
  );
}
