'use client';

import React, { useEffect, useState } from 'react';

type ShotClipPreviewProps = {
  imageUrl?: string;
  videoUrl?: string;
  alt?: string;
  className?: string;
  compact?: boolean;
};

export default function ShotClipPreview({
  imageUrl,
  videoUrl,
  alt = '',
  className = 'w-full h-full object-cover',
  compact = false,
}: ShotClipPreviewProps) {
  const [mode, setMode] = useState<'still' | 'clip'>(videoUrl ? 'clip' : 'still');

  useEffect(() => {
    setMode(videoUrl ? 'clip' : 'still');
  }, [videoUrl]);

  const showClip = Boolean(videoUrl) && mode === 'clip';

  return (
    <div className="flex h-full w-full flex-col">
      <div className="relative min-h-0 flex-1">
        {showClip ? (
          <video
            src={videoUrl}
            poster={imageUrl}
            controls
            playsInline
            className={className}
          />
        ) : imageUrl ? (
          <img src={imageUrl} alt={alt} className={className} />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-white/40">No frame yet</div>
        )}
      </div>
      {videoUrl && imageUrl && (
        <div className={`flex gap-1 bg-black/80 px-2 py-1 ${compact ? 'justify-start' : 'justify-center'}`}>
          <button
            type="button"
            onClick={() => setMode('still')}
            className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-widest ${
              mode === 'still' ? 'bg-[var(--gold)] text-black' : 'bg-white/10 text-white/80'
            }`}
          >
            Still Frame
          </button>
          <button
            type="button"
            onClick={() => setMode('clip')}
            className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-widest ${
              mode === 'clip' ? 'bg-[var(--cyan)] text-black' : 'bg-white/10 text-white/80'
            }`}
          >
            Video Clip
          </button>
        </div>
      )}
    </div>
  );
}

export function downloadShotClip(videoUrl: string, shotNumber: number) {
  const anchor = document.createElement('a');
  anchor.href = videoUrl;
  anchor.download = `shot-${shotNumber}-clip.mp4`;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
