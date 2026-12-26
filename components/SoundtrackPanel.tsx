'use client';

/**
 * Soundtrack panel (MovieDirector.ai): custom opening theme, trailer score,
 * mid-episode music, and ending theme. Directors describe the music, generate a
 * local instrumental, and place it on the matching part of the episode.
 */

import React, { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Project, Shot } from '@/lib/types';

function lockedCastForTitleSequence(project: Project) {
  const characters = project.characters || [];
  const locked = characters.filter((character) => character.consistencyLock?.locked);
  const pool = locked.length
    ? locked
    : characters.filter((character) => Boolean(character.referenceImageUrl || character.consistencyLock?.referenceUrls?.length));
  return pool.slice(0, 4).map((character) => ({
    id: character.id,
    name: character.name,
    role: character.role,
    locked: Boolean(character.consistencyLock?.locked),
  }));
}
import {
  MUSIC_INSTRUMENTS,
  MUSIC_KEYS,
  defaultBriefForRole,
  parseMusicDescription,
  roleLabel,
  type CustomMusicBrief,
  type MusicRole,
} from '@/lib/custom-music';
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

function BriefEditor({
  brief,
  onChange,
}: {
  brief: CustomMusicBrief;
  onChange: (next: CustomMusicBrief) => void;
}) {
  return (
    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
      <label className="text-xs text-white/60 flex flex-col gap-1 sm:col-span-2">
        Describe the music
        <textarea
          className={`${selectCls} min-h-[72px]`}
          value={brief.description}
          placeholder="Slow romantic piano theme for an Asian soap opera opening, longing strings, no vocal"
          onChange={(e) => onChange(parseMusicDescription(e.target.value, brief.role, { ...brief, description: e.target.value }))}
        />
      </label>
      <label className="text-xs text-white/60 flex flex-col gap-1">
        Key
        <select className={selectCls} value={brief.key} onChange={(e) => onChange({ ...brief, key: e.target.value as CustomMusicBrief['key'] })}>
          {MUSIC_KEYS.map((key) => (
            <option key={key} value={key}>{key}</option>
          ))}
        </select>
      </label>
      <label className="text-xs text-white/60 flex flex-col gap-1">
        Instrument
        <select className={selectCls} value={brief.instrument} onChange={(e) => onChange({ ...brief, instrument: e.target.value as CustomMusicBrief['instrument'] })}>
          {MUSIC_INSTRUMENTS.map((instrument) => (
            <option key={instrument} value={instrument}>{instrument}</option>
          ))}
        </select>
      </label>
      <label className="text-xs text-white/60 flex flex-col gap-1">
        Tempo {brief.bpm} BPM
        <input type="range" min={48} max={168} value={brief.bpm} onChange={(e) => onChange({ ...brief, bpm: Number(e.target.value) })} />
      </label>
      <label className="text-xs text-white/60 flex flex-col gap-1">
        Length {brief.durationSec}s
        <input type="range" min={4} max={24} value={brief.durationSec} onChange={(e) => onChange({ ...brief, durationSec: Number(e.target.value) })} />
      </label>
    </div>
  );
}

