'use client';

import React from 'react';
import Link from 'next/link';
import EpisodeReadinessChecklist from '@/components/EpisodeReadinessChecklist';
import ScreeningRoomPlayer from '@/components/ScreeningRoomPlayer';
import type { BrandWatermarkSettings } from '@/lib/brand-watermark';
import { playSequenceLabel } from '@/lib/sequence-playback';
import type { ProjectSceneGroup } from '@/lib/studio-view';
import type { Project, Shot } from '@/lib/types';

type Props = {
  project: Project;
  fullLabel: string;
  scenes: ProjectSceneGroup[];
  shot?: Shot;
  currentShotIndex: number;
  isPlaying: boolean;
  clipCount: number;
  aspectRatio: string;
  brandWatermark: BrandWatermarkSettings;
  watermarkOn: boolean;
  onPlaySequence: () => void;
  onSelectShot: (index: number) => void;
  onVideoEnded: () => void;
  onJumpToScene: (sceneId: string, shotId?: string) => void;
  onRenderWhole: () => void;
  onRenderMaster: () => void;
  onToggleWatermark: () => void;
};

export default function FullProjectView({
  project,
  fullLabel,
  scenes,
  shot,
  currentShotIndex,
  isPlaying,
  clipCount,
  aspectRatio,
  brandWatermark,
  watermarkOn,
  onPlaySequence,
  onSelectShot,
  onVideoEnded,
  onJumpToScene,
  onRenderWhole,
  onRenderMaster,
  onToggleWatermark,
}: Props) {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[10px] uppercase tracking-[3px] text-[var(--gold)]">{fullLabel}</div>
          <div className="font-display text-4xl tracking-tight">The whole cut, in scene order</div>
          <p className="mt-2 max-w-2xl text-sm text-white/55">
            Review every scene and shot, play the sequence, check Episode Readiness, then render the master.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onPlaySequence} className="btn-gold rounded-full px-6 py-2 text-sm text-black">
            {playSequenceLabel(isPlaying, clipCount)}
          </button>
          <button
            type="button"
            onClick={onToggleWatermark}
            className={`rounded-full px-4 py-2 text-xs uppercase tracking-widest ${
              watermarkOn ? 'bg-[var(--gold)] text-black' : 'btn-outline'
            }`}
          >
            Brand Watermark: {watermarkOn ? 'On' : 'Off'}
          </button>
          <Link
            href={
              project.shots.find((row) => row.videoUrl)?.videoUrl
                ? `/studio/editor?clip=${encodeURIComponent(project.shots.find((row) => row.videoUrl)!.videoUrl!)}`
                : '/studio/editor'
            }
            className="btn-outline rounded-full px-5 py-2 text-sm"
          >
            Open Native Editor
          </Link>
          <button type="button" onClick={onRenderWhole} className="btn-gold rounded-full px-5 py-2 text-sm text-black">
            Render Whole Episode
          </button>
          <button type="button" onClick={onRenderMaster} className="btn-outline rounded-full px-5 py-2 text-sm">
            Render Master Episode
          </button>
        </div>
      </div>

      <EpisodeReadinessChecklist
        project={project}
        brandWatermark={brandWatermark}
        renderWatermarkOn={watermarkOn}
      />

      <div>
        <div className="mb-3 text-[10px] uppercase tracking-[3px] text-[var(--gold)]">Screening Room</div>
        <ScreeningRoomPlayer
          shot={shot}
          shots={project.shots}
          currentShotIndex={currentShotIndex}
          isPlaying={isPlaying}
          aspectRatio={aspectRatio}
          brandWatermark={brandWatermark}
          watermarkOn={watermarkOn}
          onSelectShot={onSelectShot}
          onVideoEnded={onVideoEnded}
        />
      </div>

      <div className="space-y-6">
        {scenes.map((scene) => (
          <section key={scene.id} className="rounded-3xl border border-white/10 bg-black/25 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Scene {scene.number}</div>
                <div className="text-lg text-white">{scene.title}</div>
              </div>
              <button
                type="button"
                onClick={() => onJumpToScene(scene.id)}
                className="btn-outline rounded-full px-3 py-1.5 text-xs"
              >
                Open Scene {scene.number}
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {scene.shots.map((row) => {
                const index = project.shots.findIndex((shotRow) => shotRow.id === row.id);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => {
                      if (index >= 0) onSelectShot(index);
                    }}
                    className={`overflow-hidden rounded-2xl border text-left ${
                      index === currentShotIndex ? 'border-[var(--gold)]' : 'border-white/10'
                    }`}
                  >
                    <div className="aspect-video bg-black">
                      {row.imageUrl ? (
                        <img src={row.imageUrl} alt="" loading="eager" className="h-full w-full object-cover" />
                      ) : row.videoUrl ? (
                        <video src={row.videoUrl} className="h-full w-full object-cover" muted playsInline />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-white/35">No frame yet</div>
                      )}
                    </div>
                    <div className="p-3">
                      <div className="font-mono text-[11px] text-white/50">
                        Shot {row.number}
                        {row.videoUrl ? ' · CLIP' : row.imageUrl ? ' · STILL' : ''}
                      </div>
                      <div className="mt-1 line-clamp-2 text-sm text-white/75">{row.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
