'use client';

import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Project, ProjectType } from '@/lib/types';
import {
  HOOK_POINT_LABELS,
  SCRIPT_PRESETS,
  firedHookPoints,
  getScriptPreset,
  matchPreset,
  type HookPointId,
  type ScriptPresetId,
  type ScriptScope,
} from '@/lib/script-presets';
import {
  BOX_KEYS,
  draftToTeleplay,
  type BoxKey,
  type RefineMode,
  type ScriptDraft,
} from '@/lib/script-draft';

type CreatedProject = Record<string, unknown>;

type Props = {
  token?: string | null;
  project?: Project | null;
  signedIn?: boolean;
  onAuthRequired?: () => void;
  onApply?: (script: string, synopsis: string) => void;
  onCreatedProject?: (project: CreatedProject) => void;
};

const BOX_META: Record<BoxKey, { title: string; hint: string }> = {
  beginning: { title: 'Beginning (Hook)', hint: 'Open the promise.' },
  middle: { title: 'Middle (Escalation & Re-Hook)', hint: 'Raise cost and re-hook.' },
  end: { title: 'End (Turn / Cliffhanger)', hint: 'Turn, button, or cliff.' },
};

function projectTypeForPreset(presetId: ScriptPresetId, fallback?: ProjectType): ProjectType {
  if (presetId === 'sitcom-comedy-engine') return 'sitcom';
  if (presetId === 'brand-commercial') return 'commercial';
  return fallback || 'film';
}

function HookChips({ ids }: { ids: HookPointId[] }) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {ids.map((id) => (
        <span
          key={id}
          className="rounded-full border border-[var(--gold)]/30 bg-[var(--gold)]/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--gold)]"
        >
          {HOOK_POINT_LABELS[id]}
        </span>
      ))}
    </div>
  );
}

