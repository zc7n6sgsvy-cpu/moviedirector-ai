import type { SessionUser } from '@/lib/session';

export const ACCOUNT_REFRESH_INTERVAL_MS = 60_000;
export const ACCOUNT_MIN_GAP_MS = 5_000;

export interface RefreshCheckInput {
  hasToken: boolean;
  hidden: boolean;
  lastFetchedAt: number;
  now: number;
  force?: boolean;
  minGapMs?: number;
}

/**
 * Decides whether AppShell should fetch /api/users/me.
 * Prevents the previous 800ms polling storm while keeping balances fresh on
 * navigation, tab focus, explicit refresh events, and a gentle 60s visible cadence.
 */
export function shouldRefreshAccountSnapshot(input: RefreshCheckInput): boolean {
  if (!input.hasToken) return false;
  if (input.hidden && !input.force) return false;
  if (input.force) return true;
  const minGap = input.minGapMs ?? ACCOUNT_MIN_GAP_MS;
  if (input.lastFetchedAt <= 0) return true;
  return input.now - input.lastFetchedAt >= minGap;
}

export function sessionFingerprint(user: SessionUser | null, token: string | null): string {
  if (!user && !token) return '';
  return [
    token ? '1' : '0',
    user?.id || '',
    user?.username || '',
  ].join('|');
}
