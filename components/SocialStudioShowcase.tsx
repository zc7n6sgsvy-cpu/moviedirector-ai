'use client';

import React, { useMemo, useState } from 'react';
import type { Project } from '@/lib/types';

type Platform = {
  id: string;
  label: string;
  ratio: string;
  desc: string;
  poster: string;
  vertical?: boolean;
};

const SAMPLE_PACK = {
  title: 'The Last Pitch',
  hook: 'POV: the brief asks for truth, and the room still has to ship the cut.',
  caption: 'The Last Pitch — a night-shift creative reads the Lumina brief, then signs the frame anyway. Full episode on the repertory feed.',
  hashtags: '#MovieDirector #DirectorCut #TheLastPitch #GrokImagine',
  cta: 'Watch the full picture on MovieDirector.ai',
};

type SocialStudioShowcaseProps = {
  signedIn: boolean;
  projects: Project[];
  platforms: Platform[];
  onAuthRequired: () => void;
  onBrowseProjects: () => void;
  onOpenPublish: (project: Project) => void;
  onGenerateCut: (platform: Platform) => void;
  onCopyCaption: (project: Project, platformId: string, label: string) => void;
  onCopyPack: (project: Project) => void;
  onExportCutPlan: (project: Project) => void;
  onGenerateThumbnail: (project: Project) => void;
  captionFor: (project: Project, platformId: string) => string;
};

async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}

