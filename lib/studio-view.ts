/**
 * Studio Scenes / Full Episode view switcher and project video library.
 * Pure helpers for labels, grouping, counts, and view-state transitions.
 */

import { isShowFormat, scenesForEpisode, shotsForEpisode, shotsForScene } from '@/lib/episode-hierarchy';
import type { StudioTab } from '@/lib/studio-flow';
import type { MasterRenderRecord, Project, Shot } from '@/lib/types';

export type StudioScope = 'scenes' | 'full';

export type StudioViewState = {
  scope: StudioScope;
  sceneId: string | null;
  tab: StudioTab;
  videosOpen: boolean;
  focusVideoId: string | null;
};

export type ProjectSceneGroup = {
  id: string;
  number: number;
  title: string;
  shots: Shot[];
};

export type ProjectVideoClip = {
  shotId: string;
  shotNumber: number;
  sceneId: string;
  sceneNumber: number;
  sceneTitle: string;
  videoUrl: string;
  imageUrl?: string;
  duration?: number;
  quality?: string;
  description: string;
};

export type ProjectMasterVideo = {
  id: string;
  url: string;
  episodeId?: string;
  renderedAt?: string;
  label: string;
};

export type ProjectVideoSceneGroup = {
  id: string;
  number: number;
  title: string;
  clips: ProjectVideoClip[];
};

export type ProjectVideoLibrary = {
  masters: ProjectMasterVideo[];
  groups: ProjectVideoSceneGroup[];
  clipCount: number;
  masterCount: number;
  totalCount: number;
  empty: boolean;
};

export const DEFAULT_STUDIO_VIEW_STATE: StudioViewState = {
  scope: 'scenes',
  sceneId: null,
  tab: 'treatment',
  videosOpen: false,
  focusVideoId: null,
};

export function fullProjectViewLabel(project: Partial<Pick<Project, 'format' | 'type'>> | null | undefined): string {
  const format = String(project?.format || '').trim().toLowerCase();
  if (format === 'movie') return 'Full Movie';
  if (format === 'show' || format === 'series' || format === 'episodic') return 'Full Episode';
  const type = String(project?.type || '').trim().toLowerCase();
  if (type === 'sitcom') return 'Full Episode';
  if (type === 'film' || type === 'commercial' || type === 'anime' || type === 'brand-fusion') return 'Full Movie';
  return 'Full Episode';
}

export function watchVideosButtonLabel(count: number): string {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return `Watch Videos (${n})`;
}

function sceneTitle(title: string | undefined, number: number): string {
  const trimmed = String(title || '').trim();
  return trimmed || `Scene ${number}`;
}

export function listProjectScenes(
  project: Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots'>>,
  episodeId?: string | null
): ProjectSceneGroup[] {
  const shots = episodeId ? shotsForEpisode(project as Project, episodeId) : project.shots || [];
  const scenes = episodeId && isShowFormat(project as Project)
    ? scenesForEpisode(project as Project, episodeId)
    : project.scenes || [];

  if (scenes.length) {
    return [...scenes]
      .sort((a, b) => (a.number || 0) - (b.number || 0))
      .map((scene, index) => {
        const number = scene.number || index + 1;
        return {
          id: scene.id,
          number,
          title: sceneTitle(scene.title, number),
          shots: shotsForScene({ ...(project as Project), shots: project.shots || [] }, scene.id).filter((shot) =>
            shots.some((row) => row.id === shot.id)
          ),
        };
      });
  }

  const byScene = new Map<string, Shot[]>();
  for (const shot of shots) {
    const key = shot.sceneId || 'scene-1';
    const list = byScene.get(key) || [];
    list.push(shot);
    byScene.set(key, list);
  }

  if (!byScene.size) {
    return [{ id: 'scene-1', number: 1, title: 'Scene 1', shots }];
  }

  return [...byScene.entries()].map(([id, grouped], index) => ({
    id,
    number: index + 1,
    title: `Scene ${index + 1}`,
    shots: grouped,
  }));
}

export function defaultSceneId(
  project: Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots'>>,
  episodeId?: string | null,
  preferred?: string | null
): string | null {
  const scenes = listProjectScenes(project, episodeId);
  if (preferred && scenes.some((scene) => scene.id === preferred)) return preferred;
  return scenes[0]?.id || null;
}

