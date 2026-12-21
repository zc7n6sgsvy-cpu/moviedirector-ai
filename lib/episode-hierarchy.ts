import type { EpisodeBeat, Project, SceneBeat, Shot } from '@/lib/types';

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isShowFormat(project: Pick<Project, 'format' | 'type'>): boolean {
  return project.format === 'show' || project.type === 'sitcom';
}

export function defaultEpisode(project: Project): EpisodeBeat | undefined {
  return (project.episodes || [])[0];
}

export function scenesForEpisode(project: Project, episodeId?: string | null): SceneBeat[] {
  const scenes = project.scenes || [];
  if (!isShowFormat(project) || !episodeId) return scenes;
  const episode = (project.episodes || []).find((ep) => ep.id === episodeId);
  const ids = new Set(episode?.sceneIds || []);
  if (!ids.size) {
    return scenes.filter((scene) => scene.episodeId === episodeId);
  }
  return scenes.filter((scene) => ids.has(scene.id) || scene.episodeId === episodeId);
}

export function shotsForEpisode(project: Project, episodeId?: string | null): Shot[] {
  const shots = project.shots || [];
  if (!episodeId) return shots;
  const sceneIds = new Set(scenesForEpisode(project, episodeId).map((scene) => scene.id));
  return shots.filter((shot) => shot.episodeId === episodeId || (shot.sceneId && sceneIds.has(shot.sceneId)));
}

export function shotsForScene(project: Project, sceneId: string): Shot[] {
  const scene = (project.scenes || []).find((row) => row.id === sceneId);
  const bound = new Set(scene?.shotIds || []);
  return (project.shots || []).filter((shot) => shot.sceneId === sceneId || bound.has(shot.id));
}

function renumber(shots: Shot[]): Shot[] {
  return shots.map((shot, idx) => ({ ...shot, number: idx + 1 }));
}

export function ensureProjectHierarchy(project: Project): Project {
  const format = isShowFormat(project) ? 'show' : project.format || 'movie';
  let episodes = [...(project.episodes || [])];
  let scenes = [...(project.scenes || [])];
  let shots = [...(project.shots || [])];

  if (format === 'show' && episodes.length === 0) {
    episodes = [{ id: uid('ep'), number: 1, title: 'Pilot', sceneIds: [] }];
  }

  if (scenes.length === 0) {
    const episodeId = episodes[0]?.id;
    scenes = [
      {
        id: uid('sc'),
        number: 1,
        title: 'Scene 1',
        shotIds: [],
        episodeId,
      },
    ];
    if (episodes[0]) {
      episodes[0] = { ...episodes[0], sceneIds: [scenes[0].id] };
    }
  }

  const fallbackEpisodeId = episodes[0]?.id;
  scenes = scenes.map((scene, idx) => ({
    ...scene,
    number: scene.number || idx + 1,
    episodeId: scene.episodeId || fallbackEpisodeId,
    shotIds: scene.shotIds || [],
  }));

  if (format === 'show') {
    episodes = episodes.map((episode, idx) => {
      const owned = scenes.filter((scene) => scene.episodeId === episode.id).map((scene) => scene.id);
      const sceneIds = [...new Set([...(episode.sceneIds || []), ...owned])];
      return { ...episode, number: episode.number || idx + 1, sceneIds };
    });
  }

  const firstScene = scenes[0];
  shots = shots.map((shot) => {
    const scene =
      scenes.find((row) => row.id === shot.sceneId) ||
      scenes.find((row) => (row.shotIds || []).includes(shot.id)) ||
      firstScene;
    return {
      ...shot,
      sceneId: shot.sceneId || scene?.id,
      episodeId: shot.episodeId || scene?.episodeId || fallbackEpisodeId,
    };
  });

  scenes = scenes.map((scene) => ({
    ...scene,
    shotIds: shots.filter((shot) => shot.sceneId === scene.id).map((shot) => shot.id),
  }));

  return {
    ...project,
    format,
    episodes,
    scenes,
    shots: renumber(shots),
  };
}

