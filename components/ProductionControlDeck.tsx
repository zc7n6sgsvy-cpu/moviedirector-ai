'use client';

import React, { useMemo } from 'react';
import type { ProductionFormat, Project, ProjectType } from '@/lib/types';
import EpisodeReadinessChecklist from '@/components/EpisodeReadinessChecklist';
import TermHelp from '@/components/TermHelp';
import { SPEND_MODES, normalizeSpendMode, type SpendMode } from '@/lib/spend-modes';
import { PROJECT_TYPES } from '@/lib/types';
import {
  defaultRuntimeMinutes,
  estimateProductionQuote,
  projectTypeDescription,
  resolveEpisodeRuntimeMinutes,
  resolveRuntimeFormat,
  runtimeChoicesFor,
  suggestedEpisodeRuntimes,
  type RuntimeMinutes,
} from '@/lib/runtime-formats';
import {
  MICRO_DRAMA_LABEL,
  isMicroDramaProject,
  type EpisodeFormat,
} from '@/lib/micro-drama';

type BeatLockStatus = {
  boxesLocked: number;
  boxesTotal: number;
  beatsLocked: number;
  beatsTotal: number;
  episodeLocked: boolean;
};

type Props = {
  project: Project;
  videoEngine: string;
  genQuality: 'draft' | 'final';
  watermarkOn: boolean;
  brandWatermark?: unknown;
  beatLockStatus?: BeatLockStatus;
  sendingBrief?: boolean;
  onChangeType: (type: ProjectType) => void;
  onChangeFormat: (format: ProductionFormat) => void;
  onChangeEpisodeFormat?: (format: EpisodeFormat) => void;
  onChangeRuntime: (minutes: RuntimeMinutes) => void;
  onChangeEpisodeRuntime?: (episodeId: string, minutes: RuntimeMinutes) => void;
  onChangeSpendMode?: (mode: SpendMode) => void;
  onSendBrief: () => void;
  onLockBeats: () => void;
  onRenderEpisode: () => void;
};