export default function ScriptBuilderPanel({
  token,
  project,
  signedIn,
  onAuthRequired,
  onApply,
  onCreatedProject,
}: Props) {
  const attached = Boolean(project?.id);
  const [sentence, setSentence] = useState(project?.logline || '');
  const [scope, setScope] = useState<ScriptScope>(project?.format === 'show' ? 'season' : 'episode');
  const [presetChoice, setPresetChoice] = useState<ScriptPresetId | 'auto'>('auto');
  const [customNote, setCustomNote] = useState('');
  const [draft, setDraft] = useState<ScriptDraft | null>(null);
  const [baseline, setBaseline] = useState<ScriptDraft | null>(null);
  const [presetMatched, setPresetMatched] = useState<ScriptPresetId | null>(null);
  const [presetAuto, setPresetAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refineText, setRefineText] = useState('');
  const [refineMode, setRefineMode] = useState<RefineMode>('match');
  const [beatsOpen, setBeatsOpen] = useState(false);

  const autoId = useMemo(
    () => matchPreset(sentence, scope, project?.type),
    [sentence, scope, project?.type]
  );
  const activePresetId: ScriptPresetId =
    presetChoice === 'auto' ? presetMatched || autoId : presetChoice;
  const activePreset = getScriptPreset(activePresetId);
  const visibleHooks = draft
    ? BOX_KEYS.flatMap((key) => draft.boxes[key].hookPoints)
    : firedHookPoints(activePresetId);

  function requireSession(): boolean {
    if (token || signedIn) return true;
    onAuthRequired?.();
    return false;
  }

  async function run(action: 'generate' | 'refine') {
    if (!requireSession()) return;
    if (!token) {
      onAuthRequired?.();
      return;
    }
    const trimmed = sentence.trim();
    if (!trimmed) {
      toast.error('Write one sentence first');
      return;
    }
    if (action === 'refine' && !draft) {
      toast.error('Write a script before refining');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/generate/script', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action,
          sentence: trimmed,
          scope,
          presetId: presetChoice,
          customNote,
          instruction: action === 'refine' ? refineText : undefined,
          refineMode: action === 'refine' ? refineMode : undefined,
          projectId: project?.id,
          draft: action === 'refine' ? draft : undefined,
          baseline: action === 'refine' ? baseline : undefined,
          editedBoxes:
            action === 'refine' && draft
              ? BOX_KEYS.filter((key) => draft.boxes[key].lockedByUser)
              : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Script writing failed');
      const next = (data as { draft: ScriptDraft }).draft;
      setDraft(next);
      setBaseline(next);
      setPresetMatched((data as { presetMatched: ScriptPresetId }).presetMatched);
      setPresetAuto(Boolean((data as { presetAuto?: boolean }).presetAuto));
      toast.success(action === 'refine' ? 'Draft refined' : 'Script drafted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Script writing failed');
    } finally {
      setBusy(false);
    }
  }

  function editBox(key: BoxKey, text: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        boxes: {
          ...prev.boxes,
          [key]: { ...prev.boxes[key], text, lockedByUser: true },
        },
      };
    });
  }

  function toggleLock(key: BoxKey) {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        boxes: {
          ...prev.boxes,
          [key]: { ...prev.boxes[key], lockedByUser: !prev.boxes[key].lockedByUser },
        },
      };
    });
  }

  function resetBox(key: BoxKey) {
    if (!baseline) return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        boxes: {
          ...prev.boxes,
          [key]: { ...baseline.boxes[key], lockedByUser: false },
        },
      };
    });
  }

  async function useThisScript() {
    if (!draft) return;
    const teleplay = draftToTeleplay(draft);
    const synopsis = draft.logline || sentence.trim();
    if (attached && onApply) {
      if (project?.script?.trim()) {
        const ok = window.confirm('This project already has a script. Replace it with this draft?');
        if (!ok) return;
      }
      onApply(teleplay, synopsis);
      toast.success('Script and synopsis updated');
      return;
    }

    if (!requireSession() || !token) return;
    setBusy(true);
    try {
      const title =
        (draft.title || sentence.trim()).slice(0, 80) || 'Untitled production';
      const type = projectTypeForPreset(activePresetId, project?.type);
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title,
          type,
          logline: synopsis,
          concept: sentence.trim(),
          synopsis,
          script: teleplay,
          format: scope === 'season' ? 'show' : 'movie',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Could not create project');
      toast.success('Project created from script');
      onCreatedProject?.(data as CreatedProject);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create project');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="director-card rounded-3xl p-4 sm:p-6">
      <div className="text-[10px] uppercase tracking-[3px] text-[var(--gold)]">Script presets</div>
      <h2 className="mt-1 font-display text-3xl tracking-tight">Build from one sentence</h2>
      <p className="mt-2 max-w-2xl text-sm text-white/60">
        MovieDirector.ai writes a hooked beginning, escalating middle, and turning end. Script writing is free in this studio pass.
      </p>

      <label className="mt-5 block">
        <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">One sentence</div>
        <textarea
          className="min-h-[84px] w-full rounded-2xl border border-white/10 bg-black px-4 py-3 text-sm text-white outline-none focus:border-[var(--gold)]/50"
          value={sentence}
          maxLength={400}
          onChange={(e) => setSentence(e.target.value)}
          placeholder="A night-shift nurse realizes the new patient already knows her name."
        />
      </label>

      <div className="mt-4 flex flex-wrap gap-2">
        {(['scene', 'episode', 'season'] as ScriptScope[]).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setScope(item)}
            className={`rounded-full px-4 py-2 text-sm capitalize ${
              scope === item ? 'btn-gold text-black' : 'btn-outline'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <label>
          <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">
            Preset {presetChoice === 'auto' ? '· auto-matched' : '· override'}
          </div>
          <select
            className="w-full rounded-2xl border border-white/10 bg-black px-4 py-3 text-sm text-white outline-none focus:border-[var(--gold)]/50"
            value={presetChoice}
            onChange={(e) => setPresetChoice(e.target.value as ScriptPresetId | 'auto')}
          >
            <option value="auto">
              Auto · {getScriptPreset(autoId).label}
              {presetAuto && presetMatched ? ' (auto-matched)' : ''}
            </option>
            {SCRIPT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => run('generate')}
          className="btn-gold rounded-2xl px-6 py-3 text-sm text-black disabled:opacity-50"
        >
          {busy ? 'Writing…' : 'Write script'}
        </button>
      </div>

      <p className="mt-2 text-xs text-white/45">{activePreset.blurb}</p>

      {(presetChoice === 'custom' || activePresetId === 'custom') && (
        <label className="mt-3 block">
          <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">Custom note</div>
          <input
            className="w-full rounded-2xl border border-white/10 bg-black px-4 py-3 text-sm text-white outline-none focus:border-[var(--gold)]/50"
            value={customNote}
            maxLength={400}
            onChange={(e) => setCustomNote(e.target.value)}
            placeholder="Tone, length, must-keep image, forbidden moves…"
          />
        </label>
      )}

      <div className="mt-4">
        <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">Hook points</div>
        <HookChips ids={Array.from(new Set(visibleHooks))} />
      </div>

      {draft && (
        <>
          <div className="mt-6 grid gap-3 lg:grid-cols-3">
            {BOX_KEYS.map((key) => {
              const box = draft.boxes[key];
              return (
                <div key={key} className="rounded-2xl border border-white/10 bg-black/40 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm text-white/90">{BOX_META[key].title}</div>
                      <div className="text-[11px] text-white/40">{BOX_META[key].hint}</div>
                    </div>
                    {box.lockedByUser && (
                      <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/55">
                        Edited · locked
                      </span>
                    )}
                  </div>
                  <div className="mt-2">
                    <HookChips ids={box.hookPoints} />
                  </div>
                  <textarea
                    className="mt-3 min-h-[180px] w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-sm leading-relaxed text-white outline-none focus:border-[var(--gold)]/50"
                    value={box.text}
                    maxLength={4000}
                    onChange={(e) => editBox(key, e.target.value)}
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-outline rounded-full px-3 py-1 text-[11px]"
                      onClick={() => toggleLock(key)}
                    >
                      {box.lockedByUser ? 'Unlock' : 'Lock'}
                    </button>
                    <button
                      type="button"
                      className="btn-outline rounded-full px-3 py-1 text-[11px]"
                      onClick={() => resetBox(key)}
                    >
                      Reset
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {(scope === 'episode' || scope === 'scene') && (draft.sceneBeats?.length || 0) > 0 && (
            <div className="mt-4 rounded-2xl border border-white/10">
              <button
                type="button"
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-white/80"
                onClick={() => setBeatsOpen((open) => !open)}
              >
                <span>Scene beats</span>
                <span className="text-xs text-white/40">{beatsOpen ? 'Hide' : 'Show'}</span>
              </button>
              {beatsOpen && (
                <div className="space-y-2 border-t border-white/10 px-4 py-3">
                  {draft.sceneBeats!.map((beat) => (
                    <div key={`${beat.number}-${beat.title}`} className="rounded-xl border border-white/10 px-3 py-2">
                      <div className="text-sm text-white/85">
                        {beat.number}. {beat.title}
                      </div>
                      <div className="mt-1 text-xs text-white/55">{beat.summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {scope === 'season' && (draft.episodes?.length || 0) > 0 && (
            <div className="mt-4 rounded-2xl border border-white/10">
              <button
                type="button"
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm text-white/80"
                onClick={() => setBeatsOpen((open) => !open)}
              >
                <span>Season episodes</span>
                <span className="text-xs text-white/40">{beatsOpen ? 'Hide' : 'Show'}</span>
              </button>
              {beatsOpen && (
                <div className="space-y-2 border-t border-white/10 px-4 py-3">
                  {draft.episodes!.map((episode) => (
                    <div key={`${episode.number}-${episode.title}`} className="rounded-xl border border-white/10 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-sm text-white/85">
                          {episode.number}. {episode.title}
                        </div>
                        {episode.movement && (
                          <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-wide text-white/55">
                            {episode.movement}
                          </span>
                        )}
                        {episode.endingShape && (
                          <span className="rounded-full border border-[var(--gold)]/30 px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--gold)]">
                            {episode.endingShape}
                          </span>
                        )}
                      </div>
                      {episode.logline && <div className="mt-1 text-xs text-white/55">{episode.logline}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-3">
            <div className="mb-2 text-[11px] uppercase tracking-wide text-white/45">Refine</div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-black px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--gold)]/50"
                value={refineText}
                maxLength={300}
                onChange={(e) => setRefineText(e.target.value)}
                placeholder="Tighten the middle. Keep my ending."
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setRefineMode('match')}
                  className={`rounded-full px-3 py-2 text-xs ${refineMode === 'match' ? 'btn-gold text-black' : 'btn-outline'}`}
                >
                  Match my edits
                </button>
                <button
                  type="button"
                  onClick={() => setRefineMode('custom')}
                  className={`rounded-full px-3 py-2 text-xs ${refineMode === 'custom' ? 'btn-gold text-black' : 'btn-outline'}`}
                >
                  Custom rewrite
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run('refine')}
                  className="btn-outline rounded-full px-4 py-2 text-xs disabled:opacity-50"
                >
                  Refine with Agent
                </button>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <button
              type="button"
              disabled={busy}
              onClick={useThisScript}
              className="btn-gold rounded-2xl px-6 py-3 text-sm text-black disabled:opacity-50"
            >
              {attached ? 'Use this script' : 'Create project from script'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
