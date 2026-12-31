'use client';

import React from 'react';
import { TRIAL_ALLOWANCE_COPY, TRIAL_CHECKOUT_BUTTON, TRIAL_OFFER_NAME } from '@/lib/trial-copy';
import { zeroCreditHeadline, type ZeroCreditOffer } from '@/lib/zero-credit-gate';

type Props = {
  open: boolean;
  offer: ZeroCreditOffer;
  kind?: 'frame' | 'video' | 'speech' | 'render' | 'batch';
  mode?: string;
  costCredits?: number;
  busy?: boolean;
  onStartTrial: () => void;
  onUpgrade: () => void;
  onDismiss?: () => void;
};

const KIND_LABEL: Record<NonNullable<Props['kind']>, string> = {
  frame: 'Generate frame',
  video: 'Generate video',
  speech: 'Generate voice',
  render: 'Render episode',
  batch: 'Batch generate',
};

export default function ZeroCreditGate({
  open,
  offer,
  kind = 'frame',
  mode,
  costCredits,
  busy,
  onStartTrial,
  onUpgrade,
  onDismiss,
}: Props) {
  if (!open) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="zero-credit-gate"
      className="mb-4 rounded-2xl border border-[var(--gold)]/40 bg-[var(--gold)]/10 p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[220px] flex-1">
          <div className="text-[10px] uppercase tracking-[3px] text-[var(--gold)] mb-1">0 credits</div>
          <div className="font-display text-xl text-white">{zeroCreditHeadline(offer)}</div>
          <p className="mt-2 text-white/70">
            {KIND_LABEL[kind]}
            {mode ? ` · ${mode.toUpperCase()} mode` : ''}
            {typeof costCredits === 'number' ? ` · ${costCredits} credit${costCredits === 1 ? '' : 's'}` : ''}
            . This is a cost preview only — nothing is charged from this prompt.
          </p>
          {offer === 'trial' ? (
            <p className="mt-2 text-white/60">
              Start the {TRIAL_OFFER_NAME} to generate: {TRIAL_ALLOWANCE_COPY}. The $0 pre-rendered sample stays free to preview.
            </p>
          ) : (
            <p className="mt-2 text-white/60">
              Your mini-trial is already used. Open Billing to upgrade or buy credits.
            </p>
          )}
        </div>
        <div className="flex flex-col items-stretch gap-2">
          {offer === 'trial' ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStartTrial}
              className="btn-gold px-5 py-2.5 rounded-2xl text-black text-sm disabled:opacity-40"
            >
              {busy ? 'Redirecting to checkout…' : TRIAL_CHECKOUT_BUTTON}
            </button>
          ) : (
            <button
              type="button"
              onClick={onUpgrade}
              className="btn-gold px-5 py-2.5 rounded-2xl text-black text-sm"
            >
              Upgrade or buy credits
            </button>
          )}
          {onDismiss && (
            <button type="button" onClick={onDismiss} className="text-xs text-white/45 py-1">
              Keep planning
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
