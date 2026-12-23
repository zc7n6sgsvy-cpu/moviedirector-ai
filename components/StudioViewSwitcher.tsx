'use client';

import React from 'react';
import Link from 'next/link';
import { Film, Play, Scissors } from 'lucide-react';
import type { ProjectSceneGroup, StudioScope } from '@/lib/studio-view';
import { watchVideosButtonLabel } from '@/lib/studio-view';

type Props = {
  scope: StudioScope;
  fullLabel: string;
  scenes: ProjectSceneGroup[];
  selectedSceneId: string | null;
  videoCount: number;
  onScope: (scope: StudioScope) => void;
  onScene: (sceneId: string) => void;
  onWatchVideos: () => void;
};

export default function StudioViewSwitcher({
  scope,
  fullLabel,
  scenes,
  selectedSceneId,
  videoCount,
  onScope,
  onScene,
  onWatchVideos,
}: Props) {
  return (
    <div className="sticky top-16 z-[70] border-b border-white/10 bg-[#0a0a0a]/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full border border-white/15 p-0.5"
            role="tablist"
            aria-label="Studio view"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'scenes'}
              onClick={() => onScope('scenes')}
              className={`rounded-full px-4 py-1.5 text-xs uppercase tracking-widest ${
                scope === 'scenes' ? 'bg-[var(--gold)] text-black' : 'text-white/65'
              }`}
            >
              Scenes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'full'}
              onClick={() => onScope('full')}
              className={`rounded-full px-4 py-1.5 text-xs uppercase tracking-widest ${
                scope === 'full' ? 'bg-[var(--gold)] text-black' : 'text-white/65'
              }`}
            >
              {fullLabel}
            </button>
          </div>

          {scope === 'scenes' && scenes.length > 0 && (
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5" aria-label="Jump to scene">
              {scenes.map((scene) => {
                const active = scene.id === selectedSceneId;
                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => onScene(scene.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-[11px] uppercase tracking-widest ${
                      active ? 'bg-white/15 text-white' : 'border border-white/15 text-white/60'
                    }`}
                    title={scene.title}
                  >
                    Scene {scene.number}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href="/studio/editor"
            className="btn-outline inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm"
          >
            <Scissors className="h-4 w-4" />
            Edit
          </Link>
          <button
            type="button"
            onClick={onWatchVideos}
            className="btn-gold inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-5 py-2 text-sm text-black"
          >
            <Film className="h-4 w-4" />
            <Play className="h-3.5 w-3.5" />
            {watchVideosButtonLabel(videoCount)}
          </button>
        </div>
      </div>
    </div>
  );
}
