'use client';

import React, { useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type { Character, Shot, ShotVoiceTrack } from '@/lib/types';
import { XAI_TTS_VOICES } from '@/lib/xai';
import { isNonSpeakingCharacter, resolveCharacterVoice } from '@/lib/voice-lock';
import {
  VOICE_EMOTIONS,
  critiqueScriptEmotion,
  type CritiqueAction,
  type CritiqueStatus,
} from '@/lib/voice-critique';

export type DubLineOptions = {
  characterId?: string;
  lineId?: string;
  text: string;
  voice?: string;
  mode: 'vo' | 'dub';
  preserveOtherAudio: boolean;
  startSec?: number;
  endSec?: number;
};

type CritiqueResponse = {
  available?: boolean;
  reason?: string;
  status?: CritiqueStatus | null;
  roboticScore?: number | null;
  emotionMatchScore?: number | null;
  recommendedAction?: CritiqueAction;
  nextStep?: string;
  reasons?: string[];
  error?: string;
};

const STATUS_PILL: Record<CritiqueStatus, { label: string; className: string }> = {
  pass: { label: 'Pass', className: 'border-emerald-400/40 text-emerald-300 bg-emerald-400/10' },
  review: { label: 'Review', className: 'border-amber-300/40 text-amber-200 bg-amber-300/10' },
  regen_recommended: { label: 'Regen recommended', className: 'border-rose-400/40 text-rose-300 bg-rose-400/10' },
};

function nextStepLabel(action?: CritiqueAction): string | null {
  if (action === 'redub_tts') return 'Next step: Re-dub TTS';
  if (action === 'regen_video_audio') return 'Next step: Regenerate video (or re-dub)';
  if (action === 'adjust_tags') return 'Next step: adjust speech tags, then re-check';
  return null;
}

export default function ShotDubPicker({
  shot,
  characters,
  isBridge,
  speechCreditCost,
  onUpdateVoiceover,
  onFillFromShot,
  onPlayBrowser,
  onGenerateDub,
}: {
  shot: Shot;
  characters: Character[];
  isBridge: boolean;
  speechCreditCost: number;
  onUpdateVoiceover: (shotId: string, script: string) => void;
  onFillFromShot: (shotId: string) => void;
  onPlayBrowser: (shot: Shot) => void;
  onGenerateDub: (shotId: string, options: DubLineOptions) => void | Promise<void>;
}) {
  const defaultSpeakerId = useMemo(() => {
    const tagged = characters.filter((c) => shot.characterIds?.includes(c.id));
    const speaking = tagged.find((c) => !isNonSpeakingCharacter(c));
    return speaking?.id || '';
  }, [characters, shot.characterIds]);

  const [selectedCharacterId, setSelectedCharacterId] = useState<string>(defaultSpeakerId);
  const [mode, setMode] = useState<'vo' | 'dub'>('vo');
  const [preserveOtherAudio, setPreserveOtherAudio] = useState<boolean>(true);
  const [voiceOverride, setVoiceOverride] = useState<string>('');
  const [startSecText, setStartSecText] = useState<string>('');
  const [endSecText, setEndSecText] = useState<string>('');
  const [editingLineId, setEditingLineId] = useState<string | undefined>(undefined);
  const [customText, setCustomText] = useState<string | null>(null);
  const [expectedEmotion, setExpectedEmotion] = useState<string>('');
  const [robotCharacter, setRobotCharacter] = useState<boolean>(false);
  const [critiques, setCritiques] = useState<Record<string, CritiqueResponse | 'loading'>>({});

  const selectedCharacter = useMemo(
    () => (selectedCharacterId ? characters.find((c) => c.id === selectedCharacterId) || null : null),
    [characters, selectedCharacterId]
  );

  const nonSpeakingSelected = selectedCharacter ? isNonSpeakingCharacter(selectedCharacter) : false;

  const resolvedPreview = useMemo(
    () =>
      resolveCharacterVoice({
        character: selectedCharacter,
        shotOverride: voiceOverride || shot.voiceOverrideId,
      }),
    [selectedCharacter, voiceOverride, shot.voiceOverrideId]
  );

  const lineText = customText !== null ? customText : shot.voiceoverScript || '';
  const tracks: ShotVoiceTrack[] = shot.voiceTracks || [];

  // Zero-cost pre-render script emotion check (runs locally while typing, no API call).
  const scriptCheck = useMemo(() => {
    const t = (lineText || shot.dialogue || '').trim();
    if (!t) return null;
    return critiqueScriptEmotion({
      text: t,
      expectedEmotion: expectedEmotion || undefined,
      isRobotCharacter: robotCharacter,
    });
  }, [lineText, shot.dialogue, expectedEmotion, robotCharacter]);

  async function critiqueAudio(key: string, audioUrl: string, text: string, source: 'tts_dub' | 'video_audio') {
    setCritiques((c) => ({ ...c, [key]: 'loading' }));
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('moviedirector_token') : null;
      const res = await fetch('/api/voice/critique', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          audioUrl,
          source,
          text: text || undefined,
          expectedEmotion: expectedEmotion || undefined,
          isRobotCharacter: robotCharacter,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as CritiqueResponse;
      setCritiques((c) => ({ ...c, [key]: res.ok ? data : { error: data.error || `Critique failed (${res.status})` } }));
    } catch {
      setCritiques((c) => ({ ...c, [key]: { error: 'Critique failed' } }));
    }
  }

  function renderCritique(key: string) {
    const c = critiques[key];
    if (!c || c === 'loading') return null;
    if (c.error) return <p className="text-[11px] text-amber-300">{c.error}</p>;
    if (c.available === false) {
      return <p className="text-[11px] text-white/50">Audio critique unavailable: {c.reason}</p>;
    }
    const pill = c.status ? STATUS_PILL[c.status] : null;
    const next = nextStepLabel(c.recommendedAction);
    return (
      <div className="rounded-xl border border-white/10 bg-black/20 p-2 space-y-1" data-testid={`voice-critique-${key}`}>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {pill && <span className={`px-2 py-0.5 rounded-full border ${pill.className}`}>{pill.label}</span>}
          {typeof c.roboticScore === 'number' && <span className="text-white/60">Robotic {c.roboticScore}/100</span>}
          {typeof c.emotionMatchScore === 'number' && (
            <span className="text-white/60">Emotion match {c.emotionMatchScore}/100</span>
          )}
        </div>
        {c.reasons && c.reasons.length > 0 && (
          <ul className="list-disc pl-4 text-[11px] text-white/60 space-y-0.5">
            {c.reasons.slice(0, 4).map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
        {next && <p className="text-[11px] text-[var(--gold)]/90">{next}</p>}
      </div>
    );
  }

  const parsedStart = startSecText.trim() === '' ? undefined : Number(startSecText);
  const parsedEnd = endSecText.trim() === '' ? undefined : Number(endSecText);
  const timingInvalid =
    (parsedStart !== undefined && (!Number.isFinite(parsedStart) || parsedStart < 0)) ||
    (parsedEnd !== undefined && (!Number.isFinite(parsedEnd) || parsedEnd < 0)) ||
    (parsedStart !== undefined && parsedEnd !== undefined && parsedEnd <= parsedStart);

  function loadTrackForRedub(track: ShotVoiceTrack) {
    setEditingLineId(track.id);
    setSelectedCharacterId(track.characterId || '');
    setMode(track.mode === 'dub' ? 'dub' : 'vo');
    setVoiceOverride('');
    setStartSecText(typeof track.startSec === 'number' ? String(track.startSec) : '');
    setEndSecText(typeof track.endSec === 'number' ? String(track.endSec) : '');
    setCustomText(track.text);
  }

  function clearEditingTrack() {
    setEditingLineId(undefined);
    setCustomText(null);
  }

  function handleGenerate() {
    const effectiveText = (lineText || shot.dialogue || '').trim();
    void onGenerateDub(shot.id, {
      characterId: selectedCharacterId || undefined,
      lineId: editingLineId,
      text: effectiveText,
      voice: voiceOverride || undefined,
      mode,
      preserveOtherAudio: mode === 'dub' ? preserveOtherAudio : true,
      startSec: parsedStart,
      endSec: parsedEnd,
    });
  }

  return (
    <div className="director-card p-6 mb-4 rounded-3xl" data-testid={`shot-dub-picker-${shot.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <div className="font-mono text-xs text-white/50">
          {isBridge ? 'BRIDGE' : 'SHOT'} {shot.number}
        </div>
        <div className="text-[11px] text-white/40">
          {nonSpeakingSelected ? (
            <span className="text-amber-300">Non-speaking character (dialogue blocked)</span>
          ) : (
            <span>
              Voice: <strong className="text-white/70">{resolvedPreview.voiceId || 'ara'}</strong>{' '}
              <span className="text-white/30">({resolvedPreview.source})</span>
            </span>
          )}
        </div>
      </div>

      <div className="mb-2 text-white/80">{shot.description}</div>
      {shot.dialogue && (
        <div className="text-xs text-[var(--gold)]/80 mb-2">Dialogue: “{shot.dialogue}”</div>
      )}

      {/* Per-line dub controls: speaker, mode, voice override, timing window */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
        <label className="flex flex-col gap-1 text-[11px] text-white/50">
          <span>Speaker</span>
          <select
            aria-label={`Speaker for shot ${shot.number}`}
            className="director-input p-2 text-xs rounded-xl bg-black"
            value={selectedCharacterId}
            onChange={(e) => setSelectedCharacterId(e.target.value)}
          >
            <option value="">Auto / Narrator</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {isNonSpeakingCharacter(c) ? ' (non-speaking)' : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] text-white/50">
          <span>Line Mode</span>
          <select
            aria-label={`Mode for shot ${shot.number}`}
            className="director-input p-2 text-xs rounded-xl bg-black"
            value={mode}
            onChange={(e) => setMode(e.target.value === 'dub' ? 'dub' : 'vo')}
          >
            <option value="vo">VO (mix over shot audio)</option>
            <option value="dub">Dub (replace line window)</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] text-white/50">
          <span>Voice Override</span>
          <select
            aria-label={`Voice override for shot ${shot.number}`}
            className="director-input p-2 text-xs rounded-xl bg-black"
            value={voiceOverride}
            onChange={(e) => setVoiceOverride(e.target.value)}
          >
            <option value="">Locked voice (default)</option>
            {XAI_TTS_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} · {v.hint}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-1 text-[11px] text-white/50">
          <span>Window (sec, optional)</span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={0}
              step={0.1}
              placeholder="Start"
              aria-label={`Start seconds for shot ${shot.number}`}
              className="director-input p-2 text-xs rounded-xl w-1/2"
              value={startSecText}
              onChange={(e) => setStartSecText(e.target.value)}
            />
            <input
              type="number"
              min={0}
              step={0.1}
              placeholder="End"
              aria-label={`End seconds for shot ${shot.number}`}
              className="director-input p-2 text-xs rounded-xl w-1/2"
              value={endSecText}
              onChange={(e) => setEndSecText(e.target.value)}
            />
          </div>
        </div>
      </div>

      {mode === 'dub' && (
        <label className="inline-flex items-center gap-2 text-xs text-white/60 mb-3">
          <input
            type="checkbox"
            checked={preserveOtherAudio}
            onChange={(e) => setPreserveOtherAudio(e.target.checked)}
          />
          Keep shot audio outside the dub window (uncheck to replace inside window only)
        </label>
      )}

      {editingLineId && (
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--gold)] bg-[var(--gold)]/10 border border-[var(--gold)]/30 rounded-xl px-3 py-1.5 mb-2">
          <span>Re-dubbing saved line ({editingLineId}) — visuals &amp; other tracks stay untouched.</span>
          <button type="button" onClick={clearEditingTrack} className="underline text-white/80 hover:text-white">
            New line
          </button>
        </div>
      )}

      <textarea
        value={lineText}
        onChange={(e) => {
          if (editingLineId) {
            setCustomText(e.target.value);
          } else {
            onUpdateVoiceover(shot.id, e.target.value);
          }
        }}
        placeholder="Spoken line (or leave blank to use dialogue)…"
        className="director-input w-full p-4 rounded-2xl text-sm mb-3"
      />

      {/* Voice critique controls + live pre-render script check */}
      <div className="flex flex-wrap items-center gap-3 mb-2 text-[11px] text-white/50">
        <label className="inline-flex items-center gap-1.5">
          <span>Expected emotion</span>
          <select
            aria-label={`Expected emotion for shot ${shot.number}`}
            className="director-input p-1.5 text-xs rounded-xl bg-black"
            value={expectedEmotion}
            onChange={(e) => setExpectedEmotion(e.target.value)}
          >
            <option value="">Auto</option>
            {VOICE_EMOTIONS.map((emo) => (
              <option key={emo} value={emo}>
                {emo}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={robotCharacter}
            onChange={(e) => setRobotCharacter(e.target.checked)}
          />
          Robot / deadpan character
        </label>
        {shot.videoUrl && /^https:\/\//i.test(shot.videoUrl) && (
          <button
            type="button"
            onClick={() => critiqueAudio(`video-${shot.id}`, shot.videoUrl!, shot.dialogue || lineText, 'video_audio')}
            className="text-[11px] px-2.5 py-1 rounded-xl border border-white/15 text-white/70 hover:text-white hover:border-white/30"
          >
            {critiques[`video-${shot.id}`] === 'loading' ? 'Critiquing…' : 'Critique video audio'}
          </button>
        )}
      </div>
      {renderCritique(`video-${shot.id}`) && <div className="mb-2">{renderCritique(`video-${shot.id}`)}</div>}

      {scriptCheck && scriptCheck.status !== 'pass' && (
        <div className="mb-2 rounded-xl border border-amber-300/30 bg-amber-300/5 p-2 text-[11px] text-amber-200 space-y-0.5">
          {scriptCheck.reasons.map((r, i) => (
            <p key={i}>{r}</p>
          ))}
          {scriptCheck.suggestions.map((r, i) => (
            <p key={`s-${i}`} className="text-white/60">
              {r}
            </p>
          ))}
          {scriptCheck.strippedStages.length > 0 && (
            <p className="text-white/50">Will be sent to TTS as: “{scriptCheck.sanitized}”</p>
          )}
        </div>
      )}

      {timingInvalid && (
        <p className="text-xs text-amber-300 mb-2">End time must be greater than start time (non-negative seconds).</p>
      )}

      {tracks.length > 0 ? (
        <div className="space-y-2 mb-3">
          <div className="text-[10px] uppercase tracking-wider text-white/40">
            Saved voice lines on this shot ({tracks.length})
          </div>
          {tracks.map((track) => {
            const speakerName =
              (track.characterId && characters.find((c) => c.id === track.characterId)?.name) || 'Narrator';
            const windowLabel =
              typeof track.startSec === 'number' || typeof track.endSec === 'number'
                ? `${track.startSec ?? 0}s–${track.endSec ?? 'end'}s`
                : null;
            return (
              <div
                key={track.id}
                className="p-3 rounded-2xl border border-white/10 bg-black/30 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-white/90">{speakerName}</span>
                    <span className="px-2 py-0.5 rounded-full border border-white/15 text-[10px] uppercase text-white/60">
                      {track.mode}
                    </span>
                    <span className="text-white/40">voice: {track.voiceId}</span>
                    {windowLabel && <span className="text-white/40">{windowLabel}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => critiqueAudio(track.id, track.audioUrl, track.text, 'tts_dub')}
                      className="text-[11px] px-2.5 py-1 rounded-xl border border-white/15 text-white/70 hover:text-white hover:border-white/30"
                    >
                      {critiques[track.id] === 'loading' ? 'Critiquing…' : 'Critique audio'}
                    </button>
                    <button
                      type="button"
                      onClick={() => loadTrackForRedub(track)}
                      className="text-[11px] px-2.5 py-1 rounded-xl border border-white/15 text-white/70 hover:text-white hover:border-white/30"
                    >
                      Re-dub line
                    </button>
                  </div>
                </div>
                <p className="text-xs text-white/60 line-clamp-2">“{track.text}”</p>
                <audio controls src={track.audioUrl} className="w-full h-9" />
                {renderCritique(track.id)}
              </div>
            );
          })}
        </div>
      ) : (
        shot.voiceAudioUrl && (
          <div className="mb-3 space-y-1.5">
            <audio controls src={shot.voiceAudioUrl} className="w-full h-10" />
            <button
              type="button"
              onClick={() => critiqueAudio(`shot-${shot.id}`, shot.voiceAudioUrl!, lineText, 'tts_dub')}
              className="text-[11px] px-2.5 py-1 rounded-xl border border-white/15 text-white/70 hover:text-white hover:border-white/30"
            >
              {critiques[`shot-${shot.id}`] === 'loading' ? 'Critiquing…' : 'Critique audio'}
            </button>
            {renderCritique(`shot-${shot.id}`)}
          </div>
        )
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => onFillFromShot(shot.id)}
          className="btn-outline px-5 py-1.5 text-sm rounded-2xl"
        >
          FILL VO FROM SHOT
        </button>
        <button
          type="button"
          onClick={() => onPlayBrowser(shot)}
          className="btn-outline px-5 py-1.5 text-sm rounded-2xl flex items-center gap-1"
        >
          <Play className="w-3.5 h-3.5" /> PLAY (free browser)
        </button>
        <button
          type="button"
          disabled={nonSpeakingSelected || timingInvalid}
          onClick={handleGenerate}
          className="btn-gold px-6 py-1.5 text-sm rounded-2xl text-black disabled:opacity-40"
        >
          {editingLineId
            ? `RE-DUB LINE (−${speechCreditCost} cr)`
            : mode === 'dub'
              ? `DUB LINE (−${speechCreditCost} cr)`
              : `GENERATE STUDIO VOICE (−${speechCreditCost} cr)`}
        </button>
      </div>
    </div>
  );
}
