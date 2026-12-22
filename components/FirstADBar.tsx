'use client';

import React, { useMemo, useState } from 'react';
import type { ProjectIndexRow, PulseBucket } from '@/lib/studio-pulse';
import { fireFirstAdPulse, fireTrainingFeedback } from '@/lib/training-feedback';

export type FirstADMode = 'focused' | 'all';

export type FirstADContext = {
  projectTitle?: string;
  projectType?: string;
  viewLabel?: string;
  stationLabel?: string;
  shotLabel?: string;
  draftSummary?: string;
};

type Props = {
  signedIn?: boolean;
  token?: string | null;
  projectId?: string | null;
  open: boolean;
  mode: FirstADMode;
  context: FirstADContext;
  index: ProjectIndexRow[];
  onOpenChange: (open: boolean) => void;
  onModeChange: (mode: FirstADMode) => void;
  onBuildFromSentence: () => void;
  onTightenCliffhanger: () => void;
  onResumeNextShot: () => void;
  onJumpProject: (projectId: string, bucket: PulseBucket) => void;
};

export default function FirstADBar({
  signedIn,
  token,
  projectId,
  open,
  mode,
  context,
  index,
  onOpenChange,
  onModeChange,
  onBuildFromSentence,
  onTightenCliffhanger,
  onResumeNextShot,
  onJumpProject,
}: Props) {
  const [bucketFilter, setBucketFilter] = useState<PulseBucket | 'all'>('all');
  const closest = useMemo(() => {
    return [...index].sort((a, b) => b.progressPct - a.progressPct)[0] || null;
  }, [index]);
  const visible = useMemo(() => {
    if (bucketFilter === 'all') return index;
    return index.filter((row) => row.bucket === bucketFilter);
  }, [index, bucketFilter]);

  const demo = Boolean(projectId && String(projectId).startsWith('demo-'));

  function logPulse(action: string) {
    fireFirstAdPulse(token, {
      mode,
      action,
      projectId: projectId || undefined,
      isDemo: demo,
      context,
    });
  }

  function logAccept(label: string) {
    fireTrainingFeedback(token, {
      surface: 'first_ad',
      action: 'accept',
      mode,
      projectId: projectId || undefined,
      isDemo: demo,
      chosenOutput: label,
      afterText: label,
    });
  }

  if (!signedIn) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
      {open && (
        <div className="pointer-events-auto w-[min(92vw,360px)] rounded-2xl border border-white/10 bg-[#0e0c12] p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] uppercase tracking-[2px] text-[var(--gold)]">First AD</div>
              <div className="text-sm text-white/85">{mode === 'all' ? 'All projects' : 'This screen'}</div>
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                className={`rounded-full px-2 py-1 text-[10px] ${mode === 'focused' ? 'btn-gold text-black' : 'btn-outline'}`}
                onClick={() => onModeChange('focused')}
              >
                Focused
              </button>
              <button
                type="button"
                className={`rounded-full px-2 py-1 text-[10px] ${mode === 'all' ? 'btn-gold text-black' : 'btn-outline'}`}
                onClick={() => onModeChange('all')}
              >
                All
              </button>
            </div>
          </div>

          {mode === 'focused' ? (
            <>
              <div className="mb-3 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white/65">
                <div>{context.projectTitle || 'No production open'}</div>
                <div className="mt-1 text-white/40">
                  {[context.projectType, context.viewLabel, context.stationLabel, context.shotLabel]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {context.draftSummary && (
                  <div className="mt-1 line-clamp-2 text-white/50">{context.draftSummary}</div>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1.5 text-[11px]"
                  onClick={() => {
                    logAccept('Build from 1 sentence');
                    onBuildFromSentence();
                  }}
                >
                  Build from 1 sentence
                </button>
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1.5 text-[11px]"
                  onClick={() => {
                    logAccept('Tighten cliffhanger');
                    onTightenCliffhanger();
                  }}
                >
                  Tighten cliffhanger
                </button>
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1.5 text-[11px]"
                  onClick={() => {
                    logAccept('Resume next shot');
                    onResumeNextShot();
                  }}
                >
                  Resume next shot
                </button>
                <button
                  type="button"
                  className="btn-outline rounded-full px-3 py-1.5 text-[11px]"
                  onClick={() => onModeChange('all')}
                >
                  Switch to All Projects
                </button>
              </div>
            </>
          ) : (
            <>
              {closest && (
                <div className="mb-2 rounded-xl border border-[var(--gold)]/25 bg-[var(--gold)]/5 px-3 py-2 text-xs text-white/75">
                  Closest to live: {closest.title} · {closest.progressPct}%
                </div>
              )}
              <div className="mb-2 flex flex-wrap gap-1">
                {(['all', 'needs-you', 'drafts', 'live'] as const).map((bucket) => (
                  <button
                    key={bucket}
                    type="button"
                    className={`rounded-full px-2 py-1 text-[10px] capitalize ${
                      bucketFilter === bucket ? 'btn-gold text-black' : 'btn-outline'
                    }`}
                    onClick={() => setBucketFilter(bucket)}
                  >
                    {bucket === 'needs-you' ? 'Needs you' : bucket}
                  </button>
                ))}
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto">
                {visible.length === 0 ? (
                  <div className="text-xs text-white/40">No productions in this bucket.</div>
                ) : (
                  visible.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className="flex w-full items-center justify-between rounded-xl border border-white/10 px-3 py-2 text-left"
                      onClick={() => {
                        logAccept(`Jump ${row.title}`);
                        onJumpProject(row.id, row.bucket);
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-white/90">{row.title}</span>
                        <span className="text-[10px] uppercase tracking-wide text-white/40">
                          {row.stageLabel} · {row.nextAction}
                        </span>
                      </span>
                      <span className="text-[11px] text-[var(--gold)]">{row.progressPct}%</span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
          <p className="mt-2 text-[10px] text-white/35">Planning and navigation only. No generation spend.</p>
        </div>
      )}

      <button
        type="button"
        className="pointer-events-auto rounded-full border border-white/15 bg-[#0e0c12]/95 px-4 py-2 text-sm text-white/85 shadow-lg"
        onClick={() => {
          const next = !open;
          onOpenChange(next);
          if (next) logPulse('open');
        }}
      >
        First AD
      </button>
    </div>
  );
}
