'use client';

import React, { useMemo, useState } from 'react';

/**
 * Standalone Universe Builder card. Not mounted anywhere by default (avoids merge conflicts
 * with app/page.tsx and UserProfile). Calls the native /api/universes endpoints with the
 * caller's bearer token; every action is a dry run with zero render spend.
 */

export type UniverseCardCategory = 'character' | 'location' | 'prop' | 'rule' | 'timeline';

export type UniverseCardAsset = {
  id: string;
  category: UniverseCardCategory;
  name: string;
  summary: string;
  locked: boolean;
  canonicalVersion: number;
  visualAnchor?: { description: string; imageUrl: string | null; placeholder: boolean };
  referenceClips?: Array<{ url: string; note?: string }>;
  constraints?: string[];
  isPocketDimension?: boolean;
};

export type UniverseCardUniverse = {
  id: string;
  title: string;
  sourceType: string;
  assets: UniverseCardAsset[];
  allowTrainingLog: boolean;
};

const TABS: Array<{ id: UniverseCardCategory; label: string }> = [
  { id: 'character', label: 'Characters' },
  { id: 'location', label: 'Locations' },
  { id: 'prop', label: 'Props' },
  { id: 'rule', label: 'Rules' },
  { id: 'timeline', label: 'Timelines' },
];

const ENTRIES: Array<{ id: 'script' | 'premise' | 'freeform'; label: string; placeholder: string }> = [
  { id: 'script', label: 'Script', placeholder: 'Paste a script (plain text, Markdown, or Fountain)…' },
  { id: 'premise', label: 'Premise', placeholder: 'Describe the premise in a few sentences…' },
  { id: 'freeform', label: 'Freeform description', placeholder: 'Describe the world, its people, places, and rules…' },
];

