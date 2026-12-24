/**
 * Unbacked signup trial grants default to 0. Live free trial tokens/stills are
 * only granted while vendor/partner credits remain (lib/vendor-credit-gate.ts).
 */
export const DEFAULT_TRIAL_TOKEN_GRANT = 0;
export const DEFAULT_TRIAL_STILLS_GRANT = 0;
export const DEFAULT_DAILY_TRIAL_BUDGET_USD = 25;
export const DEFAULT_TRIAL_LITE_USD_PER_SEC = 0.04;
export const DEFAULT_TRIAL_STILL_USD = 0.02;

export function trialTokenGrant(): number {
  const raw = Number(process.env.TRIAL_TOKEN_GRANT || DEFAULT_TRIAL_TOKEN_GRANT);
  return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : DEFAULT_TRIAL_TOKEN_GRANT;
}

export function trialStillsGrant(): number {
  const raw = Number(process.env.TRIAL_STILLS_GRANT || DEFAULT_TRIAL_STILLS_GRANT);
  return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : DEFAULT_TRIAL_STILLS_GRANT;
}

export function trialStillUsd(): number {
  const raw = Number(process.env.TRIAL_STILL_USD || DEFAULT_TRIAL_STILL_USD);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TRIAL_STILL_USD;
}

export function dailyTrialBudgetUsd(): number {
  const raw = Number(process.env.DAILY_TRIAL_BUDGET_USD || DEFAULT_DAILY_TRIAL_BUDGET_USD);
  return Number.isFinite(raw) ? Math.max(0, raw) : DEFAULT_DAILY_TRIAL_BUDGET_USD;
}

export function trialLiteUsdPerSec(): number {
  const raw = Number(process.env.TRIAL_LITE_USD_PER_SEC || DEFAULT_TRIAL_LITE_USD_PER_SEC);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TRIAL_LITE_USD_PER_SEC;
}

export function estimateTrialLiteUsd(durationSec: number): number {
  const seconds = Math.max(1, Math.round(durationSec || 1));
  return Math.round(seconds * trialLiteUsdPerSec() * 1000) / 1000;
}

export function utcDayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function hasPaidGenerationAccess(user: {
  plan?: string | null;
  planStatus?: string | null;
  creditBalance?: number | null;
}): boolean {
  if ((user.creditBalance ?? 0) > 0) return true;
  const plan = user.plan || 'free';
  const status = user.planStatus || 'active';
  return (plan === 'creator' || plan === 'pro' || plan === 'studio') && (status === 'active' || status === 'trialing');
}

export function isTrialLiteModel(model?: string | null): boolean {
  return Boolean(model && model.includes('1.5-lite'));
}

export function isProVideoModel(model?: string | null): boolean {
  if (!model) return false;
  if (model.includes('seedance')) return true;
  return model.includes('grok-imagine-video-1.5') && !model.includes('lite');
}
