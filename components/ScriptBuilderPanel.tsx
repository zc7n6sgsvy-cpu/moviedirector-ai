'use client';

import React, { useEffect, useMemo, useState } from 'react';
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
  auditCliffhangerChain,
  draftToTeleplay,
  emptyProBeatDrafts,
  type BoxKey,
  type RefineMode,
  type ScriptDraft,
} from '@/lib/script-draft';
import { fireTrainingFeedback } from '@/lib/training-feedback';
import {
  defaultRuntimeMinutes,
  resolveRuntimeFormat,
  runtimeChoicesFor,
  type RuntimeMinutes,
} from '@/lib/runtime-formats';
import {
  MICRO_DRAMA_ASPECT_RATIO,
  MICRO_DRAMA_DEFAULT_RUNTIME,
  MICRO_DRAMA_EPISODE_FORMAT,
  MICRO_DRAMA_PRESET_ID,
  isMicroDramaProject,
} from '@/lib/micro-drama';

type CreatedProject = Record<string, unknown>;

type Props = {
  token?: string | null;
  project?: Project | null;
  signedIn?: boolean;
  onAuthRequired?: () => void;
  onApply?: (script: string, synopsis: string) => void;
  onCreatedProject?: (project: CreatedProject) => void;
  onLockStatus?: (status: {
    boxesLocked: number;
    boxesTotal: number;
    beatsLocked: number;
    beatsTotal: number;
  }) => void;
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
  onLockStatus,
}: Props) {
  const attached = Boolean(project?.id);
  const microDrama = isMicroDramaProject(project);
  const [sentence, setSentence] = useState(project?.logline || '');
  const [scope, setScope] = useState<ScriptScope>(project?.format === 'show' ? 'season' : 'episode');
  const [presetChoice, setPresetChoice] = useState<ScriptPresetId | 'auto'>(
    microDrama ? MICRO_DRAMA_PRESET_ID : 'auto'
  );
  const [customNote, setCustomNote] = useState('');
  const [draft, setDraft] = useState<ScriptDraft | null>(null);
  const [baseline, setBaseline] = useState<ScriptDraft | null>(null);
  const [presetMatched, setPresetMatched] = useState<ScriptPresetId | null>(null);
  const [presetAuto, setPresetAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refineText, setRefineText] = useState('');
  const [refineMode, setRefineMode] = useState<RefineMode>('match');
  const [beatsOpen, setBeatsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'boxes' | 'pro'>('boxes');
  const [chainOpen, setChainOpen] = useState(true);
  const episodeFormat = project?.generationSettings?.episodeFormat;
  const runtimeChoices = runtimeChoicesFor(episodeFormat);
  const [runtimeMinutes, setRuntimeMinutes] = useState<RuntimeMinutes>(
    (project?.generationSettings?.runtimeMinutes as RuntimeMinutes | undefined) ||
      defaultRuntimeMinutes(project?.type, project?.format, episodeFormat)
  );
  const runtimeSpec = resolveRuntimeFormat(runtimeMinutes, project?.type, project?.format, episodeFormat);

  useEffect(() => {
    const next =
      (project?.generationSettings?.runtimeMinutes as RuntimeMinutes | undefined) ||
      defaultRuntimeMinutes(project?.type, project?.format, episodeFormat);
    setRuntimeMinutes(next);
  }, [project?.generationSettings?.runtimeMinutes, project?.type, project?.format, episodeFormat]);

  useEffect(() => {
    if (!onLockStatus) return;
    const boxesLocked = draft ? BOX_KEYS.filter((key) => draft.boxes[key].lockedByUser).length : 0;
    const beats = draft?.proBeatDrafts || [];
    onLockStatus({
      boxesLocked,
      boxesTotal: 3,
      beatsLocked: beats.filter((beat) => beat.lockedByUser).length,
      beatsTotal: beats.length,
    });
  }, [draft, onLockStatus]);

  const autoId = useMemo(
    () => matchPreset(sentence, scope, project?.type),
    [sentence, scope, project?.type]
  );
  const selectedPreset: ScriptPresetId | 'auto' = microDrama ? MICRO_DRAMA_PRESET_ID : presetChoice;
  const activePresetId: ScriptPresetId =
    selectedPreset === 'auto' ? presetMatched || autoId : selectedPreset;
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
          presetId: selectedPreset,
          customNote,
          instruction: action === 'refine' ? refineText : undefined,
          refineMode: action === 'refine' ? refineMode : undefined,
          projectId: project?.id,
          runtimeMinutes,
          draft: action === 'refine' ? draft : undefined,
          baseline: action === 'refine' ? baseline : undefined,
          viewMode,
          surface: viewMode === 'pro' ? 'pro_beats' : 'script_presets',
          isDemo: Boolean(project?.id && String(project.id).startsWith('demo-')),
          editedBoxes:
            action === 'refine' && draft
              ? BOX_KEYS.filter((key) => draft.boxes[key].lockedByUser)
              : undefined,
          editedBeatKeys:
            action === 'refine' && draft
              ? (draft.proBeatDrafts || []).filter((beat) => beat.lockedByUser).map((beat) => beat.key)
              : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'Script writing failed');
      const next = (data as { draft: ScriptDraft }).draft;
      if (!next.proBeatDrafts?.length) {
        next.proBeatDrafts = emptyProBeatDrafts(
          (data as { presetMatched?: ScriptPresetId }).presetMatched || activePresetId
        );
      }
      if (action === 'refine' && draft) {
        fireTrainingFeedback(token, {
          surface: viewMode === 'pro' ? 'pro_beats' : 'script_presets',
          action: 'regenerate',
          mode: refineMode,
          presetId: (data as { presetMatched?: ScriptPresetId }).presetMatched || activePresetId,
          scope,
          projectId: project?.id,
          isDemo: Boolean(project?.id && String(project.id).startsWith('demo-')),
          beforeText: draftToTeleplay(draft),
          afterText: draftToTeleplay(next),
          rejectedOutput: draftToTeleplay(draft),
          chosenOutput: draftToTeleplay(next),
        });
      }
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

  function trainingSurface(): 'script_presets' | 'pro_beats' {
    return viewMode === 'pro' ? 'pro_beats' : 'script_presets';
  }

  function demoProject(): boolean {
    return Boolean(project?.id && String(project.id).startsWith('demo-'));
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

  function saveBoxEdit(key: BoxKey, text: string) {
    const before = baseline?.boxes[key]?.text || '';
    if (before === text) return;
    fireTrainingFeedback(token, {
      surface: trainingSurface(),
      action: 'edit',
      mode: scope,
      presetId: activePresetId,
      scope,
      projectId: project?.id,
      isDemo: demoProject(),
      beforeText: before,
      afterText: text,
      rejectedOutput: before,
      chosenOutput: text,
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

  function ensureBeats(prev: ScriptDraft): ScriptDraft {
    if (prev.proBeatDrafts?.length) return prev;
    return { ...prev, proBeatDrafts: emptyProBeatDrafts(prev.presetId) };
  }

  function editBeat(key: string, text: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const ready = ensureBeats(prev);
      return {
        ...ready,
        proBeatDrafts: (ready.proBeatDrafts || []).map((beat) =>
          beat.key === key ? { ...beat, text, lockedByUser: true } : beat
        ),
      };
    });
  }

  function saveBeatEdit(key: string, text: string) {
    const before = (baseline?.proBeatDrafts || []).find((beat) => beat.key === key)?.text || '';
    if (before === text) return;
    fireTrainingFeedback(token, {
      surface: 'pro_beats',
      action: 'edit',
      mode: scope,
      presetId: activePresetId,
      scope,
      projectId: project?.id,
      isDemo: demoProject(),
      beforeText: before,
      afterText: text,
      rejectedOutput: before,
      chosenOutput: text,
    });
  }

  function renameBeat(key: string, label: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const ready = ensureBeats(prev);
      return {
        ...ready,
        proBeatDrafts: (ready.proBeatDrafts || []).map((beat) =>
          beat.key === key ? { ...beat, label } : beat
        ),
      };
    });
  }

  function toggleBeatLock(key: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const ready = ensureBeats(prev);
      const nextBeats = (ready.proBeatDrafts || []).map((beat) =>
        beat.key === key ? { ...beat, lockedByUser: !beat.lockedByUser } : beat
      );
      fireTrainingFeedback(token, {
        surface: 'pro_beats',
        action: 'lock_beat',
        mode: scope,
        presetId: activePresetId,
        scope,
        projectId: project?.id,
        isDemo: demoProject(),
        lockedBeatIds: nextBeats.filter((beat) => beat.lockedByUser).map((beat) => beat.key),
      });
      return {
        ...ready,
        proBeatDrafts: nextBeats,
      };
    });
  }

  function editChainField(field: 'seed' | 'misread' | 'snap' | 'nextEpHook', value: string) {
    setDraft((prev) => {
      if (!prev) return prev;
      const current = prev.cliffhangerChain || {
        shape: activePreset.endingShapes[0] || 'revelation',
        seed: '',
        misread: '',
        snap: '',
      };
      return {
        ...prev,
        cliffhangerChain: { ...current, [field]: value },
      };
    });
  }

  function toggleChainLock() {
    setDraft((prev) => {
      if (!prev) return prev;
      const current = prev.cliffhangerChain || {
        shape: activePreset.endingShapes[0] || 'revelation',
        seed: '',
        misread: '',
        snap: '',
      };
      return {
        ...prev,
        cliffhangerChain: { ...current, locked: !current.locked },
      };
    });
  }

  async function useThisScript() {
    if (!draft) return;
    const teleplay = draftToTeleplay(draft);
    const synopsis = draft.logline || sentence.trim();
    fireTrainingFeedback(token, {
      surface: trainingSurface(),
      action: 'accept',
      mode: scope,
      presetId: activePresetId,
      scope,
      projectId: project?.id,
      isDemo: demoProject(),
      chosenOutput: teleplay,
      afterText: teleplay,
    });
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
          format: scope === 'season' || activePresetId === MICRO_DRAMA_PRESET_ID ? 'show' : 'movie',
          generationSettings:
            activePresetId === MICRO_DRAMA_PRESET_ID
              ? {
                  episodeFormat: MICRO_DRAMA_EPISODE_FORMAT,
                  scriptPresetId: MICRO_DRAMA_PRESET_ID,
                  aspectRatio: MICRO_DRAMA_ASPECT_RATIO,
                  runtimeMinutes: MICRO_DRAMA_DEFAULT_RUNTIME,
                  spendMode: 'reserve',
                }
              : undefined,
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

      <div className="mt-4">
        <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">Runtime length</div>
        <div className="flex flex-wrap gap-2">
          {runtimeChoices.map((minutes) => (
            <button
              key={minutes}
              type="button"
              onClick={() => setRuntimeMinutes(minutes)}
              className={`rounded-full px-4 py-2 text-sm ${
                runtimeMinutes === minutes ? 'btn-gold text-black' : 'btn-outline'
              }`}
            >
              {minutes}m
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-white/45">
          {runtimeSpec.formatName}: {runtimeSpec.structureLine}
        </p>
      </div>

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
            Preset {selectedPreset === 'auto' ? '· auto-matched' : '· override'}
          </div>
          <select
            className="w-full rounded-2xl border border-white/10 bg-black px-4 py-3 text-sm text-white outline-none focus:border-[var(--gold)]/50"
            value={selectedPreset}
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

      {(selectedPreset === 'custom' || activePresetId === 'custom') && (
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
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode('boxes')}
              className={`rounded-full px-3 py-1.5 text-xs ${viewMode === 'boxes' ? 'btn-gold text-black' : 'btn-outline'}`}
            >
              3-Box
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('pro');
                setDraft((prev) => (prev ? ensureBeats(prev) : prev));
              }}
              className={`rounded-full px-3 py-1.5 text-xs ${viewMode === 'pro' ? 'btn-gold text-black' : 'btn-outline'}`}
            >
              Pro Beats
            </button>
          </div>

          {viewMode === 'boxes' && (
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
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
                    onBlur={(e) => saveBoxEdit(key, e.target.value)}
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
          )}

          {viewMode === 'pro' && (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {(draft.proBeatDrafts?.length ? draft.proBeatDrafts : emptyProBeatDrafts(draft.presetId)).map((beat) => {
                const meta = activePreset.proBeats.find((item) => item.key === beat.key);
                return (
                  <div key={beat.key} className="rounded-2xl border border-white/10 bg-black/40 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {activePresetId === 'custom' ? (
                          <input
                            className="w-full rounded-lg border border-white/10 bg-black px-2 py-1 text-sm text-white outline-none focus:border-[var(--gold)]/50"
                            value={beat.label}
                            maxLength={80}
                            onChange={(e) => renameBeat(beat.key, e.target.value)}
                          />
                        ) : (
                          <div className="text-sm text-white/90">{beat.label}</div>
                        )}
                        <div className="text-[11px] text-white/40">
                          {meta?.timing ? `${meta.timing} · ` : ''}
                          {meta?.role || 'Director beat'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide ${
                          beat.lockedByUser
                            ? 'border-[var(--gold)]/50 text-[var(--gold)]'
                            : 'border-white/15 text-white/55'
                        }`}
                        onClick={() => toggleBeatLock(beat.key)}
                        aria-pressed={Boolean(beat.lockedByUser)}
                      >
                        {beat.lockedByUser ? 'Pinned' : 'Pin'}
                      </button>
                    </div>
                    <textarea
                      className="mt-3 min-h-[120px] w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-sm leading-relaxed text-white outline-none focus:border-[var(--gold)]/50"
                      value={beat.text}
                      maxLength={4000}
                      onChange={(e) => editBeat(beat.key, e.target.value)}
                      onBlur={(e) => saveBeatEdit(beat.key, e.target.value)}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {(() => {
            const audit = auditCliffhangerChain(draft);
            const chain = draft.cliffhangerChain;
            const warn = audit.unearnedTwist || audit.orphanedSeed;
            return (
              <div className="mt-4 rounded-2xl border border-white/10">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm text-white/80"
                  onClick={() => setChainOpen((open) => !open)}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    Cliffhanger Thread
                    {chain?.shape && (
                      <span className="rounded-full border border-[var(--gold)]/30 px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--gold)]">
                        {chain.shape}
                      </span>
                    )}
                    {warn && (
                      <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[10px] uppercase tracking-wide text-amber-200">
                        {audit.unearnedTwist ? 'Unearned' : 'Orphaned seed'}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-white/40">{chainOpen ? 'Hide' : 'Show'}</span>
                </button>
                {chainOpen && (
                  <div className="space-y-2 border-t border-white/10 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] uppercase tracking-wide text-white/45">
                      <span>Seed → Misread → Snap</span>
                      <button
                        type="button"
                        className={`rounded-full border px-2 py-0.5 text-[10px] ${
                          chain?.locked ? 'border-[var(--gold)]/50 text-[var(--gold)]' : 'border-white/15 text-white/55'
                        }`}
                        onClick={toggleChainLock}
                      >
                        {chain?.locked ? 'Pinned' : 'Pin'}
                      </button>
                    </div>
                    <div className="grid gap-2 md:grid-cols-3">
                      {(['seed', 'misread', 'snap'] as const).map((field) => (
                        <label key={field} className="block">
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-white/40">{field}</div>
                          <textarea
                            className="min-h-[72px] w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-xs text-white outline-none focus:border-[var(--gold)]/50"
                            value={chain?.[field] || ''}
                            maxLength={800}
                            onChange={(e) => editChainField(field, e.target.value)}
                          />
                        </label>
                      ))}
                    </div>
                    {(scope === 'episode' || scope === 'season') && (
                      <label className="block">
                        <div className="mb-1 text-[10px] uppercase tracking-wide text-white/40">Next-ep hook</div>
                        <input
                          className="w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-xs text-white outline-none focus:border-[var(--gold)]/50"
                          value={chain?.nextEpHook || ''}
                          maxLength={800}
                          onChange={(e) => editChainField('nextEpHook', e.target.value)}
                        />
                      </label>
                    )}
                    {audit.warnings.length > 0 && (
                      <ul className="space-y-1 text-xs text-amber-200/80">
                        {audit.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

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