export default function SocialStudioShowcase({
  signedIn,
  projects,
  platforms,
  onAuthRequired,
  onBrowseProjects,
  onOpenPublish,
  onGenerateCut,
  onCopyCaption,
  onCopyPack,
  onExportCutPlan,
  onGenerateThumbnail,
  captionFor,
}: SocialStudioShowcaseProps) {
  const liveProject = projects[0] || null;
  const [packTab, setPackTab] = useState<'hook' | 'caption' | 'hashtags' | 'cta'>('hook');
  const [copied, setCopied] = useState('');

  const pack = useMemo(() => {
    if (!liveProject) return SAMPLE_PACK;
    return {
      title: liveProject.title,
      hook: liveProject.logline.slice(0, 90),
      caption: captionFor(liveProject, 'tiktok'),
      hashtags: '#MovieDirector #DirectorCut #GrokImagine',
      cta: 'Watch the full picture on the repertory feed.',
    };
  }, [captionFor, liveProject]);

  const packValue = pack[packTab];

  async function copyPackField() {
    await copyText(packValue);
    setCopied(packTab);
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-8">
      <section className="mb-12 grid items-center gap-8 lg:grid-cols-[1.05fr_0.95fr]">
        <div>
          <div className="uppercase tracking-[4px] text-xs text-[var(--gold)] mb-2">Share the cut</div>
          <h1 className="font-display text-5xl tracking-tight md:text-6xl">Social Studio</h1>
          <p className="mt-4 max-w-xl text-lg text-white/70">
            One production becomes a vertical hook, a cinema post, and a caption pack. Direct the cut once, then drop it on every feed.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              className="btn-gold rounded-full px-7 py-3 text-sm text-black"
              onClick={() => {
                if (!signedIn) {
                  onAuthRequired();
                  return;
                }
                if (liveProject) onOpenPublish(liveProject);
                else onBrowseProjects();
              }}
            >
              Build your first social drop
            </button>
            <button type="button" className="btn-outline rounded-full px-6 py-3 text-sm" onClick={onBrowseProjects}>
              Browse your films
            </button>
          </div>
        </div>
        <div className="director-card overflow-hidden rounded-3xl">
          <div className="relative">
            <video
              src="/generated/clip1.mp4"
              poster="/generated/4.jpg"
              className="aspect-video w-full bg-black object-cover"
              muted
              playsInline
              loop
              autoPlay
              controls
              preload="metadata"
            />
            <span className="example-preview-badge absolute left-3 top-3">Example Preview</span>
          </div>
        </div>
      </section>

      <section className="mb-12">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-[3px] text-white/45">Platform-optimized mockups</div>
            <h2 className="font-display text-4xl tracking-tight">Cut for each feed</h2>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {platforms.map((platform) => (
            <article key={platform.id} className="director-card overflow-hidden rounded-3xl">
              <div className={`relative bg-black ${platform.vertical ? 'mx-auto mt-4 w-[58%] overflow-hidden rounded-[1.6rem] border border-white/15' : ''}`}>
                <img
                  src={platform.poster}
                  alt=""
                  className={`w-full object-cover ${platform.vertical ? 'aspect-[9/16]' : 'aspect-video'}`}
                />
                <span className="example-preview-badge absolute left-2 top-2">Example Preview</span>
                {platform.vertical && (
                  <>
                    <div className="pointer-events-none absolute inset-x-3 top-10 h-8 rounded border border-dashed border-white/35" />
                    <div className="pointer-events-none absolute inset-x-3 bottom-16 h-10 rounded border border-dashed border-white/35" />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-3">
                      <div className="text-[11px] font-semibold text-white">Hook lands in the first second</div>
                      <div className="mt-1 text-[10px] text-white/70">Caption + CTA stay inside the safe zone</div>
                    </div>
                  </>
                )}
                {!platform.vertical && (
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 text-[11px] text-white/80">
                    Cinema frame · title, logline, watch CTA
                  </div>
                )}
              </div>
              <div className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xl font-semibold">{platform.label}</div>
                    <div className="text-sm text-[var(--cyan)]">{platform.ratio}</div>
                  </div>
                  <span className="rounded-full border border-white/15 px-2 py-1 text-[10px] uppercase tracking-wider text-white/55">
                    {platform.desc}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-gold mt-4 rounded-2xl px-5 py-2 text-sm text-black"
                  onClick={() => onGenerateCut(platform)}
                >
                  Open {platform.label} cut in Studio
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="mb-12">
        <div className="text-xs uppercase tracking-[3px] text-white/45">One production → every feed</div>
        <h2 className="mt-1 font-display text-4xl tracking-tight">Four steps from script to drop</h2>
        <div className="mt-5 grid gap-4 md:grid-cols-4">
          {[
            { step: '1', title: 'Script & Beats', image: '/generated/2.jpg' },
            { step: '2', title: 'Locked Character Frame', image: '/generated/alex-ref.jpg' },
            { step: '3', title: 'Motion Clip', image: '/generated/3.jpg' },
            { step: '4', title: 'Multi-Platform Pack', image: '/generated/4.jpg' },
          ].map((item) => (
            <div key={item.step} className="director-card overflow-hidden rounded-3xl">
              <img src={item.image} alt="" className="aspect-video w-full object-cover" />
              <div className="p-4">
                <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Step {item.step}</div>
                <div className="mt-1 font-display text-xl">{item.title}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mb-12">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-display text-4xl tracking-tight">Personal brand pack</h2>
          {!liveProject && <span className="studio-sample-badge">Studio Sample</span>}
        </div>
        <p className="mb-5 max-w-2xl text-sm text-white/60">
          {liveProject
            ? `Using ${liveProject.title}. Copy the hook, caption, hashtags, or CTA in one click.`
            : 'No production yet. This Studio Sample pack shows the drop a director copies after the cut is locked.'}
        </p>
        <div className="director-card rounded-3xl p-6">
          <div className="mb-4 flex flex-wrap gap-2">
            {(['hook', 'caption', 'hashtags', 'cta'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setPackTab(tab)}
                className={`rounded-full px-4 py-1.5 text-xs uppercase tracking-widest ${
                  packTab === tab ? 'btn-gold text-black' : 'btn-outline'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-white/80 whitespace-pre-wrap">
            {packValue}
          </div>
          <button type="button" className="btn-gold mt-4 rounded-2xl px-5 py-2 text-sm text-black" onClick={() => void copyPackField()}>
            {copied === packTab ? 'Copied' : `Copy ${packTab}`}
          </button>
        </div>
      </section>

      {liveProject && (
        <section className="mb-10">
          <h2 className="mb-4 font-display text-3xl tracking-tight">Open a film and prepare the share pack</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {projects.slice(0, 6).map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={() => onOpenPublish(proj)}
                className="director-card rounded-3xl p-6 text-left"
              >
                <div className="font-display text-3xl tracking-tight">{proj.title}</div>
                <p className="mt-2 line-clamp-2 text-sm text-white/60">{proj.logline}</p>
                <div className="mt-4 text-sm text-[var(--gold)]">Open publish desk →</div>
              </button>
            ))}
          </div>

          <div className="director-card mt-6 rounded-3xl p-6">
            <div className="mb-4 text-sm text-white/60">Caption pack for {liveProject.title}</div>
            <div className="grid gap-3 md:grid-cols-2">
              {platforms.slice(0, 4).map((plat) => (
                <button
                  key={plat.id}
                  type="button"
                  onClick={() => onCopyCaption(liveProject, plat.id, plat.label)}
                  className="rounded-2xl border border-white/10 bg-black/40 p-4 text-left text-sm hover:bg-black/60"
                >
                  <span className="font-semibold text-[var(--gold)]">{plat.label}:</span> {captionFor(liveProject, plat.id).slice(0, 120)}...
                </button>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
              <button type="button" className="btn-outline rounded-2xl px-5 py-2 text-sm" onClick={() => onGenerateThumbnail(liveProject)}>
                Generate a thumbnail frame in the studio
              </button>
              <button type="button" className="btn-gold rounded-2xl px-5 py-2 text-sm text-black" onClick={() => onCopyPack(liveProject)}>
                Copy caption pack
              </button>
              <button type="button" className="btn-outline rounded-2xl px-5 py-2 text-sm" onClick={() => onExportCutPlan(liveProject)}>
                Export cut plan
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