export default function SoundtrackPanel({ project, token, onUpdate }: Props) {
  const [plan, setPlan] = useState<SoundtrackPlan>(() => normalizeSoundtrackPlan(project.soundtrack));
  const [seenProject, setSeenProject] = useState({ id: project.id, soundtrack: project.soundtrack });
  if (seenProject.id !== project.id || seenProject.soundtrack !== project.soundtrack) {
    setSeenProject({ id: project.id, soundtrack: project.soundtrack });
    setPlan(normalizeSoundtrackPlan(project.soundtrack));
  }
  const [briefs, setBriefs] = useState<Record<MusicRole, CustomMusicBrief>>({
    opening: defaultBriefForRole('opening', project.worldBible?.tone || project.logline || ''),
    closing: defaultBriefForRole('closing', project.worldBible?.tone || project.logline || ''),
    trailer: defaultBriefForRole('trailer', project.logline || ''),
    mid: defaultBriefForRole('mid', project.worldBible?.tone || ''),
    ending: defaultBriefForRole('ending', ''),
    'music-video': defaultBriefForRole('music-video', project.logline || ''),
    commercial: defaultBriefForRole('commercial', 'upbeat commercial music'),
  });
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState<MusicRole | null>(null);
  const [exporting, setExporting] = useState<'music-video' | 'commercial' | null>(null);
  const [sponsorMention, setSponsorMention] = useState(plan.sponsorMentions?.[0]?.text || '');
  const [musicVideoUrl, setMusicVideoUrl] = useState(plan.musicVideo?.videoUrl || '');
  const [commercialVideoUrl, setCommercialVideoUrl] = useState(plan.commercialMusic?.videoUrl || '');
  const [commercialTone, setCommercialTone] = useState<'upbeat' | 'emotional' | 'premium'>(plan.commercialMusic?.tone || 'upbeat');
  const shots = useMemo(
    () => (project.shots || []).slice().sort((a: Shot, b: Shot) => (a.number || 0) - (b.number || 0)),
    [project.shots]
  );
  const lockedCast = useMemo(() => lockedCastForTitleSequence(project), [project]);
  const shotPictures = useMemo(
    () => shots.filter((shot) => shot.videoUrl || shot.imageUrl).map((shot) => ({
      id: shot.id,
      label: `Shot ${shot.number}: ${shot.description}`.slice(0, 80),
      url: shot.videoUrl || shot.imageUrl || '',
    })),
    [shots]
  );

  const setSlot = (slot: 'opening' | 'closing' | 'trailer' | 'ending', patch: Partial<SoundtrackCue> | null) => {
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

  const persistPlan = async (next: SoundtrackPlan) => {
    const withPictures: SoundtrackPlan = {
      ...next,
      musicVideo: { ...(next.musicVideo || {}), videoUrl: musicVideoUrl || next.musicVideo?.videoUrl },
      commercialMusic: {
        ...(next.commercialMusic || {}),
        videoUrl: commercialVideoUrl || next.commercialMusic?.videoUrl,
        tone: commercialTone,
      },
    };
    onUpdate((p) => ({ ...p, soundtrack: withPictures }));
    next = withPictures;
    if (!token || !project.id || project.id.startsWith('demo-')) {
      toast.success('Soundtrack saved to this project');
      return;
    }
    const res = await fetch('/api/soundtrack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ projectId: project.id, soundtrack: next }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
    const data = await res.json();
    if (data.soundtrack) setPlan(normalizeSoundtrackPlan(data.soundtrack));
  };

  const save = async () => {
    setSaving(true);
    try {
      await persistPlan(plan);
      toast.success('Soundtrack saved — it mixes in on the next master export');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save soundtrack');
    } finally {
      setSaving(false);
    }
  };

  const generate = async (role: MusicRole, shotId?: string) => {
    if (!token || !project.id || project.id.startsWith('demo-')) {
      toast.error('Sign in to generate custom music for this show');
      return;
    }
    setGenerating(role);
    try {
      const brief = briefs[role];
      const res = await fetch('/api/soundtrack/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          projectId: project.id,
          shotId,
          ...brief,
          role,
          tone: role === 'commercial' ? commercialTone : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Generate failed');
      if (data.soundtrack) {
        const generated = normalizeSoundtrackPlan(data.soundtrack);
        const next: SoundtrackPlan = {
          ...generated,
          opening: generated.opening
            ? { ...generated.opening, sponsorMention: plan.opening?.sponsorMention || generated.opening.sponsorMention }
            : generated.opening,
          closing: generated.closing
            ? { ...generated.closing, sponsorMention: plan.closing?.sponsorMention || generated.closing.sponsorMention }
            : generated.closing,
          musicVideo: {
            ...(generated.musicVideo || {}),
            videoUrl: musicVideoUrl || generated.musicVideo?.videoUrl,
            sponsorMention: plan.musicVideo?.sponsorMention || generated.musicVideo?.sponsorMention,
          },
          commercialMusic: {
            ...(generated.commercialMusic || {}),
            videoUrl: commercialVideoUrl || generated.commercialMusic?.videoUrl,
            tone: commercialTone,
            sponsorMention: plan.commercialMusic?.sponsorMention || generated.commercialMusic?.sponsorMention,
          },
        };
        setPlan(next);
        onUpdate((p) => ({ ...p, soundtrack: next }));
      }
      toast.success(`${roleLabel(role)} generated as a local instrumental`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not generate music');
    } finally {
      setGenerating(null);
    }
  };

  const slotCue = (slot: 'opening' | 'closing' | 'trailer' | 'ending') => plan[slot];

  const exportKind = async (kind: 'music-video' | 'commercial') => {
    if (!token || !project.id || project.id.startsWith('demo-')) {
      toast.error('Sign in to export this music package');
      return;
    }
    setExporting(kind);
    try {
      const res = await fetch('/api/soundtrack/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          projectId: project.id,
          kind,
          videoUrl: kind === 'music-video' ? musicVideoUrl : commercialVideoUrl,
          sponsorMention: sponsorMention || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Export failed');
      if (data.soundtrack) {
        const next = normalizeSoundtrackPlan(data.soundtrack);
        setPlan(next);
        onUpdate((p) => ({ ...p, soundtrack: next }));
      }
      toast.success(kind === 'music-video' ? 'Music video exported' : 'Commercial ad exported');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not export');
    } finally {
      setExporting(null);
    }
  };

  return (
    <section className="mb-6 p-4 sm:p-5 rounded-2xl border border-white/10 bg-black/40" aria-label="Soundtrack">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="uppercase tracking-[3px] text-[10px] text-[var(--violet)]">SOUNDTRACK</div>
          <div className="text-xl font-display">Opening · Closing · Trailer · Episode · Ending</div>
        </div>
        <button onClick={save} disabled={saving} className="btn-gold px-5 py-1.5 text-sm rounded-2xl text-black">
          {saving ? 'Saving…' : 'Save soundtrack'}
        </button>
      </div>
      <p className="text-[11px] text-white/40 mb-4">
        Describe the music for this show, generate a local instrumental, and place it on the matching part of the episode.
        Built-in styles still work as a starting point. Generated themes are instrumental; sung vocals are not produced.
      </p>
      <div className="p-3 rounded-xl border border-white/10 mb-3" aria-label="Title sequence">
        <div className="text-sm text-white/80">Title sequence with locked cast</div>
        <p className="text-[11px] text-white/45 mt-1">
          Master episode export starts with the show title, then these locked cast cards, scored by the opening theme.
          Closing theme is optional and plays after the episode when it is turned on.
        </p>
        {lockedCast.length === 0 ? (
          <p className="text-xs text-white/40 mt-2">Lock cast plates in Cast, Sets & Props so the title sequence can show the locked faces.</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {lockedCast.map((member) => (
              <li key={member.id} className="rounded-full border border-white/10 px-3 py-1 text-xs text-white/70">
                {member.name}{member.role ? ` · ${member.role}` : ''}{member.locked ? ' · locked' : ''}
              </li>
            ))}
          </ul>
        )}
        {project.masterRenders?.[0]?.url && (
          <a className="mt-2 inline-block text-xs text-[var(--gold)] underline" href={project.masterRenders[0].url} download>
            Download latest episode package
          </a>
        )}
      </div>

      {(['opening', 'closing', 'trailer', 'ending'] as const).map((slot) => {
        const cue = slotCue(slot);
        const role: MusicRole = slot;
        return (
          <div key={slot} className="p-3 rounded-xl border border-white/10 mb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-white/80">{roleLabel(role)}</div>
              {cue ? (
                <div className="flex items-center gap-3 text-xs text-white/60">
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={cue.enabled} onChange={(e) => setSlot(slot, { enabled: e.target.checked })} /> On
                  </label>
                  <button className="underline" onClick={() => setSlot(slot, null)}>Remove</button>
                </div>
              ) : (
                <button className="btn-outline px-3 py-1 text-xs rounded-xl" onClick={() => setSlot(slot, {})}>+ Add {roleLabel(role).toLowerCase()}</button>
              )}
            </div>
            {cue && (
              <>
                <div className="mt-2">
                  <PresetSelect slot={slot} value={cue.presetId} onChange={(presetId) => setSlot(slot, { presetId })} />
                </div>
                <CueControls cue={cue} onChange={(patch) => setSlot(slot, patch)} />
              </>
            )}
            <BriefEditor brief={briefs[role]} onChange={(next) => setBriefs((prev) => ({ ...prev, [role]: next }))} />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                className="btn-outline px-3 py-1 text-xs rounded-xl"
                disabled={generating === role}
                onClick={() => generate(role)}
              >
                {generating === role ? 'Generating…' : `Generate ${roleLabel(role).toLowerCase()}`}
              </button>
              {cue?.audioUrl && (
                <audio controls src={cue.audioUrl} className="h-8 max-w-full" aria-label={`${roleLabel(role)} preview`} />
              )}
              {cue?.source === 'custom' && <span className="text-[10px] text-white/40">Custom instrumental · no sung vocal</span>}
            </div>
            {cue && (slot === 'opening' || slot === 'closing') && (
              <label className="text-xs text-white/60 flex flex-col gap-1 mt-2">
                Sponsor line inside this theme
                <input
                  className={selectCls}
                  value={cue.sponsorMention || ''}
                  placeholder="Presented by Harbor Tea"
                  onChange={(e) => setSlot(slot, { sponsorMention: e.target.value })}
                />
              </label>
            )}
          </div>
        );
      })}

      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="text-sm text-white/80">Episode / mid-episode music</div>
          <button
            className="btn-outline px-3 py-1 text-xs rounded-xl"
            onClick={() => setPlan((prev) => autoSuggestMidCues(prev, shots.map((s, i) => ({ ...s, number: s.number || i + 1 }))))}
          >
            Auto-suggest scenes
          </button>
        </div>
        <BriefEditor brief={briefs.mid} onChange={(next) => setBriefs((prev) => ({ ...prev, mid: next }))} />
        <div className="mt-3 mb-3">
          <button
            className="btn-outline px-3 py-1 text-xs rounded-xl"
            disabled={generating === 'mid'}
            onClick={() => generate('mid')}
          >
            {generating === 'mid' ? 'Generating…' : 'Generate episode music'}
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
                  <button className="text-[10px] underline text-white/50" onClick={() => generate('mid', shot.id)}>
                    Generate for shot
                  </button>
                </div>
                {cue && (
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <PresetSelect slot="mid" value={cue.presetId} onChange={(presetId) => updateSceneCue(shot, { presetId })} />
                    <CueControls cue={cue} onChange={(patch) => updateSceneCue(shot, patch)} />
                    {cue.audioUrl && <audio controls src={cue.audioUrl} className="h-8 max-w-full sm:col-span-2" />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="text-sm text-white/80 mb-2">Music video</div>
        <BriefEditor brief={briefs['music-video']} onChange={(next) => setBriefs((prev) => ({ ...prev, 'music-video': next }))} />
        <label className="text-xs text-white/60 flex flex-col gap-1 mt-2">
          Picture from this show
          <select
            className={selectCls}
            value={shotPictures.some((row) => row.url === musicVideoUrl) ? musicVideoUrl : ''}
            onChange={(e) => setMusicVideoUrl(e.target.value)}
          >
            <option value="">Choose a shot clip or paste a URL below</option>
            {shotPictures.map((row) => (
              <option key={row.id} value={row.url}>{row.label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1 mt-2">
          Picture URL (https)
          <input className={selectCls} value={musicVideoUrl} onChange={(e) => setMusicVideoUrl(e.target.value)} placeholder="https://..." />
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1 mt-2">
          Sponsor line inside the music video
          <input
            className={selectCls}
            value={plan.musicVideo?.sponsorMention || sponsorMention}
            onChange={(e) => {
              setSponsorMention(e.target.value);
              setPlan((prev) => ({ ...prev, musicVideo: { ...(prev.musicVideo || {}), sponsorMention: e.target.value } }));
            }}
            placeholder="Presented by Harbor Tea"
          />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-outline px-3 py-1 text-xs rounded-xl" disabled={generating === 'music-video'} onClick={() => generate('music-video')}>
            {generating === 'music-video' ? 'Generating…' : 'Generate music video theme'}
          </button>
          <button className="btn-outline px-3 py-1 text-xs rounded-xl" disabled={exporting === 'music-video'} onClick={() => exportKind('music-video')}>
            {exporting === 'music-video' ? 'Exporting…' : 'Export music video'}
          </button>
        </div>
        {plan.musicVideo?.audioUrl && <audio controls src={plan.musicVideo.audioUrl} className="h-8 max-w-full mt-2" />}
        {plan.musicVideo?.exportUrl && (
          <>
            <video controls src={plan.musicVideo.exportUrl} className="w-full mt-2 rounded-xl" />
            <a className="mt-2 inline-block text-xs text-[var(--gold)] underline" href={plan.musicVideo.exportUrl} download>
              Download music video
            </a>
          </>
        )}
      </div>

      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="text-sm text-white/80 mb-2">Commercial ad music</div>
        <label className="text-xs text-white/60 flex flex-col gap-1 mb-2">
          Tone
          <select className={selectCls} value={commercialTone} onChange={(e) => setCommercialTone(e.target.value as 'upbeat' | 'emotional' | 'premium')}>
            <option value="upbeat">Upbeat</option>
            <option value="emotional">Emotional</option>
            <option value="premium">Premium</option>
          </select>
        </label>
        <BriefEditor brief={briefs.commercial} onChange={(next) => setBriefs((prev) => ({ ...prev, commercial: next }))} />
        <label className="text-xs text-white/60 flex flex-col gap-1 mt-2">
          Ad picture URL (https)
          <input className={selectCls} value={commercialVideoUrl} onChange={(e) => setCommercialVideoUrl(e.target.value)} placeholder="https://..." />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-outline px-3 py-1 text-xs rounded-xl" disabled={generating === 'commercial'} onClick={() => generate('commercial')}>
            {generating === 'commercial' ? 'Generating…' : 'Generate ad music'}
          </button>
          <button className="btn-outline px-3 py-1 text-xs rounded-xl" disabled={exporting === 'commercial'} onClick={() => exportKind('commercial')}>
            {exporting === 'commercial' ? 'Exporting…' : 'Export commercial ad'}
          </button>
        </div>
        {plan.commercialMusic?.audioUrl && <audio controls src={plan.commercialMusic.audioUrl} className="h-8 max-w-full mt-2" />}
        {plan.commercialMusic?.exportUrl && (
          <>
            <video controls src={plan.commercialMusic.exportUrl} className="w-full mt-2 rounded-xl" />
            <a className="mt-2 inline-block text-xs text-[var(--gold)] underline" href={plan.commercialMusic.exportUrl} download>
              Download ad export
            </a>
          </>
        )}
        <p className="text-[11px] text-white/35 mt-2">Sponsor spots stay on the Commercials page. Ad music does not change billing.</p>
      </div>

      <div className="p-3 rounded-xl border border-white/10 mb-3">
        <div className="text-sm text-white/80 mb-2">Sponsor mention inside the music package</div>
        <input
          className={selectCls}
          value={sponsorMention}
          onChange={(e) => setSponsorMention(e.target.value)}
          placeholder="This episode is presented by Harbor Tea"
        />
        <button
          className="btn-outline px-3 py-1 text-xs rounded-xl mt-2"
          onClick={() => {
            const text = sponsorMention.trim();
            setPlan((prev) => ({
              ...prev,
              opening: prev.opening ? { ...prev.opening, sponsorMention: text || undefined } : prev.opening,
              closing: prev.closing ? { ...prev.closing, sponsorMention: text || undefined } : prev.closing,
              sponsorMentions: text ? [{ id: 'mention-1', target: 'opening', text }] : [],
              musicVideo: { ...(prev.musicVideo || {}), sponsorMention: text || undefined },
              commercialMusic: { ...(prev.commercialMusic || {}), sponsorMention: text || undefined },
            }));
          }}
        >
          Place mention on opening, closing, music video, and ad
        </button>
        <p className="text-[11px] text-white/35 mt-2">
          This is a text mention inside the theme or music video. It is separate from scheduled sponsor spots, and it is not a sung sponsor line.
        </p>
      </div>

      <p className="text-[11px] text-white/35">
        {SOUNDTRACK_PRESETS.length} built-in drama styles remain available. Master export starts with the opening sequence, then the episode, and can finish with an optional closing theme.
      </p>
    </section>
  );
}
