'use client';

/**
 * Soundtrack panel (MovieDirector.ai): opening theme, mid-episode per-scene cues,
 * and ending credits music. Saves to project.soundtrack via /api/soundtrack.
 * Built-in presets render procedurally at export, so no music upload is required.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Project, Shot } from '@/lib/types';
import {
  SOUNDTRACK_PRESETS,
  autoSuggestMidCues,
  getSoundtrackPreset,
  makeSlotCue,
  midCueTargetsShot,
  normalizeSoundtrackPlan,
  presetsForSlot,
  setSceneMusicEnabled,
  suggestSoundtrackForScene,
  type SoundtrackCue,
  type SoundtrackPlan,
  type SoundtrackPresetId,
  type SoundtrackSlot,
} from '@/lib/soundtrack';

type Props = {
  project: Project;
  token: string | null;
  onUpdate: (updater: (p: Project) => Project) => void;
};

const selectCls = 'director-input w-full p-2 rounded-xl text-sm bg-black/40';

function PresetSelect({ slot, value, onChange }: { slot: SoundtrackSlot; value: SoundtrackPresetId; onChange: (id: SoundtrackPresetId) => void }) {
  const list = presetsForSlot(slot);
  const options = list.some((p) => p.id === value) ? list : [...list, getSoundtrackPreset(value)];
  return (
    <select aria-label={`${slot} preset`} className={selectCls} value={value} onChange={(e) => onChange(e.target.value as SoundtrackPresetId)}>
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label} · {p.bpm} BPM
        </option>
      ))}
    </select>
  );
}

function CueControls({ cue, onChange }: { cue: SoundtrackCue; onChange: (patch: Partial<SoundtrackCue>) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
      <label className="text-xs text-white/60 flex flex-col gap-1">
        Intensity {Math.round(cue.intensity * 100)}%
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(cue.intensity * 100)}
          onChange={(e) => onChange({ intensity: Number(e.target.value) / 100 })}
          aria-label="Intensity"
        />
      </label>
      <label className="text-xs text-white/60 flex items-center gap-2 sm:mt-4">
        <input type="checkbox" checked={cue.duckUnderDialogue} onChange={(e) => onChange({ duckUnderDialogue: e.target.checked })} />
        Duck under dialogue
      </label>
    </div>
  );
}

export default function SoundtrackPanel({ project, token, onUpdate }: Props) {
  const [plan, setPlan] = useState<SoundtrackPlan>(() => normalizeSoundtrackPlan(project.soundtrack));
  useEffect(() => {
    setPlan(normalizeSoundtrackPlan(project.soundtrack));
  }, [project.id, project.soundtrack]);
  const [saving, setSaving] = useState(false);
  const shots = useMemo(
    () => (project.shots || []).slice().sort((a: Shot, b: Shot) => (a.number || 0) - (b.number || 0)),
    [project.shots]
  );

  const setSlot = (slot: 'opening' | 'ending', patch: Partial<SoundtrackCue> | null) => {
    setPlan((prev) => {
      if (patch === null) {
        const next = { ...prev };
        delete next[slot];
        return next;
      }
      const current = prev[slot] || makeSlotCue(slot);
      return { ...prev, [slot]: { ...current, ...patch } };
    });
  };

  const sceneCue = (shot: Shot) => {
    let found: SoundtrackCue | undefined;
    for (const cue of plan.mid) if (midCueTargetsShot(cue, { id: shot.id, number: shot.number })) found = cue;
    return found;
  };

  const updateSceneCue = (shot: Shot, patch: Partial<SoundtrackCue>) => {
    setPlan((prev) => ({
      ...prev,
      mid: prev.mid.map((cue) => (midCueTargetsShot(cue, { id: shot.id, number: shot.number }) ? { ...cue, ...patch } : cue)),
    }));
  };

  const save = async () => {
    onUpdate((p) => ({ ...p, soundtrack: plan }));
    if (!token || !project.id || project.id.startsWith('demo-')) {
      toast.success('Soundtrack saved to this project');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/soundtrack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId: project.id, soundtrack: plan }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
      const data = await res.json();
      if (data.soundtrack) setPlan(normalizeSoundtrackPlan(data.soundtrack));
      toast.success('Soundtrack saved — it mixes in on the next master export');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save soundtrack');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mb-6 p-4 sm:p-5 rounded-2xl border border-white/10 bg-black/40" aria-label="Soundtrack">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="uppercase tracking-[3px] text-[10px] text-[var(--violet)]">SOUNDTRACK</div>
          <div className="text-xl font-display">Opening · Mid-episode · Ending credits</div>
        </div>
        <button onClick={save} disabled={saving} className="btn-gold px-5 py-1.5 text-sm rounded-2xl text-black">
          {saving ? 'Saving…' : 'Save soundtrack'}
        </button>
      </div>
      <p className="text-[11px] text-white/40 mb-4">
        {SOUNDTRACK_PRESETS.length} built-in drama styles. Music mixes over picture and voice at export; turning a scene off never regenerates video.
      </p>

      {/* Opening */}
      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-white/80">Opening theme</div>
          {plan.opening ? (
            <div className="flex items-center gap-3 text-xs text-white/60">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={plan.opening.enabled} onChange={(e) => setSlot('opening', { enabled: e.target.checked })} /> On
              </label>
              <button className="underline" onClick={() => setSlot('opening', null)}>Remove</button>
            </div>
          ) : (
            <button className="btn-outline px-3 py-1 text-xs rounded-xl" onClick={() => setSlot('opening', {})}>+ Add opening</button>
          )}
        </div>
        {plan.opening && (
          <>
            <div className="mt-2">
              <PresetSelect slot="opening" value={plan.opening.presetId} onChange={(presetId) => setSlot('opening', { presetId })} />
            </div>
            <CueControls cue={plan.opening} onChange={(patch) => setSlot('opening', patch)} />
          </>
        )}
      </div>

      {/* Mid */}
      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="text-sm text-white/80">Mid-episode cues</div>
          <button
            className="btn-outline px-3 py-1 text-xs rounded-xl"
            onClick={() => setPlan((prev) => autoSuggestMidCues(prev, shots.map((s, i) => ({ ...s, number: s.number || i + 1 }))))}
          >
            Auto-suggest scenes
          </button>
        </div>
        {shots.length === 0 && <div className="text-xs text-white/40">Add shots to place scene music.</div>}
        <div className="flex flex-col gap-2">
          {shots.map((shot, i) => {
            const ref = { id: shot.id, number: shot.number || i + 1 };
            const cue = sceneCue(shot);
            const on = Boolean(cue && cue.enabled);
            const suggestion = suggestSoundtrackForScene(shot, { index: i, total: shots.length });
            return (
              <div key={shot.id} className="p-2 rounded-lg bg-white/5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-xs flex items-center gap-1 text-white/70 shrink-0">
                    <input
                      type="checkbox"
                      checked={on}
                      aria-label={`Music for shot ${ref.number}`}
                      onChange={(e) => setPlan((prev) => setSceneMusicEnabled(prev, ref, e.target.checked))}
                    />
                    Shot {ref.number}
                  </label>
                  <div className="text-xs text-white/50 truncate flex-1 min-w-0">{shot.description}</div>
                  {!cue && <span className="text-[10px] text-white/30">suggests {suggestion.label}</span>}
                </div>
                {cue && (
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <PresetSelect slot="mid" value={cue.presetId} onChange={(presetId) => updateSceneCue(shot, { presetId })} />
                    <CueControls cue={cue} onChange={(patch) => updateSceneCue(shot, patch)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Ending */}
      <div className="p-3 rounded-xl border border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-white/80">Ending credits music</div>
          {plan.ending ? (
            <div className="flex items-center gap-3 text-xs text-white/60">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={plan.ending.enabled} onChange={(e) => setSlot('ending', { enabled: e.target.checked })} /> On
              </label>
              <button className="underline" onClick={() => setSlot('ending', null)}>Remove</button>
            </div>
          ) : (
            <button className="btn-outline px-3 py-1 text-xs rounded-xl" onClick={() => setSlot('ending', {})}>+ Add ending</button>
          )}
        </div>
        {plan.ending && (
          <>
            <div className="mt-2">
              <PresetSelect slot="ending" value={plan.ending.presetId} onChange={(presetId) => setSlot('ending', { presetId })} />
            </div>
            <CueControls cue={plan.ending} onChange={(patch) => setSlot('ending', patch)} />
            <label className="text-xs text-white/60 flex items-center gap-2 mt-2">
              <input type="checkbox" checked={plan.ending.loop !== false} onChange={(e) => setSlot('ending', { loop: e.target.checked })} />
              Loop to fill the credits
            </label>
          </>
        )}
      </div>
    </section>
  );
}