export default function UniverseBuilderCard({
  token,
  initialUniverse = null,
}: {
  token?: string;
  initialUniverse?: UniverseCardUniverse | null;
}) {
  const [entry, setEntry] = useState<'script' | 'premise' | 'freeform'>('script');
  const [title, setTitle] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [refMediaUrl, setRefMediaUrl] = useState('');
  const [refMediaNote, setRefMediaNote] = useState('');
  const [universe, setUniverse] = useState<UniverseCardUniverse | null>(initialUniverse);
  const [tab, setTab] = useState<UniverseCardCategory>('character');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [clipAssetId, setClipAssetId] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [pkg, setPkg] = useState<{ scenes: Array<{ number: number; heading: string }>; bridges: unknown[] } | null>(null);
  const [bible, setBible] = useState<string | null>(null);

  const headers = useMemo(
    () => ({ 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }),
    [token]
  );

  const visible = (universe?.assets || []).filter((a) => a.category === tab);
  const clipTargets = (universe?.assets || []).filter((a) => a.category === 'character' || a.category === 'location');

  async function call(path: string, init: RequestInit) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(path, { ...init, headers });
      const type = res.headers.get('content-type') || '';
      const data = type.includes('application/json') ? await res.json() : { text: await res.text() };
      if (!res.ok) {
        setMessage(typeof data.error === 'string' ? data.error : 'Request failed');
        return null;
      }
      return data;
    } catch {
      setMessage('Network error');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    const data = await call('/api/universes', { method: 'POST', body: JSON.stringify({ title, sourceType: entry, sourceText }) });
    if (data?.universe) setUniverse(data.universe);
  }

  async function patch(body: Record<string, unknown>) {
    if (!universe) return null;
    const data = await call('/api/universes/' + universe.id, { method: 'PATCH', body: JSON.stringify(body) });
    if (data?.universe) setUniverse(data.universe);
    return data;
  }

  async function exportBible(format: 'json' | 'markdown') {
    if (!universe) return;
    const data = await call('/api/universes/' + universe.id + '?export=bible&format=' + format, { method: 'GET' });
    if (!data) return;
    setBible(format === 'json' ? JSON.stringify(data.bible, null, 2) : String(data.text || ''));
  }

  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4 text-white" aria-label="Universe Builder">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Universe Builder</h2>
          <p className="text-xs text-white/60">
            Build and lock a private world. Locked assets become the canonical reference for every new scene. Runs natively — no outside AI required.
          </p>
        </div>
        <span className="rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/60">Dry run · 0 credits</span>
      </div>

      {!universe && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Universe entry">
            {ENTRIES.map((e) => (
              <button
                key={e.id}
                type="button"
                role="tab"
                aria-selected={entry === e.id}
                onClick={() => setEntry(e.id)}
                className={'rounded-lg border px-3 py-1 text-xs ' + (entry === e.id ? 'border-white/60 bg-white/10' : 'border-white/15 text-white/60')}
              >
                {e.label}
              </button>
            ))}
          </div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Universe title (optional)"
            className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm"
          />
          <div className="grid gap-2 sm:grid-cols-2">
          <input
            value={refMediaUrl}
            onChange={(e) => setRefMediaUrl(e.target.value)}
            placeholder="Optional reference image or video URL (https://…)"
            className="director-input w-full rounded-xl px-3 py-2 text-xs"
          />
          <input
            value={refMediaNote}
            onChange={(e) => setRefMediaNote(e.target.value)}
            placeholder="Reference note (e.g. lead character face, downtown skyline)"
            className="director-input w-full rounded-xl px-3 py-2 text-xs"
          />
        </div>
        <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder={ENTRIES.find((e) => e.id === entry)?.placeholder}
            rows={6}
            className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm"
          />
          <button type="button" disabled={busy || !sourceText.trim()} onClick={create} className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-40">
            Build universe
          </button>
        </div>
      )}

      {universe && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-medium">{universe.title}</h3>
            <span className="text-xs text-white/50">
              {universe.assets.filter((a) => a.locked).length} locked · {universe.assets.length} assets · Private
            </span>
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Asset categories">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={'rounded-lg border px-3 py-1 text-xs ' + (tab === t.id ? 'border-white/60 bg-white/10' : 'border-white/15 text-white/60')}
              >
                {t.label} ({universe.assets.filter((a) => a.category === t.id).length})
              </button>
            ))}
          </div>

          <ul className="space-y-2">
            {visible.map((a) => (
              <li
                key={a.id}
                className={'rounded-xl border p-3 ' + (a.locked ? 'border-emerald-400/50 bg-emerald-400/5' : 'border-dashed border-white/20 bg-white/[0.02]')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-medium">{a.name}</span>
                    {a.isPocketDimension && <span className="ml-2 text-[11px] text-white/50">Pocket dimension</span>}
                    <span
                      className={'ml-2 rounded-full px-2 py-0.5 text-[11px] ' + (a.locked ? 'bg-emerald-400/20 text-emerald-200' : 'bg-white/10 text-white/60')}
                    >
                      {a.locked ? 'Locked (Canonical v' + a.canonicalVersion + ')' : 'Draft (Unlocked)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => patch({ action: 'set_lock', assetId: a.id, locked: !a.locked })}
                    className="rounded-lg border border-white/20 px-2 py-1 text-xs"
                  >
                    {a.locked ? 'Unlock' : 'Lock as canonical'}
                  </button>
                </div>
                {a.summary && <p className="mt-1 text-xs text-white/60">{a.summary}</p>}
                {a.visualAnchor && <p className="mt-1 text-[11px] text-white/40">Visual anchor: {a.visualAnchor.description}</p>}
                {!!a.referenceClips?.length && (
                  <p className="mt-1 text-[11px] text-white/40">{a.referenceClips.length} reference clip{a.referenceClips.length === 1 ? '' : 's'}</p>
                )}
              </li>
            ))}
            {!visible.length && <li className="text-xs text-white/40">No assets in this category yet.</li>}
          </ul>

          <form
            className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = await patch({ action: 'add_asset', category: tab, name: newName, summary: newSummary });
              if (data) {
                setNewName('');
                setNewSummary('');
              }
            }}
          >
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={'New ' + tab + ' name'} className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm" />
            <input value={newSummary} onChange={(e) => setNewSummary(e.target.value)} placeholder="Summary" className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm" />
            <button type="submit" disabled={busy || !newName.trim()} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm disabled:opacity-40">
              Add Asset
            </button>
          </form>

          <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
            <select value={clipAssetId} onChange={(e) => setClipAssetId(e.target.value)} className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm">
              <option value="">Character or location…</option>
              {clipTargets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <input value={clipUrl} onChange={(e) => setClipUrl(e.target.value)} placeholder="https:// clip URL to promote" className="rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm" />
            <button
              type="button"
              disabled={busy || !clipAssetId || !clipUrl.trim()}
              onClick={async () => {
                const data = await patch({ action: 'promote_clip', assetId: clipAssetId, url: clipUrl.trim() });
                if (data) setClipUrl('');
              }}
              className="rounded-lg border border-white/30 px-3 py-1.5 text-sm disabled:opacity-40"
            >
              Promote Clip to Reference
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const data = await patch({ action: 'produce_package' });
                if (data?.package) setPkg(data.package);
              }}
              className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-40"
            >
              Produce Episode Package (dry run)
            </button>
            <button type="button" disabled={busy} onClick={() => patch({ action: 'save_to_lab' })} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm">
              Save to Private Season
            </button>
            <button type="button" disabled={busy} onClick={() => exportBible('markdown')} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm">
              Export Bible
            </button>
            <button type="button" disabled={busy} onClick={() => exportBible('json')} className="rounded-lg border border-white/30 px-3 py-1.5 text-sm">
              Export Bible (JSON)
            </button>
          </div>

          {pkg && (
            <div className="rounded-xl border border-white/10 p-3 text-xs text-white/70">
              <p className="font-medium text-white/85">Episode package (dry run): {pkg.scenes.length} scenes, {pkg.bridges.length} bridge cues</p>
              <ul className="mt-1 list-disc pl-4">
                {pkg.scenes.map((s) => (
                  <li key={s.number}>{s.heading}</li>
                ))}
              </ul>
            </div>
          )}
          {bible && <pre className="max-h-64 overflow-auto rounded-xl border border-white/10 p-3 text-[11px] text-white/70">{bible}</pre>}

          <label className="flex items-start gap-2 text-xs text-white/60">
            <input
              type="checkbox"
              checked={universe.allowTrainingLog === true}
              disabled={busy}
              onChange={(e) => patch({ action: 'set_consent', allowTrainingLog: e.target.checked })}
            />
            <span>Optional: allow structured Universe Builder actions to be logged to help improve our own agents. Off by default.</span>
          </label>
        </div>
      )}

      {message && <p className="mt-3 text-xs text-rose-300">{message}</p>}
    </section>
  );
}
