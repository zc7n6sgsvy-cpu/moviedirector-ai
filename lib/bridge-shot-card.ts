/**
 * Bridge shot-card resolution helpers (pure, unit-testable).
 *
 * Two shot-card edge cases for bridge (transition) shots:
 *  1. Cast: an explicit empty cast (characterIds: [] — scenery-only bridge, or
 *     "Clear cast" on the shot card, or every Bridge Creator lock toggled off)
 *     must NOT be silently refilled from neighboring shots. Only an
 *     unset/undefined cast falls back to neighbors.
 *  2. Prompt: Bridge Creator bakes framePromptOverride / lockedFramePrompt
 *     (and the video pair). If the director later edits the shot's text on the
 *     shot card, those baked prompts are stale and must stop winning.
 */

import type { Shot } from '@/lib/types';
import { isTransitionShot, preferredBridgeCharacterIds } from '@/lib/transitions';

type CastFields = Pick<Shot, 'characterIds' | 'bridgeLockedCharacterIds'>;

/**
 * True when the shot carries an explicit cast decision: characterIds is an
 * array (including []), or Bridge Creator stored an explicit lock list
 * (bridgeLockedCharacterIds, including []).
 */
export function hasExplicitShotCast(shot: CastFields): boolean {
  return Array.isArray(shot.characterIds) || Array.isArray(shot.bridgeLockedCharacterIds);
}

/**
 * Cast for a bridge shot on the shot card.
 * - characterIds is an array (incl. [])  -> use it exactly (latest shot-card state)
 * - else bridgeLockedCharacterIds array -> use that explicit Bridge Creator lock
 * - else (unset)                         -> neighbor fallback (legacy behavior)
 */
export function resolveBridgeShotCharacterIds(shot: CastFields, from?: Shot, to?: Shot): string[] {
  if (Array.isArray(shot.characterIds)) return [...shot.characterIds];
  if (Array.isArray(shot.bridgeLockedCharacterIds)) return [...shot.bridgeLockedCharacterIds];
  return preferredBridgeCharacterIds(from, to);
}

/**
 * Neighbor cast to persist onto a bridge shot before generation, or null when
 * nothing should be written. Never writes over an explicit cast (incl. []).
 */
export function bridgeCastAutoBindPatch(
  shot: CastFields,
  from?: Shot,
  to?: Shot
): { characterIds: string[] } | null {
  if (hasExplicitShotCast(shot)) return null;
  const lockIds = preferredBridgeCharacterIds(from, to);
  return lockIds.length ? { characterIds: lockIds } : null;
}

/** Shot text fields editable on the shot card that feed frame/video prompts. */
export const SHOT_CARD_PROMPT_TEXT_FIELDS = [
  'description',
  'camera',
  'dialogue',
  'emotion',
  'actingCues',
  'cameraDetailed',
  'soundCues',
  'styleNotes',
] as const;

export type ShotCardPromptTextField = (typeof SHOT_CARD_PROMPT_TEXT_FIELDS)[number];

const OVERRIDE_KEYS = [
  'framePromptOverride',
  'lockedFramePrompt',
  'videoPromptOverride',
  'lockedVideoPrompt',
] as const;

function norm(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Apply a shot-card update. For bridge shots, when the update changes a prompt
 * text field (e.g. description) and does not itself set prompt overrides, the
 * stale baked bridge overrides/locks are cleared ('') so generation rebuilds
 * from the latest edited text. Non-bridge shots and non-text updates are
 * returned as a plain merge.
 */
export function applyShotCardEdit(shot: Shot, updates: Partial<Shot>): Shot {
  const next: Shot = { ...shot, ...updates };
  if (!isTransitionShot(shot)) return next;
  if (OVERRIDE_KEYS.some((k) => k in updates)) return next;

  const changed = SHOT_CARD_PROMPT_TEXT_FIELDS.filter(
    (f) => f in updates && norm(updates[f]) !== norm(shot[f])
  );
  if (!changed.length) return next;

  const hasBaked = OVERRIDE_KEYS.some((k) => norm(shot[k]));
  if (!hasBaked) return next;

  // Frame overrides only depend on visual text; dialogue edits still matter for
  // the bridge still if the script staged dialogue, so clear both pairs.
  next.framePromptOverride = '';
  next.lockedFramePrompt = '';
  next.videoPromptOverride = '';
  next.lockedVideoPrompt = '';
  return next;
}
