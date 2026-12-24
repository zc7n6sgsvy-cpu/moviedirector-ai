'use client';

import React, { useState } from 'react';
import type { AgentEditPlan } from '@/lib/editor/types';

const CHIPS = [
  { label: 'Relight', prompt: 'relight the selected shot warm golden hour' },
  { label: 'Color Grade', prompt: 'grade the selected shot teal orange' },
  { label: 'Move Camera', prompt: 'zoom in slowly on the selected shot' },
  { label: 'Blur/Spot Edit', prompt: 'blur the selected region' },
  { label: 'Title Card', prompt: "add a red trailer title card 'COMING SOON'" },
  { label: 'Widescreen 2.35:1', prompt: 'crop to widescreen 2.35:1' },
  { label: 'Swap Person', prompt: 'swap the person in the selected shot' },
  { label: 'Change Background', prompt: 'change only the background in the selected shot' },
];

type Props = {
  disabled?: boolean;
  planning?: boolean;
  plan: AgentEditPlan | null;
  scopeLabel?: string;
  onSubmit: (prompt: string) => void;
  onApply: () => void;
  onCancel: () => void;
  /** Optional suggested prompts (genre-aware). Defaults to the standard chips. */
  chips?: Array<{ label: string; prompt: string }>;
  /** Optional prompt to pre-fill (e.g. a starter example picked on the landing screen). */
  initialPrompt?: string;
};

export default function AgentPromptBar({ disabled, planning, plan, scopeLabel, onSubmit, onApply, onCancel, chips, initialPrompt }: Props) {
  const [prompt, setPrompt] = useState(initialPrompt || '');
  const [seenInitialPrompt, setSeenInitialPrompt] = useState(initialPrompt || '');
  const suggestions = chips && chips.length ? chips : CHIPS;

  // Adopt a newly supplied starter prompt without an effect.
  if ((initialPrompt || '') !== seenInitialPrompt) {
    setSeenInitialPrompt(initialPrompt || '');
    if (initialPrompt) setPrompt(initialPrompt);
  }

  return (
    <div className="space-y-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!prompt.trim() || disabled) return;
          onSubmit(prompt.trim());
        }}
      >
        <input
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="What should change?"
          aria-label="What should change?"
          className="min-h-12 w-full rounded-full border border-white/15 bg-black/40 px-5 text-sm text-white outline-none placeholder:text-white/55"
        />
        <button type="submit" disabled={disabled || planning} className="btn-gold min-h-12 w-full rounded-full px-6 text-sm text-black">
          {planning ? 'Planning…' : 'Plan Edit'}
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        {suggestions.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={disabled}
            onClick={() => {
              setPrompt(chip.prompt);
              onSubmit(chip.prompt);
            }}
            className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-white/75"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {plan && (
        <div className="rounded-3xl border border-[var(--gold)]/40 bg-black/40 p-4">
          <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Confirm Edit Plan</div>
          {plan.needsClarification ? (
            <p className="mt-2 text-sm text-white">{plan.clarificationQuestion}</p>
          ) : (
            <>
              <p className="mt-2 text-sm text-white/85">{plan.summary}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/80">
                  {scopeLabel || 'Selected scope'}
                </span>
                <span className="rounded-full bg-[var(--gold)] px-3 py-1 text-xs font-semibold text-black">
                  {plan.executionBadge}
                </span>
              </div>
              {plan.warnings.length > 0 && (
                <ul className="mt-3 space-y-1 text-xs text-amber-200/90">
                  {plan.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              {plan.executionMode === 'preview_simulation' ? (
                <div className="mt-3 space-y-2">
                  <p className="text-xs text-white/70">
                    Untouched shots stay intact. No generative pixels are invented while the vendor key is unset.
                  </p>
                  {plan.vendorPayload && (
                    <details className="rounded-2xl border border-white/15 bg-black/30 p-3">
                      <summary className="cursor-pointer text-xs uppercase tracking-widest text-[var(--gold)]">
                        Ready-to-run edit payload
                      </summary>
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-[11px] text-white/70">
                        {JSON.stringify(plan.vendorPayload, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-2xl border border-dashed border-white/15 p-3 text-xs text-white/45">
                  Keyframe preview plate appears here before a generative spend. Local FFmpeg edits render immediately after Apply.
                </div>
              )}
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {!plan.needsClarification && (
              <button type="button" onClick={onApply} className="btn-gold rounded-full px-5 py-2 text-sm text-black">
                Apply Edit
              </button>
            )}
            <button type="button" onClick={onCancel} className="btn-outline rounded-full px-5 py-2 text-sm">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
