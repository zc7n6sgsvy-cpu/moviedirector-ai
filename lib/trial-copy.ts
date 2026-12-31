/**
 * Canonical $9 / 10-day mini-trial copy.
 * Numbers come from the grant in lib/plans.ts — copy follows the grant.
 */

import {
  PAID_TRIAL_DAYS,
  PAID_TRIAL_FEE_USD,
  PAID_TRIAL_MAX_STILLS,
  PAID_TRIAL_MAX_TTS_CHARS,
  PAID_TRIAL_MAX_VIDEO_SECONDS,
} from '@/lib/plans';

export const TRIAL_ALLOWANCE_COPY =
  `up to ${PAID_TRIAL_MAX_VIDEO_SECONDS}s video, ${PAID_TRIAL_MAX_STILLS} stills, and ${PAID_TRIAL_MAX_TTS_CHARS.toLocaleString('en-US')} voice characters`;

export const TRIAL_OFFER_NAME = `$${PAID_TRIAL_FEE_USD} / ${PAID_TRIAL_DAYS}-day mini-trial`;

export const TRIAL_CHECKOUT_BUTTON = `Start ${TRIAL_OFFER_NAME}`;

export const FREE_USER_GENERATION_COPY =
  'Free directors can plan and preview the $0 pre-rendered sample. Live generation starts with the $9 / 10-day mini-trial.';

export function trialAllowanceSentence(): string {
  return `${TRIAL_OFFER_NAME}: ${TRIAL_ALLOWANCE_COPY}. Your selected plan starts on day ${PAID_TRIAL_DAYS} unless you cancel.`;
}