export function shotsForStudioScene(
  project: Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots'>>,
  sceneId: string | null | undefined,
  episodeId?: string | null
): Shot[] {
  const scenes = listProjectScenes(project, episodeId);
  if (!sceneId) return scenes.flatMap((scene) => scene.shots);
  return scenes.find((scene) => scene.id === sceneId)?.shots || [];
}

function masterLabel(
  project: Partial<Pick<Project, 'format' | 'type'>>,
  render: MasterRenderRecord,
  index: number
): string {
  const whole = fullProjectViewLabel(project);
  return index === 0 ? `${whole} render` : `${whole} render ${index + 1}`;
}

export function buildProjectVideoLibrary(
  project: Partial<Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots' | 'masterRenders'>>>,
  episodeId?: string | null
): ProjectVideoLibrary {
  const scenes = listProjectScenes(project, episodeId);
  const groups: ProjectVideoSceneGroup[] = scenes
    .map((scene) => ({
      id: scene.id,
      number: scene.number,
      title: scene.title,
      clips: scene.shots
        .filter((shot) => Boolean(shot.videoUrl))
        .map((shot) => ({
          shotId: shot.id,
          shotNumber: shot.number,
          sceneId: scene.id,
          sceneNumber: scene.number,
          sceneTitle: scene.title,
          videoUrl: shot.videoUrl as string,
          imageUrl: shot.imageUrl,
          duration: shot.duration,
          quality: shot.lastVideoQuality,
          description: shot.description,
        })),
    }))
    .filter((group) => group.clips.length > 0);

  const masters: ProjectMasterVideo[] = (project.masterRenders || [])
    .filter((render) => Boolean(render?.url))
    .map((render, index) => ({
      id: `master-${render.episodeId || index}-${render.url}`,
      url: render.url,
      episodeId: render.episodeId,
      renderedAt: render.renderedAt,
      label: masterLabel(project, render, index),
    }));

  const clipCount = groups.reduce((sum, group) => sum + group.clips.length, 0);
  const masterCount = masters.length;
  const totalCount = clipCount + masterCount;
  return {
    masters,
    groups,
    clipCount,
    masterCount,
    totalCount,
    empty: totalCount === 0,
  };
}

export function projectVideoCount(
  project: Partial<Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots' | 'masterRenders'>>>,
  episodeId?: string | null
): number {
  return buildProjectVideoLibrary(project, episodeId).totalCount;
}

export function firstShotReadyToAnimate(
  project: Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots'>>,
  episodeId?: string | null
): Shot | null {
  const shots = listProjectScenes(project, episodeId).flatMap((scene) => scene.shots);
  return shots.find((shot) => Boolean(shot.imageUrl) && !shot.videoUrl) || shots.find((shot) => !shot.videoUrl) || shots[0] || null;
}

export function sceneIdForShot(
  project: Partial<Pick<Project, 'format' | 'type' | 'scenes' | 'episodes' | 'shots'>>,
  shotId: string,
  episodeId?: string | null
): string | null {
  const scenes = listProjectScenes(project, episodeId);
  return scenes.find((scene) => scene.shots.some((shot) => shot.id === shotId))?.id || scenes[0]?.id || null;
}

export function selectStudioScope(state: StudioViewState, scope: StudioScope): StudioViewState {
  return { ...state, scope, videosOpen: state.videosOpen };
}

export function jumpToStudioScene(
  state: StudioViewState,
  sceneId: string,
  tab: StudioTab = 'storyboard'
): StudioViewState {
  return {
    ...state,
    scope: 'scenes',
    sceneId,
    tab,
    videosOpen: false,
    focusVideoId: null,
  };
}

export function openWatchVideos(state: StudioViewState, focusVideoId?: string | null): StudioViewState {
  return {
    ...state,
    videosOpen: true,
    focusVideoId: focusVideoId || null,
  };
}

export function closeWatchVideos(state: StudioViewState): StudioViewState {
  return { ...state, videosOpen: false, focusVideoId: null };
}

export function applyStudioTabNavigation(state: StudioViewState, tab: StudioTab): StudioViewState {
  return {
    ...state,
    scope: 'scenes',
    tab,
    videosOpen: false,
  };
}

export function watchClipNow(state: StudioViewState, shotId: string): StudioViewState {
  return openWatchVideos(state, shotId);
}
