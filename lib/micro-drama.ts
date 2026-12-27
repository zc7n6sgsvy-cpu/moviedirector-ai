/**
 * Specialized Micro drama build on the existing episode flow.
 * Reuses the micro-drama-cliffhanger script preset, 9:16 framing, and locked cast/voice.
 */

import { canvasSize, type AspectRatio } from '@/lib/aspect-ratio';
import { getScriptPreset } from '@/lib/script-presets';
import type { GenerationSettings, Project, Shot } from '@/lib/types';
import {
  MICRO_DRAMA_RUNTIME_MINUTES,
  defaultRuntimeMinutes,
  isMicroDramaRuntimeMinutes,
  resolveRuntimeFormat,
  type MicroDramaRuntimeMinutes,
  type RuntimeFormatSpec,
} from '@/lib/runtime-formats';

export const MICRO_DRAMA_EPISODE_FORMAT = 'micro-drama' as const;
export const MICRO_DRAMA_PRESET_ID = 'micro-drama-cliffhanger' as const;
export const MICRO_DRAMA_LABEL = 'Micro drama';
export const MICRO_DRAMA_ASPECT_RATIO: AspectRatio = '9:16';
export const MICRO_DRAMA_DEFAULT_RUNTIME: MicroDramaRuntimeMinutes = 2;

export type EpisodeFormat = 'standard' | typeof MICRO_DRAMA_EPISODE_FORMAT;

export function isMicroDramaEpisodeFormat(value: unknown): value is typeof MICRO_DRAMA_EPISODE_FORMAT {
  return value === MICRO_DRAMA_EPISODE_FORMAT;
}

export function isMicroDramaProject(
  project:
    | {
        generationSettings?: { episodeFormat?: unknown } | null;
      }
    | null
    | undefined
): boolean {
  return isMicroDramaEpisodeFormat(project?.generationSettings?.episodeFormat);
}

export function microDramaRuntimeMinutes(value: unknown): MicroDramaRuntimeMinutes {
  return isMicroDramaRuntimeMinutes(value) ? value : MICRO_DRAMA_DEFAULT_RUNTIME;
}

export function resolveMicroDramaRuntime(value: unknown): RuntimeFormatSpec {
  return resolveRuntimeFormat(microDramaRuntimeMinutes(value), 'film', 'show', MICRO_DRAMA_EPISODE_FORMAT);
}

export function microDramaPromptBlock(runtimeMinutes?: unknown): string {
  const preset = getScriptPreset(MICRO_DRAMA_PRESET_ID);
  const spec = resolveMicroDramaRuntime(runtimeMinutes);
  const beats = preset.proBeats
    .map((beat) => `- ${beat.label}${beat.timing ? ` (${beat.timing})` : ''}: ${beat.role}`)
    .join('\n');
  return [
    `Episode format: ${MICRO_DRAMA_LABEL}.`,
    `Preset: ${preset.label}. ${preset.blurb}`,
    `Frame: vertical ${MICRO_DRAMA_ASPECT_RATIO}. Runtime: ${spec.minutes} minute${spec.minutes === 1 ? '' : 's'} (${spec.minutes * 60}s).`,
    'Open on conflict in the first seconds. No establishing walk.',
    'Cut on a world-action cliffhanger before the reaction.',
    'Carry the locked cast likeness and locked character voices into the next episode.',
    'Pro Beats:',
    beats,
  ].join('\n');
}

export function microDramaContinuityDirective(): string {
  return [
    `Vertical ${MICRO_DRAMA_ASPECT_RATIO} micro drama framing.`,
    'Hook in the first seconds with a sound-off conflict image.',
    'Keep locked cast likeness and locked character voices.',
    'End on a cliffhanger that carries the same cast and voices into the next episode.',
  ].join(' ');
}

type MicroDramaSettingsInput = GenerationSettings | null | undefined;

