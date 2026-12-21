'use client';

import React from 'react';
import type { EpisodeBeat, Project, SceneBeat } from '@/lib/types';

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export default function ShowMovieBoard({
  project,
  onChange,
}: {
  project: Project;
  onChange: (next: Project) => void;
}) {
  const format = project.format || (project.type === 'sitcom' ? 'show' : 'movie');
  const scenes = project.scenes || [];
  const episodes = project.episodes || [];

  function addScene() {
    const scene: SceneBeat = {
      id: uid(),
      number: scenes.length + 1,
      title: `Scene ${scenes.length + 1}`,
      shotIds: [],
    };
    onChange({ ...project, format, scenes: [...scenes, scene] });
  }

  function addEpisode() {
    const episode: EpisodeBeat = {
      id: uid(),
      number: episodes.length + 1,
      title: `Episode ${episodes.length + 1}`,
      sceneIds: [],
    };
    onChange({ ...project, format: 'show', episodes: [...episodes, episode] });
  }

  return (
    <div className="mb-8 rounded-3xl border border-white/10 bg-[#0e0c12] p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="marquee-kicker mb-1">{format === 'show' ? 'Series board' : 'Feature board'}</div>
          <h3 className="font-display text-2xl">{format === 'show' ? 'Episodes & scenes' : 'Scenes'}</h3>
        </div>
        <div className="flex gap-2">
          {format === 'show' && (
            <button type="button" onClick={addEpisode} className="btn-outline rounded-full px-4 py-1.5 text-sm">Add episode</button>
          )}
          <button type="button" onClick={addScene} className="btn-gold rounded-full px-4 py-1.5 text-sm">Add scene</button>
        </div>
      </div>

      {format === 'show' && (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {episodes.map((ep) => (
            <div key={ep.id} className="rounded-2xl border border-white/10 p-4">
              <input
                value={ep.title}
                onChange={(e) =>
                  onChange({
                    ...project,
                    episodes: episodes.map((row) => (row.id === ep.id ? { ...row, title: e.target.value } : row)),
                  })
                }
                className="director-input w-full rounded-xl px-3 py-2"
              />
              <div className="mt-2 text-xs text-white/40">Episode {ep.number}</div>
            </div>
          ))}
          {episodes.length === 0 && <p className="text-sm text-white/45">No episodes yet. Add the pilot.</p>}
        </div>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {scenes.map((scene) => (
          <div key={scene.id} className="rounded-2xl border border-white/10 p-4">
            <input
              value={scene.title}
              onChange={(e) =>
                onChange({
                  ...project,
                  scenes: scenes.map((row) => (row.id === scene.id ? { ...row, title: e.target.value } : row)),
                })
              }
              className="director-input w-full rounded-xl px-3 py-2"
            />
            <div className="mt-2 text-xs text-white/40">
              Scene {scene.number} · {(scene.shotIds || []).length} bound shots
            </div>
            <button
              type="button"
              className="mt-2 text-xs text-[var(--gold)]"
              onClick={() => {
                const unbound = project.shots.find((s) => !s.sceneId);
                if (!unbound) return;
                onChange({
                  ...project,
                  shots: project.shots.map((s) => (s.id === unbound.id ? { ...s, sceneId: scene.id } : s)),
                  scenes: scenes.map((row) =>
                    row.id === scene.id ? { ...row, shotIds: [...(row.shotIds || []), unbound.id] } : row
                  ),
                });
              }}
            >
              Bind next unbound shot
            </button>
          </div>
        ))}
        {scenes.length === 0 && <p className="text-sm text-white/45">Break the feature into scenes, then bind shots.</p>}
      </div>
    </div>
  );
}
