/**
 * Read-only 0-credit gate for generate / render UI.
 * Does not charge, grant, or change trial allowances.
 */

export type ZeroCreditOffer = 'trial' | 'upgrade';

export type GenerationFundingInput = {
  creditBalance: number | null;
  cost: number;
  trialActive: boolean;
  trialTokensRemaining?: number;
  trialStillsRemaining?: number;
  firstCutFreeRemaining?: number;
};

/** True when the current wallet, paid mini-trial, or a remaining free sample can cover this spend. */
export function generationIsFunded(input: GenerationFundingInput): boolean {
  if (input.cost <= 0) return true;
  if (input.trialActive) return true;
  if (input.creditBalance == null) return true;
  if (input.creditBalance >= input.cost) return true;
  if ((input.trialTokensRemaining ?? 0) > 0) return true;
  if ((input.trialStillsRemaining ?? 0) > 0) return true;
  if ((input.firstCutFreeRemaining ?? 0) > 0) return true;
  return false;
}

export function isZeroCreditWall(input: GenerationFundingInput): boolean {
  return !generationIsFunded(input);
}

/** Trial-eligible users get the $9 checkout. Anyone who already used the trial gets the upgrade path. */
export function zeroCreditOffer(input: { hasUsedTrial: boolean; trialActive: boolean }): ZeroCreditOffer {
  if (input.trialActive) return 'upgrade';
  return input.hasUsedTrial ? 'upgrade' : 'trial';
}

export function zeroCreditHeadline(offer: ZeroCreditOffer): string {
  return offer === 'trial'
    ? 'You have 0 credits'
    : 'You have 0 credits — upgrade to keep generating';
}
