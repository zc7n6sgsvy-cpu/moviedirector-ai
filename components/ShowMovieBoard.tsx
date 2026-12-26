'use client';

import React, { useMemo, useState } from 'react';
import type { Project } from '@/lib/types';
import {
  addEpisodeWithCleanSlate,
  addSceneToEpisode,
  addShotToScene,
  ensureProjectHierarchy,
  insertBridgeSceneBetween,
  insertSceneAfter,
  isShowFormat,
  scenesForEpisode,
  shotsForScene,
} from '@/lib/episode-hierarchy';
import { expandFourShotCoverage } from '@/lib/coverage';
import TermHelp from '@/components/TermHelp';
import UniverseScenePicker, { type UniverseAssetPick } from '@/components/UniverseScenePicker';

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
  const [universeSceneId, setUniverseSceneId] = useState<string | null>(null);
  const episodeId = selectedEpisodeId || localEpisodeId || episodes[0]?.id;
  const scenes = scenesForEpisode(hydrated, episodeId);

  function commit(next: Project) {
    onChange(ensureProjectHierarchy(next));
  }

  function selectEpisode(id: string) {
    setLocalEpisodeId(id);
    onSelectEpisode?.(id);
  }

  function attachUniverseAssetsToScene(sceneId: string, assets: UniverseAssetPick[]) {
    if (!assets.length) return;
    const summary = assets
      .map((a) => `[${a.kind === 'location' ? 'Env' : a.kind === 'prop' ? 'Prop' : 'Cast'}: ${a.name}]`)
      .join(' ');

    const existingCharNames = new Set((hydrated.characters || []).map((c) => c.name.trim().toLowerCase()));
    const newCharacters = assets
      .filter((a) => a.kind === 'character' && !existingCharNames.has(a.name.trim().toLowerCase()))
      .map((a) => ({
        id: `char-${a.id}`,
        name: a.name,
        role: 'Universe Cast',
        description: a.description || `Pulled from Universe: ${a.name}`,
        imageUrl: a.imageUrl,
      }));

    commit({
      ...hydrated,
      characters: [...(hydrated.characters || []), ...newCharacters],
      scenes: (hydrated.scenes || []).map((row) =>
        row.id === sceneId
          ? {
              ...row,
              logline: [row.logline?.trim(), summary].filter(Boolean).join(' · '),
            }
          : row
      ),
    });
  }

  return (
    <div className="mb-8 rounded-3xl border border-white/10 bg-[#0e0c12] p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker mb-1">
            {format === 'show' ? 'Series board' : 'Feature board'}
            <TermHelp term="beat-spine" />
          </div>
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
                {ep.runtimeMinutes ? ` · ${ep.runtimeMinutes}m target` : ''}
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 grid gap-3">
        {scenes.map((scene, idx) => {
          const shots = shotsForScene(hydrated, scene.id);
          const lockedStill = shots.find((shot) => shot.imageUrl);
          const nextScene = scenes[idx + 1];
          return (
            <React.Fragment key={scene.id}>
              <div className="rounded-2xl border border-white/10 p-4">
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
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white/40">
                  <span>
                    Scene {scene.number} · {shots.length} shots
                    {scene.targetDurationSec ? ` · ${scene.targetDurationSec}s target` : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] uppercase tracking-wider text-white/35">Length:</span>
                    {[15, 30, 60, 90].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() =>
                          commit({
                            ...hydrated,
                            scenes: (hydrated.scenes || []).map((row) =>
                              row.id === scene.id ? { ...row, targetDurationSec: sec } : row
                            ),
                          })
                        }
                        className={`rounded-full px-2 py-0.5 text-[10px] ${
                          scene.targetDurationSec === sec ? 'bg-[var(--gold)] text-black font-medium' : 'border border-white/15 text-white/60'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
                {scene.logline && <div className="mt-1.5 text-xs text-white/60">{scene.logline}</div>}
                <div className="mt-3 space-y-2">
                  {shots.map((shot) => (
                    <div key={shot.id} className="rounded-xl border border-white/10 px-3 py-2 text-sm text-white/75">
                      Shot {shot.number}: {shot.description}
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn-outline rounded-full px-3 py-1 text-xs"
                    onClick={() => commit(addShotToScene(hydrated, scene.id))}
                  >
                    Add shot to this scene
                  </button>
                  <button
                    type="button"
                    className="btn-outline rounded-full px-3 py-1 text-xs"
                    onClick={() => setUniverseSceneId((cur) => (cur === scene.id ? null : scene.id))}
                  >
                    Pull from Universe
                    <TermHelp term="universe-canon" />
                  </button>
                  {lockedStill && (
                    <button
                      type="button"
                      className="btn-gold rounded-full px-3 py-1 text-xs text-black"
                      onClick={() => commit(expandFourShotCoverage(hydrated, lockedStill.id))}
                    >
                      4-shot coverage
                      <TermHelp term="four-shot-coverage" />
                    </button>
                  )}
                </div>

                {universeSceneId === scene.id && (
                  <UniverseScenePicker
                    onSelectAssets={(assets) => attachUniverseAssetsToScene(scene.id, assets)}
                    onClose={() => setUniverseSceneId(null)}
                  />
                )}
              </div>

              {nextScene && (
                <div className="flex flex-wrap items-center justify-center gap-2 py-1">
                  <span className="text-[11px] uppercase tracking-wider text-white/35">
                    Between Scene {scene.number} &amp; {nextScene.number}:
                  </span>
                  <button
                    type="button"
                    onClick={() => commit(insertBridgeSceneBetween(hydrated, scene.id, nextScene.id))}
                    className="btn-outline rounded-full px-3 py-1 text-xs"
                  >
                    Add Bridge
                    <TermHelp term="bridge" />
                  </button>
                  <button
                    type="button"
                    onClick={() => commit(insertSceneAfter(hydrated, scene.id))}
                    className="btn-outline rounded-full px-3 py-1 text-xs"
                  >
                    + New Scene here
                  </button>
                </div>
              )}
            </React.Fragment>
          );
        })}
        {scenes.length === 0 && <p className="text-sm text-white/45">Add a scene to start boarding this episode.</p>}
      </div>
    </div>
  );
}
