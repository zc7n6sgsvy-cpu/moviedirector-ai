'use client';

import React, { useState } from 'react';
import { FIRST_CUT_JOURNEY_COPY } from '@/lib/first-cut';
import {
  PAID_TRIAL_DAYS,
  PAID_TRIAL_FEE_USD,
  PAID_TRIAL_MAX_STILLS,
  PAID_TRIAL_MAX_TTS_CHARS,
  PAID_TRIAL_MAX_VIDEO_SECONDS,
  PLANS,
  type PaidPlanId,
} from '@/lib/plans';

type Props = {
  open: boolean;
  onClose: () => void;
  onStartPlatformTrial: () => Promise<void>;
  onStartStripeTrial: (plan?: PaidPlanId) => Promise<void>;
  onOpenBilling: () => void;
  hasUsedTrial?: boolean;
};

const PAID_PLANS: PaidPlanId[] = ['creator', 'pro', 'studio'];

export default function TrialOfferModal({
  open,
  onClose,
  onStartStripeTrial,
  onOpenBilling,
  hasUsedTrial,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<PaidPlanId>('creator');
  if (!open) return null;

  async function run() {
    setBusy(true);
    try {
      await onStartStripeTrial(plan);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[190] flex items-center justify-center bg-black/80 p-4">
      <div className="director-card max-w-lg w-full rounded-3xl p-8 relative">
        <button onClick={onClose} className="absolute top-4 right-4 text-white/40 text-sm">
          Close
        </button>
        <div className="uppercase tracking-[3px] text-xs text-[var(--gold)] mb-2">SAMPLE READY</div>
        <div className="font-display text-3xl mb-3">Unlock the full studio</div>
        <p className="text-white/60 text-sm mb-4">{FIRST_CUT_JOURNEY_COPY.afterSample}</p>
        <ul className="text-sm text-white/70 space-y-2 mb-5">
          <li>· ${PAID_TRIAL_FEE_USD} today for {PAID_TRIAL_DAYS} days</li>
          <li>
            · Up to {PAID_TRIAL_MAX_VIDEO_SECONDS}s video, {PAID_TRIAL_MAX_STILLS} stills, and{' '}
            {PAID_TRIAL_MAX_TTS_CHARS.toLocaleString('en-US')} voice characters
          </li>
          <li>· Batch generation + more projects</li>
          <li>· Your selected plan starts on day {PAID_TRIAL_DAYS} unless you cancel</li>
          <li>· The $0 pre-rendered sample stays free to preview</li>
        </ul>
        <div className="mb-5">
          <div className="text-xs uppercase tracking-widest text-white/50 mb-2">Plan after day {PAID_TRIAL_DAYS}</div>
          <div className="grid grid-cols-3 gap-2">
            {PAID_PLANS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setPlan(id)}
                className={`rounded-2xl border px-3 py-2 text-sm ${
                  plan === id ? 'border-[var(--gold)] text-[var(--gold)]' : 'border-white/10 text-white/70'
                }`}
              >
                {PLANS[id].name}
                <span className="block text-[11px] text-white/45">${PLANS[id].priceMonthlyUsd}/mo</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <button
            disabled={busy || hasUsedTrial}
            onClick={run}
            className="btn-gold py-3 rounded-2xl text-black text-sm disabled:opacity-40"
          >
            {hasUsedTrial
              ? 'Mini-trial already used — view plans'
              : busy
                ? 'Redirecting to checkout…'
                : `Start ${PAID_TRIAL_DAYS}-day mini-trial — $${PAID_TRIAL_FEE_USD}`}
          </button>
          <button onClick={onOpenBilling} className="text-xs text-white/50 py-2">
            Compare paid plans →
          </button>
        </div>
      </div>
    </div>
  );
}
