'use client';

import React from 'react';
import { Eye, EyeOff, RotateCcw, Trash2 } from 'lucide-react';
import type { EditLayer, EditorAspectRatio, FinishingState, GradePreset } from '@/lib/editor/types';
import { GRADE_PRESETS } from '@/lib/editor/types';

type Props = {
  open: boolean;
  layers: EditLayer[];
  finishing: FinishingState;
  onClose: () => void;
  onToggle: (layerId: string) => void;
  onVersion: (layerId: string, versionId: string) => void;
  onRemove: (layerId: string) => void;
  onRestore: (layerId: string) => void;
  onFinishing: (patch: Partial<FinishingState>) => void;
};

export default function EditStackDrawer({
  open,
  layers,
  finishing,
  onClose,
  onToggle,
  onVersion,
  onRemove,
  onRestore,
  onFinishing,
}: Props) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex justify-end">
      <button type="button" className="absolute inset-0 bg-black/70" aria-label="Close edit stack" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0c0b10]">
        <div className="flex items-start justify-between border-b border-white/10 px-5 py-4">
          <div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Non-destructive</div>
            <h2 className="font-display text-3xl">Edit Stack</h2>
          </div>
          <button type="button" onClick={onClose} className="btn-outline rounded-full px-3 py-1 text-xs">
            Close
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {layers.length === 0 && <p className="text-sm text-white/50">No edits yet. Plan a change from the prompt bar.</p>}
          {layers.map((layer) => (
            <article
              key={layer.layerId}
              className={`rounded-2xl border p-3 ${layer.removed ? 'border-white/5 opacity-60' : 'border-white/10'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm text-white">{layer.label}</div>
                  <div className="text-[11px] uppercase tracking-widest text-white/40">{layer.operation.replace(/_/g, ' ')}</div>
                </div>
                <div className="flex gap-1">
                  <button type="button" className="btn-ghost rounded-full p-2" onClick={() => onToggle(layer.layerId)} aria-label="Toggle layer">
                    {layer.enabled && !layer.removed ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </button>
                  {layer.removed ? (
                    <button
                      type="button"
                      className="btn-outline inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs"
                      onClick={() => onRestore(layer.layerId)}
                      aria-label="Restore layer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                  ) : (
                    <button type="button" className="btn-ghost rounded-full p-2" onClick={() => onRemove(layer.layerId)} aria-label="Soft remove layer">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {layer.versions.map((version) => (
                  <button
                    key={version.versionId}
                    type="button"
                    onClick={() => onVersion(layer.layerId, version.versionId)}
                    className={`rounded-full px-2 py-0.5 text-[11px] ${
                      layer.activeVersionId === version.versionId ? 'bg-[var(--gold)] text-black' : 'border border-white/15 text-white/70'
                    }`}
                  >
                    {version.label}
                  </button>
                ))}
              </div>
            </article>
          ))}

          <section className="rounded-2xl border border-white/10 p-4">
            <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Finishing Controls</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {(['16:9', '2.35:1', '9:16'] as EditorAspectRatio[]).map((aspect) => (
                <button
                  key={aspect}
                  type="button"
                  onClick={() => onFinishing({ aspectRatio: aspect })}
                  className={`rounded-full px-3 py-1.5 text-xs ${
                    finishing.aspectRatio === aspect ? 'bg-[var(--gold)] text-black' : 'btn-outline'
                  }`}
                >
                  {aspect}
                </button>
              ))}
            </div>
            <label className="mt-3 block text-xs text-white/60">
              Grade preset
              <select
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm text-white"
                value={finishing.gradePreset}
                onChange={(event) => onFinishing({ gradePreset: event.target.value as GradePreset })}
              >
                {GRADE_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-3 flex items-center justify-between text-sm">
              <span>-16 LUFS normalize</span>
              <input
                type="checkbox"
                checked={finishing.normalizeLufs}
                onChange={(event) => onFinishing({ normalizeLufs: event.target.checked })}
              />
            </label>
            <label className="mt-2 flex items-center justify-between text-sm">
              <span>Duck music under dialogue</span>
              <input
                type="checkbox"
                checked={finishing.duckMusicUnderDialogue}
                onChange={(event) => onFinishing({ duckMusicUnderDialogue: event.target.checked })}
              />
            </label>
            <label className="mt-2 block text-xs text-white/60">
              J/L-cut fade ({finishing.jlCutCrossfadeMs} ms)
              <input
                type="range"
                min={0}
                max={800}
                value={finishing.jlCutCrossfadeMs}
                onChange={(event) => onFinishing({ jlCutCrossfadeMs: Number(event.target.value) })}
                className="mt-1 w-full"
              />
            </label>
            <label className="mt-3 block text-xs text-white/60">
              Title card
              <input
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                value={finishing.titleCard.text}
                onChange={(event) =>
                  onFinishing({ titleCard: { ...finishing.titleCard, text: event.target.value, enabled: Boolean(event.target.value) } })
                }
              />
            </label>
            <label className="mt-3 block text-xs text-white/60">
              End card
              <input
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm"
                value={finishing.endCard.text}
                onChange={(event) =>
                  onFinishing({ endCard: { ...finishing.endCard, text: event.target.value, enabled: Boolean(event.target.value) } })
                }
              />
            </label>
            <label className="mt-3 flex items-center justify-between text-sm">
              <span>Brand Watermark</span>
              <input
                type="checkbox"
                checked={finishing.brandWatermarkEnabled}
                onChange={(event) => onFinishing({ brandWatermarkEnabled: event.target.checked })}
              />
            </label>
          </section>
        </div>
      </aside>
    </div>
  );
}
