'use client';

import React, { useMemo, useState } from 'react';
import type { Project } from '@/lib/types';
import {
  addEpisodeWithCleanSlate,
  addSceneToEpisode,
  addShotToScene,
  ensureProjectHierarchy,
  isShowFormat,
  scenesForEpisode,
  shotsForScene,
} from '@/lib/episode-hierarchy';
import { expandFourShotCoverage } from '@/lib/coverage';

export default function ShowMovieBoard({
  project,
  onChange,
  selectedEpisodeId,
  onSelectEpisode,
}: {
  project: Project;
  onChange: (next: Project) => void;
  selectedEpisodeId?: string | null;
  onSelectEpisode?: (id: string) => void;
}) {
  const hydrated = useMemo(() => ensureProjectHierarchy(project), [project]);
  const format = isShowFormat(hydrated) ? 'show' : 'movie';
  const episodes = hydrated.episodes || [];
  const [localEpisodeId, setLocalEpisodeId] = useState(episodes[0]?.id || '');
  const episodeId = selectedEpisodeId || localEpisodeId || episodes[0]?.id;
  const scenes = scenesForEpisode(hydrated, episodeId);

  function commit(next: Project) {
    onChange(ensureProjectHierarchy(next));
  }

  function selectEpisode(id: string) {
    setLocalEpisodeId(id);
    onSelectEpisode?.(id);
  }

  return (
    <div className="mb-8 rounded-3xl border border-white/10 bg-[#0e0c12] p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker mb-1">{format === 'show' ? 'Series board' : 'Feature board'}</div>
          <h3 className="font-display text-2xl">{format === 'show' ? 'Episodes → scenes → shots' : 'Scenes → shots'}</h3>
        </div>
        <div className="flex gap-2">
          {format === 'show' && (
            <button
              type="button"
              onClick={() => {
                const next = addEpisodeWithCleanSlate(hydrated);
                commit(next);
                const created = next.episodes?.at(-1);
                if (created) selectEpisode(created.id);
              }}
              className="btn-outline rounded-full px-4 py-1.5 text-sm"
            >
              Add episode
            </button>
          )}
          <button
            type="button"
            onClick={() => commit(addSceneToEpisode(hydrated, episodeId))}
            className="btn-gold rounded-full px-4 py-1.5 text-sm"
          >
            Add scene
          </button>
        </div>
      </div>

      {format === 'show' && (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {episodes.map((ep) => (
            <button
              key={ep.id}
              type="button"
              onClick={() => selectEpisode(ep.id)}
              className={`rounded-2xl border p-4 text-left ${episodeId === ep.id ? 'border-[var(--gold)]' : 'border-white/10'}`}
            >
              <input
                value={ep.title}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) =>
                  commit({
                    ...hydrated,
                    episodes: episodes.map((row) => (row.id === ep.id ? { ...row, title: e.target.value } : row)),
                  })
                }
                className="director-input w-full rounded-xl px-3 py-2"
              />
              <div className="mt-2 text-xs text-white/40">
                Episode {ep.number} · {scenesForEpisode(hydrated, ep.id).length} scenes
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 grid gap-3">
        {scenes.map((scene) => {
          const shots = shotsForScene(hydrated, scene.id);
          const lockedStill = shots.find((shot) => shot.imageUrl);
          return (
            <div key={scene.id} className="rounded-2xl border border-white/10 p-4">
              <input
                value={scene.title}
                onChange={(e) =>
                  commit({
                    ...hydrated,
                    scenes: (hydrated.scenes || []).map((row) =>
                      row.id === scene.id ? { ...row, title: e.target.value } : row
                    ),
                  })
                }
                className="director-input w-full rounded-xl px-3 py-2"
              />
              <div className="mt-2 text-xs text-white/40">
                Scene {scene.number} · {shots.length} shots
              </div>
              <div className="mt-3 space-y-2">
                {shots.map((shot) => (
                  <div key={shot.id} className="rounded-xl border border-white/10 px-3 py-2 text-sm text-white/75">
                    Shot {shot.number}: {shot.description}
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1 text-xs"
                  onClick={() => commit(addShotToScene(hydrated, scene.id))}
                >
                  Add shot to this scene
                </button>
                {lockedStill && (
                  <button
                    type="button"
                    className="btn-gold rounded-full px-3 py-1 text-xs text-black"
                    onClick={() => commit(expandFourShotCoverage(hydrated, lockedStill.id))}
                  >
                    4-shot coverage
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {scenes.length === 0 && <p className="text-sm text-white/45">Add a scene to start boarding this episode.</p>}
      </div>
    </div>
  );
}
