'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { EditorAspectRatio, GradePreset, NormalizedBBox } from '@/lib/editor/types';

export type CompareMode = 'split' | 'side' | 'hold';

type LivePreview = {
  gradePreset?: GradePreset | string;
  relight?: string;
  cameraMove?: string;
  aspectRatio?: EditorAspectRatio;
  titleText?: string;
  titleColor?: string;
};

type Props = {
  originalUrl: string;
  editedUrl?: string | null;
  compareMode: CompareMode;
  onCompareMode: (mode: CompareMode) => void;
  regionSelect: boolean;
  onRegion: (bbox: NormalizedBBox, maskDataUrl: string) => void;
  livePreview?: LivePreview;
  posterUrl?: string;
  /** Show Split / Side-by-Side / Hold Original toggles (only once an edit exists). */
  showCompareControls?: boolean;
};

function cssFilter(preview?: LivePreview): string {
  const parts: string[] = [];
  if (preview?.gradePreset === 'noir') parts.push('grayscale(1) contrast(1.25)');
  else if (preview?.gradePreset === 'teal_orange') parts.push('contrast(1.08) saturate(1.15) hue-rotate(-8deg)');
  else if (preview?.gradePreset === 'warm_film') parts.push('sepia(0.25) saturate(1.1) brightness(1.04)');
  else if (preview?.gradePreset === 'spring_daylight') parts.push('brightness(1.05) saturate(1.12)');
  else if (preview?.gradePreset === 'muted_drama') parts.push('saturate(0.75) contrast(1.1)');
  if (preview?.relight === 'cool_night') parts.push('brightness(0.92) hue-rotate(18deg)');
  if (preview?.relight === 'warm_golden') parts.push('sepia(0.2) brightness(1.06)');
  if (preview?.relight === 'bright_lift') parts.push('brightness(1.12)');
  if (preview?.cameraMove === 'push_in') parts.push('none');
  return parts.filter((part) => part !== 'none').join(' ') || 'none';
}

