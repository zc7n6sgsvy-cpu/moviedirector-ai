'use client';

import React, { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Project } from '@/lib/types';
import {
  BRAND_FUSION_EDIT_REF_CAP,
  BRAND_FUSION_VIDEO_REF_CAP,
  collectCombinedReferenceAssets,
  collectCombinedReferenceImageUrls,
  emptyBrandFusion,
  normalizeBrandFusion,
  removeBrandFusionAsset,
  validateBrandFusionUpload,
  type BrandFusionBrand,
  type BrandFusionSettings,
  type BrandFusionSide,
} from '@/lib/brand-fusion';

type Props = {
  project: Project;
  token?: string | null;
  onUpdate: (updater: (p: Project) => Project) => void;
  onAuthRequired?: () => void;
  /** brand-fusion projects show the dual cards open; commercial starts collapsed */
  prominent?: boolean;
};

function BrandCard({
  side,
  brand,
  busy,
  onName,
  onNotes,
  onPick,
  onDropFiles,
  onRemove,
}: {
  side: BrandFusionSide;
  brand: BrandFusionBrand;
  busy: boolean;
  onName: (name: string) => void;
  onNotes: (notes: string) => void;
  onPick: () => void;
  onDropFiles: (files: FileList | File[]) => void;
  onRemove: (url: string) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const title = side === 'A' ? 'Brand A' : 'Brand B';
  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 ${
        dragOver ? 'border-[var(--gold)] bg-[var(--gold)]/10' : 'border-white/10 bg-black/30'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) onDropFiles(e.dataTransfer.files);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] tracking-[2px] uppercase text-[var(--gold)]">{title}</div>
        <div className="text-[10px] text-white/40">{brand.assets.length} plate{brand.assets.length === 1 ? '' : 's'}</div>
      </div>
      <input
        className="lab-input"
        value={brand.name}
        onChange={(e) => onName(e.target.value)}
        placeholder={`${title} name`}
      />
      <button
        type="button"
        disabled={busy}
        onClick={onPick}
        className="w-full rounded-xl border border-dashed border-white/20 px-3 py-6 text-xs text-white/60 hover:border-[var(--gold)]/50 hover:text-white/80 disabled:opacity-50"
      >
        Drop PNG / WebP / JPEG plates here, or click to upload
        <span className="mt-1 block text-[10px] text-white/35">Up to 5MB each · logos, products, campaign stills</span>
      </button>
      {brand.assets.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {brand.assets.map((asset) => (
            <div key={asset.url} className="relative overflow-hidden rounded-xl border border-white/10 bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={asset.url} alt={asset.label || title} className="h-20 w-full object-cover" />
              <button
                type="button"
                className="absolute right-1 top-1 rounded-full bg-black/70 px-1.5 text-[10px] text-white"
                onClick={() => onRemove(asset.url)}
              >
                Remove
              </button>
              {asset.label && (
                <div className="truncate px-1.5 py-1 text-[10px] text-white/55">{asset.label}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <textarea
        className="lab-input min-h-[64px]"
        value={brand.notes || ''}
        onChange={(e) => onNotes(e.target.value)}
        placeholder={`${title} visual notes — palette, materials, what must stay readable`}
      />
    </div>
  );
}

export default function BrandFusionUploader({
  project,
  token,
  onUpdate,
  onAuthRequired,
  prominent = project.type === 'brand-fusion',
}: Props) {
  const settings = useMemo(
    () => normalizeBrandFusion(project.brandFusion || emptyBrandFusion()),
    [project.brandFusion]
  );
  const combined = useMemo(() => collectCombinedReferenceAssets(settings), [settings]);
  const frameRefs = useMemo(
    () => collectCombinedReferenceImageUrls(settings, BRAND_FUSION_EDIT_REF_CAP),
    [settings]
  );
  const videoRefs = useMemo(
    () => collectCombinedReferenceImageUrls(settings, BRAND_FUSION_VIDEO_REF_CAP),
    [settings]
  );
  const [open, setOpen] = useState(prominent);
  const [busySide, setBusySide] = useState<BrandFusionSide | null>(null);
  const fileA = useRef<HTMLInputElement | null>(null);
  const fileB = useRef<HTMLInputElement | null>(null);

  function patchFusion(next: BrandFusionSettings) {
    onUpdate((p) => ({ ...p, brandFusion: normalizeBrandFusion(next) }));
  }

  function patchBrand(side: BrandFusionSide, patch: Partial<BrandFusionBrand>) {
    const key = side === 'A' ? 'brandA' : 'brandB';
    patchFusion({
      ...settings,
      [key]: { ...settings[key], ...patch },
    });
  }

  async function uploadFiles(side: BrandFusionSide, files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    if (!token) {
      onAuthRequired?.();
      toast.error('Sign in to upload Brand A / Brand B plates');
      return;
    }
    setBusySide(side);
    try {
      for (const file of list) {
        const valid = validateBrandFusionUpload({ type: file.type, size: file.size, name: file.name });
        if (!valid.ok) {
          toast.error(valid.error);
          continue;
        }
        const form = new FormData();
        form.set('file', file);
        form.set('brand', side);
        form.set('projectId', project.id);
        form.set('label', file.name.replace(/\.[^.]+$/, '').slice(0, 80));
        const res = await fetch('/api/projects/brand-fusion/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Brand plate upload failed');
        }
        if (data.brandFusion) {
          patchFusion(normalizeBrandFusion(data.brandFusion));
        } else if (typeof data.url === 'string') {
          const key = side === 'A' ? 'brandA' : 'brandB';
          patchFusion({
            ...settings,
            [key]: {
              ...settings[key],
              assets: [...settings[key].assets, { url: data.url, label: file.name }],
            },
          });
        }
      }
      toast.success(`Brand ${side} plate${list.length > 1 ? 's' : ''} saved`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Brand plate upload failed');
    } finally {
      setBusySide(null);
    }
  }

  const body = (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <BrandCard
          side="A"
          brand={settings.brandA}
          busy={busySide === 'A'}
          onName={(name) => patchBrand('A', { name })}
          onNotes={(notes) => patchBrand('A', { notes })}
          onPick={() => fileA.current?.click()}
          onDropFiles={(files) => void uploadFiles('A', files)}
          onRemove={(url) => patchFusion(removeBrandFusionAsset(settings, 'A', url))}
        />
        <BrandCard
          side="B"
          brand={settings.brandB}
          busy={busySide === 'B'}
          onName={(name) => patchBrand('B', { name })}
          onNotes={(notes) => patchBrand('B', { notes })}
          onPick={() => fileB.current?.click()}
          onDropFiles={(files) => void uploadFiles('B', files)}
          onRemove={(url) => patchFusion(removeBrandFusionAsset(settings, 'B', url))}
        />
      </div>
      <input
        ref={fileA}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void uploadFiles('A', e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileB}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void uploadFiles('B', e.target.files);
          e.target.value = '';
        }}
      />
      <label className="block space-y-1">
        <span className="text-[10px] uppercase tracking-[2px] text-white/40">Fusion direction</span>
        <textarea
          className="lab-input min-h-[64px]"
          value={settings.fusionStyle || ''}
          onChange={(e) => patchFusion({ ...settings, fusionStyle: e.target.value })}
          placeholder="How should the two visual languages collide? Palette, materials, camera, taboo mixes…"
        />
      </label>
      <div className="rounded-2xl border border-[var(--gold)]/25 bg-[var(--gold)]/5 p-4">
        <div className="text-[10px] tracking-[2px] uppercase text-[var(--gold)] mb-2">Combined Reference Strip</div>
        <p className="text-xs text-white/50 mb-3">
          These plates pass into frame generation (up to {BRAND_FUSION_EDIT_REF_CAP} edit refs) and video compositing
          (up to {BRAND_FUSION_VIDEO_REF_CAP} refs). Order alternates Brand A, Brand B.
        </p>
        {combined.length === 0 ? (
          <div className="text-xs text-white/40">Upload plates on both sides to lock the fusion pack.</div>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {combined.map((asset, idx) => {
              const inFrame = frameRefs.includes(asset.url);
              const inVideo = videoRefs.includes(asset.url);
              return (
                <div key={asset.url} className="w-24 shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={asset.url}
                    alt={asset.label || `Fusion ref ${idx + 1}`}
                    className="h-16 w-24 rounded-lg object-cover border border-white/10"
                  />
                  <div className="mt-1 truncate text-[10px] text-white/55">{asset.label || `Ref ${idx + 1}`}</div>
                  <div className="text-[9px] uppercase tracking-wide text-white/35">
                    {inFrame ? 'Frame' : 'Hold'} · {inVideo ? 'Video' : 'Hold'}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (!prominent) {
    return (
      <div id="brand-fusion-uploader" className="director-card mb-8 rounded-3xl p-5">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-3 text-left"
          onClick={() => setOpen((prev) => !prev)}
        >
          <div>
            <div className="text-[10px] tracking-[2px] uppercase text-[var(--gold)]">Optional dual-brand fusion</div>
            <div className="font-display text-2xl tracking-tight">Brand A + Brand B plates</div>
            <p className="text-xs text-white/45 mt-1">
              Load both brand packs when this commercial needs two visual languages on screen.
            </p>
          </div>
          <span className="text-xs text-white/50">{open ? 'Hide' : 'Expand'}</span>
        </button>
        {open && <div className="mt-4">{body}</div>}
      </div>
    );
  }

  return (
    <div id="brand-fusion-uploader" className="director-card mb-8 rounded-3xl p-5 md:p-6">
      <div className="mb-4">
        <div className="text-[10px] tracking-[3px] uppercase text-[var(--gold)]">Brand Fusion · dual visual lock</div>
        <div className="font-display text-3xl tracking-tight">Brand A + Brand B</div>
        <p className="text-sm text-white/50 mt-1 max-w-2xl">
          Upload both brand packs. Frame generation and video compositing read the Combined Reference Strip so the two
          worlds actually fuse on screen.
        </p>
      </div>
      {body}
    </div>
  );
}