export function applyMicroDramaSettings(
  settings: MicroDramaSettingsInput,
  runtimeMinutes?: unknown
): GenerationSettings {
  const nextRuntime = microDramaRuntimeMinutes(runtimeMinutes ?? settings?.runtimeMinutes);
  return {
    ...settings,
    episodeFormat: MICRO_DRAMA_EPISODE_FORMAT,
    scriptPresetId: MICRO_DRAMA_PRESET_ID,
    aspectRatio: MICRO_DRAMA_ASPECT_RATIO,
    runtimeMinutes: nextRuntime,
    spendMode: settings?.spendMode || 'reserve',
  };
}

export function clearMicroDramaSettings(
  settings: MicroDramaSettingsInput,
  projectType?: string | null,
  productionFormat?: string | null
): GenerationSettings {
  const next: GenerationSettings = { ...(settings || {}) };
  delete next.episodeFormat;
  if (next.scriptPresetId === MICRO_DRAMA_PRESET_ID) delete next.scriptPresetId;
  next.runtimeMinutes = defaultRuntimeMinutes(projectType, productionFormat);
  return next;
}

export function applyMicroDramaBuild<T extends Partial<Project>>(project: T, runtimeMinutes?: unknown): T {
  return {
    ...project,
    format: 'show',
    generationSettings: applyMicroDramaSettings(project.generationSettings, runtimeMinutes),
  };
}

export function planMicroDramaShots(input: {
  premise: string;
  runtimeMinutes?: unknown;
  characterIds?: string[];
}): Array<Omit<Shot, 'id'>> {
  const spec = resolveMicroDramaRuntime(input.runtimeMinutes);
  const preset = getScriptPreset(MICRO_DRAMA_PRESET_ID);
  const premise = String(input.premise || 'the conflict').trim() || 'the conflict';
  const cameras = [
    'Vertical close-up, sound-off conflict',
    'Tight punch-in medium',
    'Intimate close-up',
    'Reaction close-up',
    'World-action insert',
    'Unpaid reaction hold',
  ];
  const beats = preset.proBeats;
  return Array.from({ length: spec.targetShotCount }, (_, index) => {
    const beat = beats[Math.min(beats.length - 1, Math.floor((index / spec.targetShotCount) * beats.length))];
    const isHook = index === 0;
    const isCliff = index === spec.targetShotCount - 1;
    return {
      number: index + 1,
      description: isHook
        ? `0–5s hook: sound-off conflict first image — ${premise.slice(0, 90)}`
        : isCliff
          ? `Cliffhanger: world-action cut before the reaction. Carry locked cast and voice into the next episode — ${premise.slice(0, 70)}`
          : `Shot ${index + 1} · ${beat.label}: ${premise.slice(0, 90)}`,
      camera: cameras[Math.min(cameras.length - 1, Math.floor((index / spec.targetShotCount) * cameras.length))],
      duration: isHook || isCliff ? 5 : spec.avgShotSeconds,
      emotion: isHook ? 'Immediate conflict' : isCliff ? 'Unpaid shock' : 'Rising cost',
      actingCues: 'Readable silent reaction, locked cast likeness',
      cameraDetailed: 'Vertical 9:16 close coverage. No establishing walk.',
      characterIds: input.characterIds?.length ? [...input.characterIds] : undefined,
    };
  });
}

export function microDramaExportFrame(runtimeMinutes?: unknown): {
  aspectRatio: AspectRatio;
  width: number;
  height: number;
  runtimeMinutes: MicroDramaRuntimeMinutes;
} {
  const spec = resolveMicroDramaRuntime(runtimeMinutes);
  const size = canvasSize(MICRO_DRAMA_ASPECT_RATIO);
  return {
    aspectRatio: MICRO_DRAMA_ASPECT_RATIO,
    width: size.width,
    height: size.height,
    runtimeMinutes: spec.minutes as MicroDramaRuntimeMinutes,
  };
}

export { MICRO_DRAMA_RUNTIME_MINUTES };
