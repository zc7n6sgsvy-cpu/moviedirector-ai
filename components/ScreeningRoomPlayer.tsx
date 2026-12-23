'use client';

import React from 'react';
import type { Shot } from '@/lib/types';
import { aspectFrameClass } from '@/lib/aspect-ratio';
import BrandWatermarkOverlay from '@/components/BrandWatermarkOverlay';
import type { BrandWatermarkSettings } from '@/lib/brand-watermark';

type Props = {
  shot?: Shot;
  shots: Shot[];
  currentShotIndex: number;
  isPlaying: boolean;
  aspectRatio: string;
  brandWatermark: BrandWatermarkSettings;
  watermarkOn: boolean;
  onSelectShot: (index: number) => void;
  onVideoEnded: () => void;
};

export default function ScreeningRoomPlayer({
  shot,
  shots,
  currentShotIndex,
  isPlaying,
  aspectRatio,
  brandWatermark,
  watermarkOn,
  onSelectShot,
  onVideoEnded,
}: Props) {
  return (
    <div id="screening-room-player">
      <div className={`video-frame ${aspectFrameClass(aspectRatio)} rounded-3xl mb-6 overflow-hidden flex items-center justify-center bg-black max-h-[440px]`}>
        {shot ? (
          <div className="relative w-full h-full flex items-center justify-center">
            {shot.videoUrl ? (
              <video
                key={shot.id}
                src={shot.videoUrl}
                poster={shot.imageUrl}
                autoPlay={isPlaying}
                playsInline
                controls
                className="max-h-full"
                onEnded={onVideoEnded}
              />
            ) : shot.imageUrl ? (
              <img src={shot.imageUrl} className="max-h-full object-contain" alt="" />
            ) : (
              <div className="text-white/40">No media</div>
            )}

            {shot.voiceoverScript && (
              <div className="absolute bottom-8 left-1/2 -translate-x-1/2 bg-black/80 px-6 py-2 max-w-[80%] text-center italic text-sm">
                {shot.voiceoverScript}
              </div>
            )}
            <BrandWatermarkOverlay settings={brandWatermark} enabled={watermarkOn} />
          </div>
        ) : null}
      </div>

      <div className="timeline-strip p-4 rounded-3xl flex gap-2 overflow-x-auto">
        {shots.map((row, idx) => (
          <button
            key={row.id}
            type="button"
            onClick={() => onSelectShot(idx)}
            className={`timeline-shot min-w-[160px] p-3 rounded-xl text-xs text-left ${
              idx === currentShotIndex ? 'ring ring-[var(--gold)]' : ''
            }`}
          >
            <div>
              SHOT {row.number} • {row.duration}s
              {row.videoUrl ? ' · CLIP' : row.imageUrl ? ' · STILL' : ''}
            </div>
            <div className="line-clamp-2 text-white/70 mt-1">{row.description}</div>
            {row.voiceoverScript && <div className="text-[10px] text-[var(--violet)] mt-1">VO</div>}
          </button>
        ))}
      </div>
    </div>
  );
}
