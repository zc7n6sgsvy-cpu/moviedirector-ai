'use client';

import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  BRAND_WATERMARK_POSITIONS,
  DEFAULT_BRAND_WATERMARK,
  normalizeBrandWatermark,
  type BrandWatermarkPosition,
  type BrandWatermarkSettings,
} from '@/lib/brand-watermark';

type BrandWatermarkCardProps = {
  token: string;
  initial?: BrandWatermarkSettings | null;
  onChange?: (next: BrandWatermarkSettings) => void;
};

const CORNER_LABELS: Record<BrandWatermarkPosition, string> = {
  'top-left': 'Top left',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-right': 'Bottom right',
};

export default function BrandWatermarkCard({ token, initial, onChange }: BrandWatermarkCardProps) {
  const [settings, setSettings] = useState<BrandWatermarkSettings>(normalizeBrandWatermark(initial || DEFAULT_BRAND_WATERMARK));
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSettings(normalizeBrandWatermark(initial || DEFAULT_BRAND_WATERMARK));
  }, [initial]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.fillStyle = '#07060a';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(212,175,95,0.28)';
    ctx.strokeRect(18, 18, width - 36, height - 36);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.font = '20px sans-serif';
    ctx.fillText('16:9 episode frame', 32, height / 2);

    if (!settings.imageUrl) return;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const markW = Math.max(24, Math.round(width * settings.scale));
      const markH = Math.round((image.height / Math.max(1, image.width)) * markW);
      const margin = Math.max(16, Math.round(Math.min(width, height) * 0.03));
      const x = settings.position.endsWith('right') ? width - markW - margin : margin;
      const y = settings.position.startsWith('bottom') ? height - markH - margin : margin;
      ctx.save();
      ctx.globalAlpha = settings.enabled ? settings.opacity : 0.22;
      ctx.drawImage(image, x, y, markW, markH);
      ctx.restore();
    };
    image.onerror = () => {
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillText('Watermark preview unavailable', 32, height / 2 + 28);
    };
    image.src = settings.imageUrl;
  }, [settings]);

  async function persist(next: BrandWatermarkSettings) {
    setSettings(next);
    onChange?.(next);
    const res = await fetch('/api/users/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        brandWatermark: {
          enabled: next.enabled,
          position: next.position,
          opacity: next.opacity,
          scale: next.scale,
        },
      }),
    });
    if (!res.ok) {
      toast.error('Could not save Brand Watermark settings');
      return;
    }
    const data = await res.json();
    const saved = normalizeBrandWatermark(data.brandWatermark);
    setSettings(saved);
    onChange?.(saved);
  }

  async function uploadLogo(file: File) {
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/users/me/watermark', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      const saved = normalizeBrandWatermark(data.brandWatermark);
      setSettings(saved);
      onChange?.(saved);
      toast.success('Brand Watermark uploaded');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not upload watermark');
    } finally {
      setBusy(false);
    }
  }

  async function removeLogo() {
    setBusy(true);
    try {
      const res = await fetch('/api/users/me/watermark', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Remove failed');
      const saved = normalizeBrandWatermark(data.brandWatermark);
      setSettings(saved);
      onChange?.(saved);
      toast.success('Brand Watermark removed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove watermark');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-sm text-white/90">Brand Watermark</div>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-white/50">
            Upload a PNG or WebP logo. Transparent PNG is recommended. Full-episode renders stamp this mark unless you turn it off for a clean master.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          disabled={!settings.imageUrl || busy}
          onClick={() => persist({ ...settings, enabled: !settings.enabled })}
          className={`rounded-full px-3 py-1 text-xs uppercase tracking-widest ${
            settings.enabled ? 'bg-[var(--gold)] text-black' : 'border border-white/20 text-white/60'
          } disabled:opacity-40`}
        >
          {settings.enabled ? 'On' : 'Off'}
        </button>
      </div>

      <div className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#07060a]">
        <canvas ref={canvasRef} width={640} height={360} className="h-auto w-full" />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/webp,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadLogo(file);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className="btn-gold rounded-xl px-4 py-2 text-sm text-black disabled:opacity-40"
        >
          {settings.imageUrl ? 'Replace logo' : 'Upload PNG / WebP'}
        </button>
        {settings.imageUrl && (
          <button
            type="button"
            disabled={busy}
            onClick={removeLogo}
            className="btn-outline rounded-xl px-4 py-2 text-sm disabled:opacity-40"
          >
            Remove
          </button>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-white/60">
          Corner
          <select
            value={settings.position}
            onChange={(e) => persist({ ...settings, position: e.target.value as BrandWatermarkPosition })}
            className="director-input mt-1 w-full rounded-xl px-3 py-2 text-sm"
          >
            {BRAND_WATERMARK_POSITIONS.map((position) => (
              <option key={position} value={position}>{CORNER_LABELS[position]}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-white/60">
          Opacity {settings.opacity.toFixed(2)}
          <input
            type="range"
            min={0.15}
            max={1}
            step={0.05}
            value={settings.opacity}
            onChange={(e) => setSettings({ ...settings, opacity: Number(e.target.value) })}
            onMouseUp={(e) => persist({ ...settings, opacity: Number((e.target as HTMLInputElement).value) })}
            onTouchEnd={(e) => persist({ ...settings, opacity: Number((e.target as HTMLInputElement).value) })}
            className="mt-2 w-full"
          />
        </label>
        <label className="text-xs text-white/60 sm:col-span-2">
          Scale {Math.round(settings.scale * 100)}% of frame width
          <input
            type="range"
            min={0.08}
            max={0.3}
            step={0.01}
            value={settings.scale}
            onChange={(e) => setSettings({ ...settings, scale: Number(e.target.value) })}
            onMouseUp={(e) => persist({ ...settings, scale: Number((e.target as HTMLInputElement).value) })}
            onTouchEnd={(e) => persist({ ...settings, scale: Number((e.target as HTMLInputElement).value) })}
            className="mt-2 w-full"
          />
        </label>
      </div>
    </div>
  );
}
