'use client';

import React, { useState } from 'react';
import type { AssetPlate, AssetPlateKind, Project } from '@/lib/types';

const KINDS: { value: AssetPlateKind; label: string }[] = [
  { value: 'cast', label: 'Cast plate' },
  { value: 'wardrobe', label: 'Wardrobe state' },
  { value: 'set', label: 'Set plate' },
  { value: 'detail', label: 'Detail sheet' },
  { value: 'hand-drawn', label: 'Hand-drawn upload' },
  { value: 'style', label: 'Style plate' },
];

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export default function ContinuityLockPanel({
  project,
  token,
  onChange,
}: {
  project: Project;
  token: string | null;
  onChange: (next: Project) => void;
}) {
  const rig = project.assetRig || { enabled: true, plates: [] };
  const plates = rig.plates || [];
  const [kind, setKind] = useState<AssetPlateKind>('cast');
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  function commit(nextPlates: AssetPlate[], extra?: Partial<typeof rig>) {
    onChange({
      ...project,
      assetRig: {
        ...rig,
        enabled: extra?.enabled ?? rig.enabled ?? true,
        lastFrameUrl: extra?.lastFrameUrl ?? rig.lastFrameUrl,
        plates: nextPlates.slice(0, 14),
      },
    });
  }

  async function uploadPlate(file: File) {
    if (!token) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('kind', 'plates');
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      setUrl(data.url);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <div className="marquee-kicker mb-2">Continuity Lock</div>
        <h2 className="font-display text-4xl tracking-tight">Multi-Plate Asset Rig</h2>
        <p className="mt-2 max-w-2xl text-white/65">
          Your cast, locked across every scene. Lock up to 14 reference images for Grok Imagine Video 1.5.
          Cast, wardrobe, sets, detail sheets, and hand-drawn plates travel with every shot.
          Drafts without locks can use Grok Imagine Video 1.5 Lite.
        </p>
      </div>

      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={rig.enabled !== false}
          onChange={(e) => commit(plates, { enabled: e.target.checked })}
        />
        Continuity Lock enabled for this production
      </label>

      <div className="director-card rounded-3xl p-5 space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <select value={kind} onChange={(e) => setKind(e.target.value as AssetPlateKind)} className="director-input rounded-xl px-3 py-2">
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Plate label" className="director-input rounded-xl px-3 py-2" />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https:// image URL" className="director-input rounded-xl px-3 py-2" />
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="btn-outline cursor-pointer rounded-full px-4 py-2 text-sm">
            {busy ? 'Uploading…' : 'Upload plate'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadPlate(file);
              }}
            />
          </label>
          <button
            type="button"
            className="btn-gold rounded-full px-4 py-2 text-sm"
            onClick={() => {
              if (!label.trim()) return;
              const imageUrl = url.trim();
              if (imageUrl && !/^https?:\/\//i.test(imageUrl) && !imageUrl.startsWith('/')) return;
              commit([...plates, { id: uid(), kind, label: label.trim(), imageUrl }]);
              setLabel('');
              setUrl('');
            }}
          >
            Add to rig ({plates.length}/14)
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {plates.map((plate, idx) => (
          <div key={plate.id} className="shot-card overflow-hidden rounded-2xl">
            {plate.imageUrl ? (
              <img src={plate.imageUrl} alt={plate.label} className="aspect-video w-full object-cover" />
            ) : (
              <div className="flex aspect-video items-center justify-center bg-black/40 text-xs uppercase tracking-widest text-white/40">
                Slot awaiting plate
              </div>
            )}
            <div className="p-3">
              <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">IMAGE_{idx} · {plate.kind}</div>
              <div className="font-medium">{plate.label}</div>
              <button type="button" className="mt-2 text-xs text-white/50 hover:text-white" onClick={() => commit(plates.filter((p) => p.id !== plate.id))}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {plates.length === 0 && (
          <div className="empty-stage col-span-full rounded-3xl p-8 text-center text-white/50">
            No plates locked yet. Add cast, wardrobe, or set references before the next generate.
          </div>
        )}
      </div>
    </div>
  );
}