export default function CompareVideoPlayer({
  originalUrl,
  editedUrl,
  compareMode,
  onCompareMode,
  regionSelect,
  onRegion,
  livePreview,
  posterUrl,
  showCompareControls = true,
}: Props) {
  const originalRef = useRef<HTMLVideoElement>(null);
  const editedRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(50);
  const [holding, setHolding] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const drawing = useRef(false);
  const startPt = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const a = originalRef.current;
    const b = editedRef.current;
    if (!a) return;
    const sync = () => {
      if (b && Math.abs(b.currentTime - a.currentTime) > 0.08) b.currentTime = a.currentTime;
    };
    if (b) {
      b.currentTime = a.currentTime || 0;
    }
    const playBoth = () => {
      setPlaying(true);
      void b?.play().catch(() => undefined);
    };
    const pauseBoth = () => {
      setPlaying(false);
      b?.pause();
    };
    const onTime = () => {
      sync();
      setCurrentTime(a.currentTime);
      setDuration(a.duration || 0);
    };
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('loadedmetadata', onTime);
    a.addEventListener('play', playBoth);
    a.addEventListener('pause', pauseBoth);
    return () => {
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('loadedmetadata', onTime);
      a.removeEventListener('play', playBoth);
      a.removeEventListener('pause', pauseBoth);
    };
  }, [originalUrl, editedUrl]);

  function pointerPos(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  }

  function finishRegion(end: { x: number; y: number }) {
    const start = startPt.current;
    const canvas = canvasRef.current;
    if (!start || !canvas) return;
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);
    if (w < 0.02 || h < 0.02) {
      // Single-point tap: drop a small target box centered on the tap.
      const size = 0.16;
      const cx = Math.min(1 - size / 2, Math.max(size / 2, end.x));
      const cy = Math.min(1 - size / 2, Math.max(size / 2, end.y));
      markRegion(cx - size / 2, cy - size / 2, size, size, canvas);
      return;
    }
    markRegion(x, y, w, h, canvas);
  }

  function markRegion(x: number, y: number, w: number, h: number, canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(232,208,160,0.28)';
      ctx.strokeStyle = '#e8d0a0';
      ctx.lineWidth = 2;
      ctx.fillRect(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height);
      ctx.strokeRect(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height);
    }
    onRegion({ x, y, w, h }, canvas.toDataURL('image/png'));
  }

  const showEdited = Boolean(editedUrl) && !holding;
  const frameClass =
    livePreview?.aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[70vh]'
      : livePreview?.aspectRatio === '2.35:1'
        ? 'aspect-[2.35/1]'
        : 'aspect-video';

  return (
    <div className="space-y-3">
      {showCompareControls && (
      <div className="flex flex-wrap gap-2">
        {([
          ['split', 'Split Slider'],
          ['side', 'Side-by-Side'],
          ['hold', 'Hold Original'],
        ] as Array<[CompareMode, string]>).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => onCompareMode(mode)}
            className={`rounded-full px-3 py-1.5 text-xs uppercase tracking-widest ${
              compareMode === mode ? 'bg-[var(--gold)] text-black' : 'btn-outline'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      )}

      <div
        ref={stageRef}
        className={`relative mx-auto w-full overflow-hidden rounded-3xl border border-white/10 bg-black ${frameClass}`}
      >
        {compareMode === 'side' ? (
          <div className="grid h-full grid-cols-2">
            <video ref={originalRef} src={originalUrl} poster={posterUrl} controls playsInline preload="auto" className="h-full w-full object-cover" />
            <video
              ref={editedRef}
              src={editedUrl || originalUrl}
              poster={posterUrl}
              playsInline
              muted
              preload="auto"
              className="h-full w-full object-cover"
              style={{ filter: cssFilter(livePreview) }}
            />
          </div>
        ) : (
          <>
            <video
              ref={originalRef}
              src={originalUrl}
              poster={posterUrl}
              playsInline
              preload="auto"
              className="absolute inset-0 h-full w-full object-cover"
              style={{ filter: showEdited ? undefined : cssFilter(livePreview) }}
            />
            {editedUrl && (
              <video
                ref={editedRef}
                src={editedUrl}
                playsInline
                muted
                preload="auto"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                style={{
                  clipPath: compareMode === 'split' ? `inset(0 0 0 ${split}%)` : holding ? 'inset(0 100% 0 0)' : undefined,
                  opacity: compareMode === 'hold' && holding ? 0 : 1,
                  filter: cssFilter(livePreview),
                  transform: livePreview?.cameraMove === 'push_in' ? 'scale(1.08)' : undefined,
                }}
              />
            )}
            {compareMode === 'split' && editedUrl && (
              <div className="absolute inset-y-0 z-10" style={{ left: `${split}%` }}>
                <div className="h-full w-0.5 bg-[var(--gold)]" />
                <input
                  type="range"
                  min={2}
                  max={98}
                  value={split}
                  aria-label="Split compare slider"
                  onChange={(event) => setSplit(Number(event.target.value))}
                  className="absolute top-1/2 h-8 w-40 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize opacity-0"
                />
                <div className="absolute top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--gold)] bg-black/70" />
              </div>
            )}
          </>
        )}

        {livePreview?.aspectRatio === '2.35:1' && (
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_12%_0_#000,inset_0_-12%_0_#000]" />
        )}
        {livePreview?.titleText && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className="rounded-xl bg-black/45 px-5 py-2 font-display text-2xl tracking-wide"
              style={{ color: livePreview.titleColor || '#e8d0a0' }}
            >
              {livePreview.titleText}
            </div>
          </div>
        )}

        {regionSelect && (
          <canvas
            ref={canvasRef}
            width={640}
            height={360}
            className="absolute inset-0 z-20 h-full w-full cursor-crosshair"
            onPointerDown={(event) => {
              drawing.current = true;
              startPt.current = pointerPos(event);
              (event.target as HTMLCanvasElement).setPointerCapture(event.pointerId);
            }}
            onPointerUp={(event) => {
              if (!drawing.current) return;
              drawing.current = false;
              finishRegion(pointerPos(event));
            }}
          />
        )}
      </div>

      {compareMode !== 'side' && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="btn-outline rounded-full px-3 py-1.5 text-xs"
            onClick={() => {
              const video = originalRef.current;
              if (!video) return;
              if (video.paused) void video.play().catch(() => undefined);
              else video.pause();
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.04}
            value={currentTime}
            aria-label="Editor playhead"
            className="w-full"
            onChange={(event) => {
              const next = Number(event.target.value);
              if (originalRef.current) originalRef.current.currentTime = next;
              if (editedRef.current) editedRef.current.currentTime = next;
              setCurrentTime(next);
            }}
          />
          <span className="font-mono text-[11px] text-white/50">
            {currentTime.toFixed(1)}s
          </span>
        </div>
      )}

      {compareMode === 'hold' && (
        <button
          type="button"
          className="btn-outline w-full rounded-full py-2 text-sm"
          onPointerDown={() => setHolding(true)}
          onPointerUp={() => setHolding(false)}
          onPointerLeave={() => setHolding(false)}
        >
          Hold to view Original
        </button>
      )}
      <div className="flex justify-between text-[11px] uppercase tracking-widest text-white/40">
        <span>Original</span>
        <span>{editedUrl ? 'Edited' : 'Live preview'}</span>
      </div>
    </div>
  );
}
