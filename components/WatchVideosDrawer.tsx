'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { Download, Film, Scissors, X } from 'lucide-react';
import { downloadShotClip } from '@/components/ShotClipPreview';
import type { ProjectVideoLibrary } from '@/lib/studio-view';

type Props = {
  open: boolean;
  fullLabel: string;
  library: ProjectVideoLibrary;
  focusVideoId?: string | null;
  posterUrl?: string;
  onClose: () => void;
  onWatchInScreeningRoom: (shotId: string) => void;
  onJumpToScene: (sceneId: string, shotId?: string) => void;
  onJumpToAnimate: () => void;
};

function downloadMaster(url: string, label: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${label.replace(/\s+/g, '-').toLowerCase()}.mp4`;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export default function WatchVideosDrawer({
  open,
  fullLabel,
  library,
  focusVideoId,
  posterUrl,
  onClose,
  onWatchInScreeningRoom,
  onJumpToScene,
  onJumpToAnimate,
}: Props) {
  useEffect(() => {
    if (!open || !focusVideoId) return;
    const node = document.getElementById(`project-video-${focusVideoId}`);
    node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const video = node?.querySelector('video');
    if (video) {
      void video.play().catch(() => undefined);
    }
  }, [open, focusVideoId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[90] flex justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-black/70"
        aria-label="Close All Project Videos"
        onClick={onClose}
      />
      <aside
        className="relative flex h-full w-full max-w-xl flex-col border-l border-white/10 bg-[#0c0b10] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="all-project-videos-title"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div>
            <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Studio playback</div>
            <h2 id="all-project-videos-title" className="font-display text-3xl tracking-tight">
              All Project Videos
            </h2>
            <p className="mt-1 text-sm text-white/55">
              {library.totalCount} video{library.totalCount === 1 ? '' : 's'} · clips and {fullLabel.toLowerCase()} renders
            </p>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost rounded-full p-2" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto px-5 py-5">
          {library.empty ? (
            <div className="rounded-3xl border border-white/10 bg-black/30 p-6 text-center">
              <Film className="mx-auto mb-3 h-8 w-8 text-white/35" />
              <div className="font-display text-2xl">No videos yet</div>
              <p className="mt-2 text-sm text-white/60">
                Animate a boarded still on Storyboard or Clip Lab. Finished clips land here, grouped by scene, with
                {` ${fullLabel.toLowerCase()} `}
                renders after you bake the master.
              </p>
              <button type="button" onClick={onJumpToAnimate} className="btn-gold mt-5 rounded-full px-5 py-2 text-sm text-black">
                Jump to first shot ready to animate
              </button>
            </div>
          ) : (
            <>
              {library.masters.length > 0 && (
                <section>
                  <div className="mb-3 text-[10px] uppercase tracking-widest text-[var(--gold)]">
                    {fullLabel} renders
                  </div>
                  <div className="space-y-4">
                    {library.masters.map((master) => (
                      <article
                        key={master.id}
                        id={`project-video-${master.id}`}
                        className="overflow-hidden rounded-2xl border border-white/10 bg-black/40"
                      >
                        <video src={master.url} poster={posterUrl} controls playsInline preload="metadata" className="aspect-video w-full bg-black" />
                        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                          <div>
                            <div className="text-sm text-white">{master.label}</div>
                            {master.renderedAt && (
                              <div className="text-[11px] text-white/40">{new Date(master.renderedAt).toLocaleString()}</div>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Link
                              href={`/studio/editor?clip=${encodeURIComponent(master.url)}`}
                              className="btn-outline inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs"
                            >
                              <Scissors className="h-3.5 w-3.5" /> Edit
                            </Link>
                            <button
                              type="button"
                              onClick={() => downloadMaster(master.url, master.label)}
                              className="btn-outline inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs"
                            >
                              <Download className="h-3.5 w-3.5" /> Download MP4
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              <section>
                <div className="mb-3 text-[10px] uppercase tracking-widest text-[var(--gold)]">Generated scene clips</div>
                {library.groups.length === 0 ? (
                  <p className="text-sm text-white/50">No scene clips yet. Master renders are listed above.</p>
                ) : (
                  <div className="space-y-6">
                    {library.groups.map((group) => (
                      <div key={group.id}>
                        <div className="mb-2 text-sm text-white/80">
                          Scene {group.number}
                          {group.title && group.title !== `Scene ${group.number}` ? ` · ${group.title}` : ''}
                        </div>
                        <div className="space-y-4">
                          {group.clips.map((clip) => (
                            <article
                              key={clip.shotId}
                              id={`project-video-${clip.shotId}`}
                              className={`overflow-hidden rounded-2xl border bg-black/40 ${
                                focusVideoId === clip.shotId ? 'border-[var(--gold)]' : 'border-white/10'
                              }`}
                            >
                              <video
                                src={clip.videoUrl}
                                poster={clip.imageUrl}
                                controls
                                playsInline
                                autoPlay={focusVideoId === clip.shotId}
                                className="aspect-video w-full bg-black"
                              />
                              <div className="space-y-3 p-4">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-white/55">
                                  <span className="font-mono text-white/80">
                                    Scene {clip.sceneNumber} · Shot {clip.shotNumber}
                                  </span>
                                  {clip.duration ? <span>{clip.duration}s</span> : null}
                                  {clip.quality ? (
                                    <span className="rounded-full border border-white/15 px-2 py-0.5 uppercase tracking-widest">
                                      {clip.quality}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="line-clamp-2 text-sm text-white/70">{clip.description}</p>
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onWatchInScreeningRoom(clip.shotId)}
                                    className="btn-outline rounded-full px-3 py-1.5 text-xs"
                                  >
                                    Watch in Screening Room
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onJumpToScene(clip.sceneId, clip.shotId)}
                                    className="btn-outline rounded-full px-3 py-1.5 text-xs"
                                  >
                                    Jump to Scene
                                  </button>
                                  <Link
                                    href={`/studio/editor?clip=${encodeURIComponent(clip.videoUrl)}`}
                                    className="btn-outline inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs"
                                  >
                                    <Scissors className="h-3.5 w-3.5" /> Edit
                                  </Link>
                                  <button
                                    type="button"
                                    onClick={() => downloadShotClip(clip.videoUrl, clip.shotNumber)}
                                    className="btn-outline inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs"
                                  >
                                    <Download className="h-3.5 w-3.5" /> Download MP4
                                  </button>
                                </div>
                              </div>
                            </article>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
