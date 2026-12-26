'use client';

/**
 * Voice Lab + Voice Library (MovieDirector.ai)
 * Zero-setup default: xAI studio voices (ara, eve, leo, rex, sal) via the server's XAI_API_KEY.
 * Custom voices are designed from a short description + base voice + tone sliders,
 * previewed with /api/tts, saved to the per-user Voice Library (/api/voices),
 * and assigned to a character so the voice stays locked across shots and episodes.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Character, Project, VoiceProvider } from '@/lib/types';
import { DEFAULT_VOICE_AXES, type VoiceAxes } from '@/lib/ensemble';
import { XAI_TTS_VOICES } from '@/lib/xai';
import { assignCharacterVoice, isNonSpeakingCharacter, resolveCharacterVoice } from '@/lib/voice-lock';

type LibraryVoice = {
  id: string;
  name: string;
  description?: string;
  provider: VoiceProvider;
  baseVoiceId: string;
  styleHint?: string;
  axes?: VoiceAxes;
  characterId?: string;
  characterName?: string;
  sampleAudioUrl?: string;
  isDefault?: boolean;
};

type ProviderStatus = { id: VoiceProvider; label: string; providerReady: boolean; note: string };

const AXIS_LABELS: { id: keyof VoiceAxes; label: string; low: string; high: string }[] = [
  { id: 'pitch', label: 'Pitch', low: 'Low', high: 'High' },
  { id: 'energy', label: 'Energy', low: 'Calm', high: 'Amped' },
  { id: 'texture', label: 'Texture', low: 'Smooth', high: 'Gravelly' },
  { id: 'pace', label: 'Pace', low: 'Slow', high: 'Fast' },
  { id: 'attitude', label: 'Attitude', low: 'Warm', high: 'Deadpan' },
];

export default function VoiceLabPanel({
  project,
  token,
  onUpdate,
}: {
  project: Project;
  token: string | null;
  onUpdate: (updater: (p: Project) => Project) => void;
}) {
  const cast = project.characters || [];
  const [voices, setVoices] = useState<LibraryVoice[]>([]);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [baseVoiceId, setBaseVoiceId] = useState<string>('ara');
  const [axes, setAxes] = useState<VoiceAxes>({ ...DEFAULT_VOICE_AXES });
  const [sampleText, setSampleText] = useState('Hey, are you coming? [pause] I saved you a seat. [laugh]');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [assignTo, setAssignTo] = useState<string>('');
  const [transcript, setTranscript] = useState('');
  const [sttBusy, setSttBusy] = useState(false);
  const [sttUrl, setSttUrl] = useState('');

  const cloudReady = !!token;

  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/voices', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) {
        setVoices(Array.isArray(data.voices) ? data.voices : []);
        setProviders(Array.isArray(data.providers) ? data.providers : []);
      }
    } catch {
      /* library stays as-is */
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    // Defer so the loading state isn't set synchronously inside the effect body.
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [refresh]);

  const libraryForResolve = useMemo(
    () =>
      voices.map((v) => ({
        id: v.id,
        provider: v.provider,
        baseVoiceId: v.baseVoiceId,
        styleHint: v.styleHint,
        characterId: v.characterId,
        characterName: v.characterName,
        isDefault: v.isDefault,
      })),
    [voices]
  );

  async function preview() {
    if (!token) {
      toast.error('Sign in to preview studio voices.');
      return;
    }
    if (!sampleText.trim()) {
      toast.error('Type a sample line first.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          text: sampleText.trim(),
          voice: baseVoiceId,
          projectId: project.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Preview failed');
      setPreviewUrl(data.audioUrl);
      setPreviewMeta(
        `${data.charCount} chars · est. $${Number(data.estimatedCostUsd || 0).toFixed(5)} xAI TTS · −${data.creditsCharged ?? 0} cr`
      );
      new Audio(data.audioUrl).play().catch(() => {});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  }

  async function save(assignCharacterId?: string) {
    if (!token) {
      toast.error('Sign in to save voices to your library.');
      return;
    }
    if (!name.trim()) {
      toast.error('Give this voice a name.');
      return;
    }
    const target = assignCharacterId ? cast.find((c) => c.id === assignCharacterId) : undefined;
    if (target && isNonSpeakingCharacter(target)) {
      toast.error(`${target.name} is non-speaking. Turn that off before assigning a voice.`);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/voices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          provider: 'xai',
          baseVoiceId,
          axes,
          characterId: target?.id,
          characterName: target?.name,
          sampleText: sampleText.trim() || undefined,
          sampleAudioUrl: previewUrl || undefined,
          isDefault: !!target,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save voice');
      toast.success(`Saved "${data.voice.name}" to your Voice Library`);
      if (target) assignVoiceToCharacter(target.id, data.voice as LibraryVoice);
      setName('');
      setDescription('');
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save voice');
    } finally {
      setBusy(false);
    }
  }

  async function transcribeFile(file: File) {
    if (!token) {
      toast.error('Sign in to transcribe speech.');
      return;
    }
    setSttBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/stt', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Transcription failed');
      setTranscript(data.text || '');
      if (data.text) setSampleText(data.text);
      toast.success('Speech transcribed with the existing xAI key');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transcription failed');
    } finally {
      setSttBusy(false);
    }
  }

  async function transcribeUrl() {
    if (!token) {
      toast.error('Sign in to transcribe speech.');
      return;
    }
    if (!sttUrl.trim()) {
      toast.error('Paste a public https audio URL first.');
      return;
    }
    setSttBusy(true);
    try {
      const res = await fetch('/api/stt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ audioUrl: sttUrl.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Transcription failed');
      setTranscript(data.text || '');
      if (data.text) setSampleText(data.text);
      toast.success('Speech transcribed with the existing xAI key');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Transcription failed');
    } finally {
      setSttBusy(false);
    }
  }

  function assignVoiceToCharacter(characterId: string, voice: LibraryVoice) {
    const target = cast.find((c) => c.id === characterId);
    if (target && isNonSpeakingCharacter(target)) {
      toast.error(`${target.name} is non-speaking. Turn that off before assigning a voice.`);
      return;
    }
    onUpdate((p) => ({
      ...p,
      characters: (p.characters || []).map((c) =>
        c.id === characterId
          ? assignCharacterVoice(c, {
              ttsVoiceId: voice.baseVoiceId,
              voiceProfileId: voice.id.startsWith('preset:') ? undefined : voice.id,
              provider: voice.provider,
            })
          : c
      ),
    }));
    toast.success(`Voice locked for ${target?.name || 'character'}`);
  }

  function toggleNonSpeaking(characterId: string, value: boolean) {
    onUpdate((p) => ({
      ...p,
      characters: (p.characters || []).map((c) =>
        c.id === characterId ? { ...c, nonSpeaking: value, voiceRole: value ? 'non-speaking' : 'speaking' } : c
      ),
    }));
  }

  async function removeVoice(id: string) {
    if (!token) return;
    const res = await fetch(`/api/voices?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      toast.success('Voice removed from library');
      await refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error || 'Could not delete voice');
    }
  }

  return (
    <div className="mb-6 p-5 rounded-3xl border border-white/10 bg-black/40" data-testid="voice-lab-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-[10px] tracking-widest uppercase text-white/40">Voice Lab + Voice Library</div>
          <h3 className="text-lg font-semibold text-white mt-1">Design a character voice in three steps</h3>
        </div>
        <span className="text-[11px] px-2 py-1 rounded-full border border-emerald-400/30 text-emerald-200">
          xAI studio voices · locked per character across episodes
        </span>
      </div>
      <p className="text-xs text-white/50 mt-2">
        1. Describe the voice and pick a base. 2. Preview a sample line. 3. Save it to your library and lock it to a
        character — the same voice is then used whenever that character speaks in later shots or episodes.
        Uploaded sample clips are craft notes only. This studio does not clone a voice from a recording.
      </p>
      {!cloudReady && (
        <p className="text-xs text-amber-200/80 mt-2">Sign in with a cloud project to preview and save voices.</p>
      )}

      <div className="grid md:grid-cols-2 gap-4 mt-4">
        <div className="space-y-3">
          <input
            className="director-input w-full p-2 text-sm rounded-xl"
            placeholder="Voice name (e.g. Captain deadpan)"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            className="director-input w-full p-2 text-sm rounded-xl"
            rows={2}
            placeholder="Describe the voice: e.g. gravelly, tired detective who talks slowly"
            value={description}
            maxLength={500}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-white/40 mb-1">Base studio voice</div>
            <div className="flex flex-wrap gap-2">
              {XAI_TTS_VOICES.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setBaseVoiceId(v.id)}
                  className={`text-xs px-3 py-1.5 rounded-full border ${
                    baseVoiceId === v.id ? 'border-[var(--gold)] text-[var(--gold)]' : 'border-white/15 text-white/70'
                  }`}
                  title={v.hint}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-1">
            {AXIS_LABELS.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-[11px] text-white/60">
                <span className="w-16">{a.label}</span>
                <span className="w-12 text-right text-white/30">{a.low}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={axes[a.id]}
                  onChange={(e) => setAxes({ ...axes, [a.id]: Number(e.target.value) })}
                  className="flex-1"
                />
                <span className="w-14 text-white/30">{a.high}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <textarea
            className="director-input w-full p-2 text-sm rounded-xl"
            rows={2}
            value={sampleText}
            maxLength={300}
            onChange={(e) => setSampleText(e.target.value)}
          />
          <p className="text-[11px] text-white/40">
            Tip: add inline expression tags like <code>[pause]</code> or <code>[laugh]</code> to shape delivery.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={preview} disabled={busy} className="btn-outline px-4 py-1.5 text-xs rounded-2xl">
              {busy ? 'Working…' : 'PREVIEW SAMPLE'}
            </button>
            <button type="button" onClick={() => save()} disabled={busy} className="btn-outline px-4 py-1.5 text-xs rounded-2xl">
              SAVE TO LIBRARY
            </button>
          </div>
          {previewUrl && <audio controls src={previewUrl} className="w-full h-10" />}
          {previewMeta && <p className="text-[10px] text-white/40">{previewMeta}</p>}
          <div className="flex flex-wrap gap-2 items-center">
            <select
              className="director-input p-2 text-xs rounded-xl bg-black"
              value={assignTo}
              onChange={(e) => setAssignTo(e.target.value)}
            >
              <option value="">Assign to character…</option>
              {cast.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {isNonSpeakingCharacter(c) ? ' (non-speaking)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || !assignTo}
              onClick={() => save(assignTo)}
              className="btn-gold px-4 py-1.5 text-xs rounded-2xl text-black disabled:opacity-40"
            >
              SAVE + LOCK TO CHARACTER
            </button>
          </div>
          <p className="text-[11px] text-white/40">
            Voice cloning from an uploaded recording uses xAI&apos;s custom-voices API, which is Enterprise-only and needs a
            passphrase recording in the xAI Console. It is not available on the standard API, so designed voices here use
            the five built-in studio voices as their base.
          </p>
        </div>
      </div>

      <div className="mt-5">
        <div className="text-[10px] uppercase tracking-wider text-white/40 mb-2">
          Your Voice Library {loading ? '· loading…' : `· ${voices.length} saved`}
        </div>
        {voices.length === 0 ? (
          <p className="text-xs text-white/40">No saved voices yet. The five studio voices above are always available.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {voices.map((v) => (
              <div key={v.id} className="p-3 rounded-2xl border border-white/10 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-white/90 font-medium">{v.name}</span>
                  <span className="text-white/40">
                    {v.provider} · {v.baseVoiceId}
                  </span>
                </div>
                {v.description && <p className="text-white/50 mt-1 line-clamp-2">{v.description}</p>}
                {v.characterName && <p className="text-white/40 mt-1">For: {v.characterName}</p>}
                {v.sampleAudioUrl && <audio controls src={v.sampleAudioUrl} className="w-full h-8 mt-2" />}
                <div className="flex flex-wrap gap-1 mt-2 items-center">
                  <select
                    className="director-input p-1 text-[11px] rounded-lg bg-black"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) assignVoiceToCharacter(e.target.value, v);
                      e.target.value = '';
                    }}
                  >
                    <option value="">Lock to…</option>
                    {cast.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => removeVoice(v.id)} className="text-[11px] text-white/40 hover:text-white">
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-5 rounded-2xl border border-white/10 p-4" aria-label="Speech to text">
        <div className="text-[10px] uppercase tracking-wider text-white/40 mb-2">Speech to text</div>
        <p className="text-xs text-white/50 mb-3">
          Transcribe a spoken line with the existing xAI key. This does not clone a voice and does not change credits.
        </p>
        <div className="flex flex-wrap gap-2">
          <label className="btn-outline cursor-pointer rounded-full px-4 py-2 text-xs">
            {sttBusy ? 'Transcribing…' : 'Upload speech audio'}
            <input
              type="file"
              accept="audio/*,video/mp4,video/webm"
              className="hidden"
              disabled={sttBusy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void transcribeFile(file);
              }}
            />
          </label>
          <input
            className="director-input flex-1 min-w-[180px] p-2 text-sm rounded-xl"
            placeholder="Or paste a public https audio URL"
            value={sttUrl}
            onChange={(e) => setSttUrl(e.target.value)}
          />
          <button type="button" className="btn-outline rounded-full px-4 py-2 text-xs" disabled={sttBusy} onClick={() => void transcribeUrl()}>
            Transcribe URL
          </button>
        </div>
        {transcript && <p className="mt-3 text-sm text-white/80">{transcript}</p>}
      </div>

      {cast.length > 0 && (
        <div className="mt-5">
          <div className="text-[10px] uppercase tracking-wider text-white/40 mb-2">Character voice locks</div>
          <div className="space-y-1">
            {cast.map((c: Character) => {
              const r = resolveCharacterVoice({ character: c, library: libraryForResolve });
              return (
                <div key={c.id} className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                  <span className="w-32 truncate">{c.name}</span>
                  <span className="text-white/40">
                    {r.speaking ? `${r.voiceId} · ${r.source}` : 'non-speaking (no dialogue generated)'}
                  </span>
                  <label className="ml-auto flex items-center gap-1 text-[11px] text-white/50">
                    <input
                      type="checkbox"
                      checked={isNonSpeakingCharacter(c)}
                      onChange={(e) => toggleNonSpeaking(c.id, e.target.checked)}
                    />
                    Non-speaking
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {providers.some((p) => p.id !== 'xai') && (
        <p className="text-[11px] text-white/30 mt-4">
          Optional later:{' '}
          {providers
            .filter((p) => p.id !== 'xai')
            .map((p) => `${p.label} (${p.providerReady ? 'key connected' : 'not connected'})`)
            .join(' · ')}
          . xAI stays the default.
        </p>
      )}
    </div>
  );
}
