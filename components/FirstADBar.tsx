'use client';

import React, { useMemo, useState } from 'react';
import type { ProjectIndexRow, PulseBucket } from '@/lib/studio-pulse';
import { fireFirstAdPulse, fireTrainingFeedback } from '@/lib/training-feedback';
import { FIRST_AD_STARTER_QUESTIONS } from '@/lib/first-ad-knowledge';
import {
  analyzeProjectForCoach,
  type FirstAdCoachAction,
  type FirstAdCoachNextStep,
  type FirstAdCoachProject,
} from '@/lib/first-ad-coach';

export type FirstADMode = 'focused' | 'all';

export type FirstADContext = {
  projectTitle?: string;
  projectType?: string;
  viewLabel?: string;
  stationLabel?: string;
  shotLabel?: string;
  draftSummary?: string;
  runtimeMinutes?: number;
  format?: string;
};

type CoachCard = {
  kind: 'coach' | 'ideas';
  readinessSummary: string;
  nextStep: FirstAdCoachNextStep;
  ideas: string[];
};

type Props = {
  signedIn?: boolean;
  token?: string | null;
  projectId?: string | null;
  project?: FirstAdCoachProject | null;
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
  onCoachJump?: (action: FirstAdCoachAction, shotId?: string) => void;
};

export default function FirstADBar({
  signedIn,
  token,
  projectId,
  project,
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
  onCoachJump,
}: Props) {
  const [bucketFilter, setBucketFilter] = useState<PulseBucket | 'all'>('all');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [coaching, setCoaching] = useState(false);
  const [thread, setThread] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [coachCard, setCoachCard] = useState<CoachCard | null>(null);
  const [ideaCard, setIdeaCard] = useState<CoachCard | null>(null);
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

  async function askFirstAd(raw?: string) {
    const nextQuestion = (raw ?? question).trim();
    if (!nextQuestion || asking) return;
    setAsking(true);
    setQuestion('');
    setThread((prev) => [...prev, { role: 'user', content: nextQuestion }]);
    try {
      const res = await fetch('/api/first-ad/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action: 'ask',
          question: nextQuestion,
          context,
          history: thread.slice(-6),
          projectId: projectId || undefined,
          isDemo: demo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const answer =
        typeof data.answer === 'string' && data.answer.trim()
          ? data.answer.trim()
          : data.error || 'First AD could not answer that just now.';
      setThread((prev) => [...prev, { role: 'assistant', content: answer }]);
    } catch {
      setThread((prev) => [
        ...prev,
        { role: 'assistant', content: 'First AD could not answer that just now.' },
      ]);
    } finally {
      setAsking(false);
    }
  }

  async function runCoach(kind: 'coach' | 'ideas') {
    if (coaching) return;
    setCoaching(true);
    const local = analyzeProjectForCoach(project || {});
    try {
      const res = await fetch('/api/first-ad/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action: kind,
          context,
          project: project || {},
          projectId: projectId || undefined,
          isDemo: demo,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const nextStep = data.nextStep && typeof data.nextStep === 'object' ? data.nextStep : local.nextStep;
      const ideas = Array.isArray(data.ideas) && data.ideas.length ? data.ideas : local.ideas;
      const card = {
        kind,
        readinessSummary:
          typeof data.readinessSummary === 'string' ? data.readinessSummary : local.readinessSummary,
        nextStep,
        ideas,
      } as CoachCard;
      if (kind === 'coach') setCoachCard(card);
      else setIdeaCard(card);
      logPulse(kind === 'coach' ? 'coach-next-step' : 'pitch-3-ideas');
    } catch {
      const card = {
        kind,
        readinessSummary: local.readinessSummary,
        nextStep: local.nextStep,
        ideas: local.ideas,
      } as CoachCard;
      if (kind === 'coach') setCoachCard(card);
      else setIdeaCard(card);
    } finally {
      setCoaching(false);
    }
  }

  if (!signedIn) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
      {open && (
        <div className="pointer-events-auto flex max-h-[min(90vh,780px)] w-[min(92vw,400px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0e0c12] p-3 shadow-2xl">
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
            <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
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
              <div className="mb-3 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {FIRST_AD_STARTER_QUESTIONS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="rounded-full border border-white/10 px-2 py-1 text-[10px] text-white/70"
                      onClick={() => void askFirstAd(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                {thread.length > 0 && (
                  <div className="max-h-24 space-y-1.5 overflow-y-auto rounded-xl border border-white/10 bg-black/40 p-2">
                    {thread.map((turn, idx) => (
                      <div
                        key={`${turn.role}-${idx}`}
                        className={`text-[11px] leading-relaxed ${
                          turn.role === 'user' ? 'text-[var(--gold)]' : 'text-white/75'
                        }`}
                      >
                        {turn.content}
                      </div>
                    ))}
                  </div>
                )}
                {coachCard && (
                  <div className="rounded-xl border border-[var(--gold)]/30 bg-[var(--gold)]/5 p-3 space-y-2">
                    <div className="text-[10px] uppercase tracking-[2px] text-[var(--gold)]">Coach Next Step</div>
                    <div className="text-[11px] text-white/70">{coachCard.readinessSummary}</div>
                    <div className="text-sm text-white/90">{coachCard.nextStep.title}</div>
                    <div className="text-[11px] text-white/55">{coachCard.nextStep.detail}</div>
                    <button
                      type="button"
                      className="btn-gold rounded-full px-3 py-1.5 text-[11px] text-black"
                      onClick={() => {
                        logAccept(`Jump ${coachCard.nextStep.action}`);
                        onCoachJump?.(coachCard.nextStep.action, coachCard.nextStep.shotId);
                      }}
                    >
                      Jump there
                    </button>
                  </div>
                )}
                {ideaCard && (
                  <div className="rounded-xl border border-white/10 bg-black/40 p-3 space-y-2">
                    <div className="text-[10px] uppercase tracking-[2px] text-[var(--gold)]">Pitch 3 Ideas</div>
                    <ol className="list-decimal space-y-1.5 pl-4 text-[11px] text-white/75">
                      {ideaCard.ideas.slice(0, 3).map((idea) => (
                        <li key={idea}>{idea}</li>
                      ))}
                    </ol>
                  </div>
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
            </div>
            <div className="mt-2 space-y-2 border-t border-white/10 pt-2">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={coaching}
                  className="btn-gold rounded-full px-3 py-1.5 text-[11px] text-black disabled:opacity-50"
                  onClick={() => void runCoach('coach')}
                >
                  Coach Next Step
                </button>
                <button
                  type="button"
                  disabled={coaching}
                  className="btn-outline rounded-full px-3 py-1.5 text-[11px] disabled:opacity-50"
                  onClick={() => void runCoach('ideas')}
                >
                  Pitch 3 Ideas
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void askFirstAd();
                  }}
                  placeholder="Ask First AD anything…"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black px-3 py-2 text-xs text-white outline-none"
                />
                <button
                  type="button"
                  disabled={asking}
                  onClick={() => void askFirstAd()}
                  className="btn-gold rounded-xl px-3 py-2 text-xs text-black disabled:opacity-50"
                >
                  {asking ? '…' : 'Send'}
                </button>
              </div>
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
          <p className="mt-2 text-[10px] text-white/35">Planning & Q&A — no render credits spent.</p>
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
