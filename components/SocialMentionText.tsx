'use client';

import React from 'react';
import Link from 'next/link';
import { splitTextWithMentions } from '@/lib/social';

/** Renders text with @mentions linked to /u/<handle>. Only React text nodes are used, never raw HTML. */
export default function SocialMentionText({ text, className }: { text: string; className?: string }) {
  const segments = splitTextWithMentions(text || '');
  return (
    <p className={`whitespace-pre-wrap break-words ${className || ''}`}>
      {segments.map((seg, i) =>
        seg.type === 'mention' ? (
          <Link
            key={i}
            href={`/u/${seg.value.slice(1).toLowerCase()}`}
            className="text-[var(--gold)] hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {seg.value}
          </Link>
        ) : (
          <React.Fragment key={i}>{seg.value}</React.Fragment>
        )
      )}
    </p>
  );
}