export default function ProductionControlDeck({
  project,
  videoEngine,
  genQuality,
  watermarkOn,
  brandWatermark,
  beatLockStatus,
  sendingBrief,
  onChangeType,
  onChangeFormat,
  onChangeEpisodeFormat,
  onChangeRuntime,
  onChangeEpisodeRuntime,
  onChangeSpendMode,
  onSendBrief,
  onLockBeats,
  onRenderEpisode,
}: Props) {
  const episodeFormat = project.generationSettings?.episodeFormat;
  const microDrama = isMicroDramaProject(project);
  const runtimeChoices = runtimeChoicesFor(episodeFormat);
  const runtimeMinutes =
    (project.generationSettings?.runtimeMinutes as RuntimeMinutes | undefined) ||
    defaultRuntimeMinutes(project.type, project.format, episodeFormat);
  const spec = useMemo(
    () => resolveRuntimeFormat(runtimeMinutes, project.type, project.format, episodeFormat),
    [runtimeMinutes, project.type, project.format, episodeFormat]
  );
  const quote = useMemo(
    () =>
      estimateProductionQuote({
        runtimeMinutes,
        projectType: project.type,
        productionFormat: project.format,
        episodeFormat,
        engineId: videoEngine,
        quality: genQuality,
        resolution: project.generationSettings?.videoResolution,
      }),
    [runtimeMinutes, project.type, project.format, episodeFormat, videoEngine, genQuality, project.generationSettings?.videoResolution]
  );

  const episodeSuggestions = useMemo(
    () => suggestedEpisodeRuntimes(project.type, project.format, episodeFormat),
    [project.type, project.format, episodeFormat]
  );
  const episodes = project.episodes || [];
  const spendMode = normalizeSpendMode(project.generationSettings?.spendMode);

  const lockedBoxes = beatLockStatus?.boxesLocked ?? 0;
  const lockedBeats = beatLockStatus?.beatsLocked ?? 0;
  const episodeLocked = Boolean(beatLockStatus?.episodeLocked || project.generationSettings?.beatsLocked);

  return (
    <section className="mb-8 rounded-3xl border border-white/10 bg-[#0e0c12] p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[3px] text-[var(--gold)]">Production Area</div>
          <h2 className="font-display text-3xl tracking-tight">Format, runtime, and spend before you generate</h2>
          <p className="mt-2 max-w-3xl text-sm text-white/55">
            Pick the episode length first. The First AD writes beats for that runtime. Video renders only after you lock shots and click Render.
          </p>
        </div>
        <div className="text-right text-xs text-white/45">
          {microDrama ? MICRO_DRAMA_LABEL : project.format === 'show' ? 'Series' : 'Movie'} · {projectTypeDescription(project.type, runtimeMinutes, episodeFormat)}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="space-y-4">
          <div>
            <div className="mb-2 text-[11px] uppercase tracking-widest text-white/45">Format / project type</div>
            <div className="mb-3 flex flex-wrap gap-2">
              {(['movie', 'show'] as ProductionFormat[]).map((format) => (
                <button
                  key={format}
                  type="button"
                  onClick={() => onChangeFormat(format)}
                  className={`rounded-full px-4 py-1.5 text-xs uppercase tracking-widest ${
                    !microDrama && (project.format || 'movie') === format ? 'bg-[var(--gold)] text-black' : 'btn-outline'
                  }`}
                >
                  {format === 'show' ? 'Series' : 'Movie'}
                </button>
              ))}
              {onChangeEpisodeFormat && (
                <button
                  type="button"
                  onClick={() => onChangeEpisodeFormat('micro-drama')}
                  className={`rounded-full px-4 py-1.5 text-xs uppercase tracking-widest ${
                    microDrama ? 'bg-[var(--gold)] text-black' : 'btn-outline'
                  }`}
                >
                  {MICRO_DRAMA_LABEL}
                </button>
              )}
            </div>
            {microDrama && (
              <p className="mb-3 text-xs text-white/50">
                Vertical 9:16 · 1–2 minute episodes · hook in the first seconds · cliffhanger carries locked cast and voice into the next episode.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {PROJECT_TYPES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => onChangeType(item.value)}
                  className={`rounded-full px-3 py-1.5 text-xs ${
                    project.type === item.value ? 'bg-[var(--gold)] text-black' : 'btn-outline'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] uppercase tracking-widest text-white/45">Runtime length</div>
            <div className="flex flex-wrap gap-2">
              {runtimeChoices.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  onClick={() => onChangeRuntime(minutes)}
                  className={`rounded-full px-4 py-2 text-sm ${
                    runtimeMinutes === minutes ? 'bg-[var(--gold)] text-black' : 'btn-outline'
                  }`}
                >
                  {minutes}m
                </button>
              ))}
            </div>
          </div>

          {onChangeEpisodeRuntime && episodes.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[11px] uppercase tracking-widest text-white/45">
                  Per-episode runtime · 3 suggested time frames
                </div>
                <div className="text-[11px] text-white/40">{episodes.length} {episodes.length === 1 ? "episode" : "episodes"}</div>
              </div>
              <div className="space-y-2.5">
                {episodes.map((ep) => {
                  const epRuntime = resolveEpisodeRuntimeMinutes(ep, project);
                  return (
                    <div
                      key={ep.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-white/90">
                          Ep {ep.number}: {ep.title || `Episode ${ep.number}`}
                        </div>
                        <div className="text-[11px] text-white/45">Target: {epRuntime}m</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {episodeSuggestions.map((opt) => (
                          <button
                            key={opt.minutes}
                            type="button"
                            title={opt.hint}
                            onClick={() => onChangeEpisodeRuntime(ep.id, opt.minutes)}
                            className={`rounded-full px-3 py-1 text-xs ${
                              epRuntime === opt.minutes ? 'bg-[var(--gold)] text-black font-medium' : 'btn-outline'
                            }`}
                          >
                            {opt.minutes}m · {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {onChangeSpendMode && (
            <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[11px] uppercase tracking-widest text-white/45">Spend mode · lowest-cost auto-route</div>
                <div className="text-[11px] text-[var(--gold)]">{SPEND_MODES.find((m) => m.id === spendMode)?.label}</div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {SPEND_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onChangeSpendMode(m.id)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      spendMode === m.id
                        ? 'border-[var(--gold)] bg-[var(--gold)]/10 text-white'
                        : 'border-white/10 bg-black/40 text-white/70 hover:border-white/25'
                    }`}
                  >
                    <div className="text-xs font-medium">{m.label}</div>
                    <div className="mt-0.5 text-[10px] text-white/50">{m.tagline}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

                    <div className="rounded-2xl border border-white/10 bg-black/40 p-4">
            <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Adapted beat spine <TermHelp term="beat-spine" /></div>
            <div className="mt-1 font-display text-2xl">
              {spec.minutes}m · {spec.formatName}
            </div>
            <p className="mt-1 text-sm text-white/70">{spec.structureLine}</p>
            <p className="mt-1 text-xs text-white/45">{spec.pacingNote}</p>
            <ol className="mt-3 grid gap-2 sm:grid-cols-2">
              {spec.acts.map((act, idx) => (
                <li key={act.id} className="rounded-xl border border-white/10 px-3 py-2 text-xs text-white/70">
                  <span className="text-[var(--gold)]">{idx + 1}. {act.label}</span>
                  <div className="mt-1 text-white/45">{act.purpose}</div>
                </li>
              ))}
            </ol>
            <div className="mt-3 text-xs text-white/45">
              {spec.beatCount} beats · {spec.targetShotCount} target shots
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--gold)]/25 bg-[var(--gold)]/5 p-4">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Estimated Budget Range</div>
          <p className="mt-1 text-xs text-white/50">{quote.estimateNote}</p>
          <div className="mt-4 space-y-3 text-sm">
            <div>
              <div className="text-[11px] uppercase tracking-widest text-white/40">First AD Agent (Script & Beats)</div>
              <div className="font-mono text-lg text-[var(--gold)]">{quote.firstAdUsdLabel}</div>
              <div className="text-xs text-white/50">
                Estimated token range {quote.firstAdTokenMin.toLocaleString()}–{quote.firstAdTokenMax.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-widest text-white/40">Estimated Shots & Total Video Length</div>
              <div className="font-mono text-lg">
                {quote.targetShotCount} shots · {spec.minutes}m assembled
              </div>
              <div className="text-xs text-white/50">~{quote.generatedVideoSeconds}s generated picture</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-widest text-white/40">Video Render Range</div>
              <div className="text-sm text-white/80">
                480p Draft ${quote.draft480UsdMin.toFixed(2)}–${quote.draft480UsdMax.toFixed(2)}
              </div>
              <div className="text-sm text-white/80">
                {quote.heroLabel} ${quote.heroUsdMin.toFixed(2)}–${quote.heroUsdMax.toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-white/40">
                Engine {videoEngine} · {genQuality} · estimate only
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-3 lg:grid-cols-3">
        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">1. Brief → First AD AI</div>
          <p className="mt-2 text-sm text-white/65">
            Sends premise, format, runtime length, and tone/notes to the First AD agent. This writes beats and a shot list. It does not render video.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-white/45">
            <li>Premise: {project.logline || 'Add a logline'}</li>
            <li>Format: {microDrama ? `${MICRO_DRAMA_LABEL} · ${project.type}` : `${project.type} · ${project.format || 'movie'}`}</li>
            <li>Runtime: {spec.minutes}m · {spec.formatName}</li>
            <li>Tone: {project.worldBible?.tone || project.generationSettings?.directorNotes || 'Director notes optional'}</li>
          </ul>
          <button
            type="button"
            onClick={onSendBrief}
            disabled={sendingBrief}
            className="btn-gold mt-4 w-full rounded-2xl px-4 py-2.5 text-sm text-black disabled:opacity-50"
          >
            {sendingBrief ? 'Sending brief…' : 'Send Brief to First AD → Build Beats & Shot List'}
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">2. Lock Beats & Shots</div>
          <p className="mt-2 text-sm text-white/65">
            Refine 3-Box and Pro Beats, pin locks, then freeze the shot list before any render budget is spent.
          </p>
          <div className="mt-3 text-xs text-white/50">
            3-Box locks: {lockedBoxes}/{beatLockStatus?.boxesTotal ?? 3}
            <br />
            Pro Beat pins: {lockedBeats}/{beatLockStatus?.beatsTotal ?? 0}
            <br />
            Episode lock: {episodeLocked ? 'Locked' : 'Open for revision'}
          </div>
          <button
            type="button"
            onClick={onLockBeats}
            className="btn-outline mt-4 w-full rounded-2xl px-4 py-2.5 text-sm"
          >
            {episodeLocked ? 'Beats locked — keep refining pins' : 'Lock Beats & Shots'}
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 p-4">
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">3. Render Whole Episode</div>
          <p className="mt-2 text-sm text-white/65">
            Sends locked shots to the Video Engine. Nothing renders until you confirm in the review step.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-white/45">
            <li>Boarded shots: {project.shots?.length || 0} · target {quote.targetShotCount}</li>
            <li>Engine: {videoEngine}</li>
            <li>Brand Watermark: {watermarkOn ? 'On' : 'Off'}</li>
            <li>
              Live range: 480p ${quote.draft480UsdMin.toFixed(2)}–${quote.draft480UsdMax.toFixed(2)} · hero $
              {quote.heroUsdMin.toFixed(2)}–${quote.heroUsdMax.toFixed(2)}
            </li>
          </ul>
          <div className="mt-3">
            <EpisodeReadinessChecklist
              project={project}
              brandWatermark={brandWatermark}
              renderWatermarkOn={watermarkOn}
              compact
            />
          </div>
          <button
            type="button"
            onClick={onRenderEpisode}
            className="btn-gold mt-4 w-full rounded-2xl px-4 py-2.5 text-sm text-black"
          >
            Render Whole Episode
          </button>
        </div>
      </div>
    </section>
  );
}
