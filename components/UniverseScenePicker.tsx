'use client';

import React, { useEffect, useState } from 'react';
import { readSession } from '@/lib/session';

export type UniverseAssetPick = {
  kind: 'character' | 'location' | 'prop';
  id: string;
  name: string;
  description: string;
  imageUrl?: string;
};

type UniverseSummaryItem = {
  id: string;
  title: string;
  counts?: { characters?: number; locations?: number; props?: number };
};

type UniverseFullPayload = {
  id: string;
  title: string;
  assets?: Array<{ id: string; category: string; name: string; summary?: string; description?: string; visualAnchor?: { imageUrl?: string | null } }>;
  characters?: Array<{ id: string; name: string; description?: string; visualAnchor?: { imageUrl?: string } }>;
  locations?: Array<{ id: string; name: string; description?: string; visualAnchor?: { imageUrl?: string } }>;
  props?: Array<{ id: string; name: string; description?: string; visualAnchor?: { imageUrl?: string } }>;
};

export default function UniverseScenePicker({
  onSelectAssets,
  onClose,
}: {
  onSelectAssets: (assets: UniverseAssetPick[]) => void;
  onClose: () => void;
}) {
  const [universes, setUniverses] = useState<UniverseSummaryItem[]>([]);
  const [selectedUniverseId, setSelectedUniverseId] = useState<string>('');
  const [detail, setDetail] = useState<UniverseFullPayload | null>(null);
  const [picked, setPicked] = useState<Record<string, UniverseAssetPick>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadList() {
      setLoading(true);
      setError(null);
      try {
        const token = readSession().token;
        const res = await fetch('/api/universes', {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) {
          throw new Error(res.status === 401 ? 'Sign in to load your saved Universe library.' : 'Could not load saved Universes.');
        }
        const data = await res.json();
        const list: UniverseSummaryItem[] = Array.isArray(data.universes) ? data.universes : [];
        if (!active) return;
        setUniverses(list);
        if (list[0]?.id) setSelectedUniverseId(list[0].id);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Could not load Universes.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadList();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedUniverseId) {
      setDetail(null);
      return;
    }
    let active = true;
    async function loadDetail() {
      try {
        const token = readSession().token;
        const res = await fetch(`/api/universes/${encodeURIComponent(selectedUniverseId)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) return;
        const data = await res.json();
        if (active && data.universe) setDetail(data.universe);
      } catch {
        // ignore transient detail fetch errors
      }
    }
    void loadDetail();
    return () => {
      active = false;
    };
  }, [selectedUniverseId]);

  function toggle(asset: UniverseAssetPick) {
    const key = `${asset.kind}:${asset.id}`;
    setPicked((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = asset;
      return next;
    });
  }

  const flatAssets: UniverseAssetPick[] = (detail?.assets || [])
    .filter((a) => a.category === 'character' || a.category === 'location' || a.category === 'prop')
    .map((a) => ({
      kind: a.category as 'character' | 'location' | 'prop',
      id: a.id,
      name: a.name,
      description: a.summary || a.description || '',
      imageUrl: a.visualAnchor?.imageUrl || undefined,
    }));
  const allAssets: UniverseAssetPick[] = flatAssets.length
    ? flatAssets
    : [
        ...(detail?.locations || []).map((l) => ({
          kind: 'location' as const,
          id: l.id,
          name: l.name,
          description: l.description || '',
          imageUrl: l.visualAnchor?.imageUrl,
        })),
        ...(detail?.characters || []).map((c) => ({
          kind: 'character' as const,
          id: c.id,
          name: c.name,
          description: c.description || '',
          imageUrl: c.visualAnchor?.imageUrl,
        })),
        ...(detail?.props || []).map((p) => ({
          kind: 'prop' as const,
          id: p.id,
          name: p.name,
          description: p.description || '',
          imageUrl: p.visualAnchor?.imageUrl,
        })),
      ];

  const pickedList = Object.values(picked);

  return (
    <div className="mt-3 rounded-2xl border border-[var(--gold)]/30 bg-[#120f1a] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] uppercase tracking-widest text-[var(--gold)]">Pull from Universe</div>
          <p className="text-xs text-white/55">
            Attach saved characters, towns/environments, and special props directly to this scene.
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn-outline rounded-full px-3 py-1 text-xs">
          Close
        </button>
      </div>

      {loading && <p className="mt-3 text-xs text-white/50">Loading your saved Universe assets…</p>}
      {!loading && error && <p className="mt-3 text-xs text-amber-300/85">{error}</p>}
      {!loading && !error && universes.length === 0 && (
        <p className="mt-3 text-xs text-white/55">
          No saved Universes yet. Create one in Director&apos;s Lab (`/lab`) and every character, town, and prop will appear here automatically on every login.
        </p>
      )}

      {!loading && !error && universes.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={selectedUniverseId}
              onChange={(e) => {
                setSelectedUniverseId(e.target.value);
                setPicked({});
              }}
              className="director-input rounded-xl px-3 py-1.5 text-xs"
            >
              {universes.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.title}
                </option>
              ))}
            </select>
            {allAssets.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next: Record<string, UniverseAssetPick> = {};
                  for (const a of allAssets) next[`${a.kind}:${a.id}`] = a;
                  setPicked(next);
                }}
                className="btn-outline rounded-full px-3 py-1 text-xs"
              >
                Select all ({allAssets.length})
              </button>
            )}
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {allAssets.map((asset) => {
              const key = `${asset.kind}:${asset.id}`;
              const active = Boolean(picked[key]);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggle(asset)}
                  className={`rounded-xl border p-2.5 text-left transition ${
                    active ? 'border-[var(--gold)] bg-[var(--gold)]/10' : 'border-white/10 bg-black/30 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-[var(--gold)]">
                      {asset.kind === 'location' ? 'Environment / Town' : asset.kind === 'prop' ? 'Special Item' : 'Character'}
                    </span>
                    <span className="text-[10px] text-white/50">{active ? 'Selected' : '+ Pick'}</span>
                  </div>
                  <div className="mt-1 truncate text-xs font-medium text-white">{asset.name}</div>
                  {asset.description && <div className="mt-0.5 line-clamp-2 text-[11px] text-white/55">{asset.description}</div>}
                </button>
              );
            })}
          </div>

          {allAssets.length > 0 && (
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={pickedList.length === 0}
                onClick={() => {
                  onSelectAssets(pickedList);
                  onClose();
                }}
                className="btn-gold rounded-full px-4 py-1.5 text-xs text-black disabled:opacity-40"
              >
                Attach {pickedList.length || ''} to scene
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
