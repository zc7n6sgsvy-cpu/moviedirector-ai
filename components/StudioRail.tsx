'use client';

import React from 'react';
import {
  STUDIO_STEPS,
  STUDIO_TAB_LABELS,
  nextStudioStep,
  prevStudioStep,
  stepForTab,
  type StudioStepId,
  type StudioTab,
} from '@/lib/studio-flow';

export default function StudioRail({
  activeTab,
  onTab,
}: {
  activeTab: StudioTab;
  onTab: (tab: StudioTab) => void;
}) {
  const step = stepForTab(activeTab);
  const prev = prevStudioStep(step.id);
  const next = nextStudioStep(step.id);

  return (
    <div className="border-t border-white/10">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-4 sm:px-8">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {STUDIO_STEPS.map((row) => {
            const active = row.id === step.id;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onTab(row.defaultTab)}
                className={`min-w-[148px] rounded-2xl border px-3 py-2 text-left ${
                  active ? 'border-[var(--gold)] bg-white/5' : 'border-white/10 text-white/60'
                }`}
              >
                <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Step {row.id}</div>
                <div className="text-sm text-white">{row.label}</div>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-white/55">{step.hint}</div>
          <div className="flex flex-wrap gap-2">
            {step.tabs.length > 1 &&
              step.tabs.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => onTab(tab)}
                  className={`rounded-full px-3 py-1 text-xs uppercase tracking-widest ${
                    activeTab === tab ? 'bg-[var(--gold)] text-black' : 'border border-white/15 text-white/60'
                  }`}
                >
                  {STUDIO_TAB_LABELS[tab]}
                </button>
              ))}
            {prev && (
              <button type="button" className="btn-outline rounded-full px-4 py-1 text-xs" onClick={() => onTab(prev.defaultTab)}>
                Back
              </button>
            )}
            {next && (
              <button type="button" className="btn-gold rounded-full px-4 py-1 text-xs text-black" onClick={() => onTab(next.defaultTab)}>
                Next: {next.short}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export type { StudioStepId, StudioTab };