export function bindShotToScene(project: Project, shotId: string, sceneId: string): Project {
  const next = ensureProjectHierarchy(project);
  const scene = (next.scenes || []).find((row) => row.id === sceneId);
  if (!scene) return next;
  const shots = (next.shots || []).map((shot) =>
    shot.id === shotId ? { ...shot, sceneId, episodeId: scene.episodeId || shot.episodeId } : shot
  );
  const scenes = (next.scenes || []).map((row) => ({
    ...row,
    shotIds: shots.filter((shot) => shot.sceneId === row.id).map((shot) => shot.id),
  }));
  return { ...next, shots, scenes };
}

export function addSceneToEpisode(project: Project, episodeId?: string | null, title?: string): Project {
  const next = ensureProjectHierarchy(project);
  const episode =
    (next.episodes || []).find((row) => row.id === episodeId) || defaultEpisode(next);
  const scene: SceneBeat = {
    id: uid('sc'),
    number: (next.scenes || []).length + 1,
    title: title || `Scene ${(next.scenes || []).length + 1}`,
    shotIds: [],
    episodeId: episode?.id,
  };
  const scenes = [...(next.scenes || []), scene];
  const episodes = (next.episodes || []).map((row) =>
    row.id === episode?.id ? { ...row, sceneIds: [...(row.sceneIds || []), scene.id] } : row
  );
  return { ...next, scenes, episodes };
}

export function addEpisodeWithCleanSlate(project: Project): Project {
  const next = ensureProjectHierarchy({ ...project, format: 'show' });
  const number = (next.episodes || []).length + 1;
  const episode: EpisodeBeat = {
    id: uid('ep'),
    number,
    title: `Episode ${number}`,
    sceneIds: [],
  };
  const withEpisode: Project = {
    ...next,
    format: 'show',
    episodes: [...(next.episodes || []), episode],
  };
  const withScene = addSceneToEpisode(withEpisode, episode.id, `Episode ${number} · Scene 1`);
  return addShotToScene(withScene, withScene.scenes?.at(-1)?.id || '', {
    description: `Episode ${number} opens on a new beat. Do not reuse the previous episode's coverage.`,
    camera: 'Wide establishing',
  });
}

export function addShotToScene(
  project: Project,
  sceneId: string,
  partial?: Partial<Shot>
): Project {
  const next = ensureProjectHierarchy(project);
  const scene = (next.scenes || []).find((row) => row.id === sceneId) || next.scenes?.[0];
  if (!scene) return next;
  const shot: Shot = {
    id: uid('sh'),
    number: (next.shots || []).length + 1,
    description: partial?.description || 'New shot. Describe exactly what we need to see and feel.',
    camera: partial?.camera || 'To be directed',
    duration: partial?.duration || 5,
    sceneId: scene.id,
    episodeId: scene.episodeId,
    characterIds: partial?.characterIds,
    environmentId: partial?.environmentId,
    imageUrl: partial?.imageUrl,
    ...partial,
  };
  const shots = [...(next.shots || []), shot];
  const scenes = (next.scenes || []).map((row) =>
    row.id === scene.id ? { ...row, shotIds: [...(row.shotIds || []), shot.id] } : row
  );
  return { ...next, shots: renumber(shots), scenes };
}

export function seedHierarchyFromShots(project: Project): Project {
  const next = ensureProjectHierarchy(project);
  if ((project.scenes || []).some((scene) => (scene.shotIds || []).length)) return next;
  const scene = next.scenes?.[0];
  if (!scene) return next;
  const shots = (next.shots || []).map((shot) => ({
    ...shot,
    sceneId: shot.sceneId || scene.id,
    episodeId: shot.episodeId || scene.episodeId,
  }));
  return ensureProjectHierarchy({ ...next, shots });
}
