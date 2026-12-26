/**
 * Budget-Capped MCP Autopilot Pipeline for MovieDirector.ai.
 *
 * Lets external MCP clients (Claude, Cursor, custom agents) feed a script,
 * biography, or premise into MovieDirector.ai with:
 *   1. Deterministic Universe extraction & Cast Lock enforcement (no character drift)
 *   2. Spend Mode routing (Reserve Spend lowest-cost default / Unhinged / Full Throttle)
 *   3. Hard maxCredits ceiling that blocks runaway spend before any render step
 *   4. Automatic Bridge Gap scan + Voice Emotion pre-check before generation
 */

import { createHash } from 'node:crypto';
import { CREDIT_COSTS } from '@/lib/plans';
import {
  DEFAULT_SPEND_MODE,
  normalizeSpendMode,
  resolveSpendRoute,
  type SpendMode,
  type SpendRouteDecision,
} from '@/lib/spend-modes';
import { runScriptIntake, type ProducePackageResult } from '@/lib/script-intake';
import { critiqueScriptEmotion } from '@/lib/voice-critique';
import { scheduleAnchorFirstShots } from '@/lib/turnaround-consistency';
import {
  createUniverseFromInput,
  resolveUniverseReferences,
  type UniverseAsset,
  type UniverseData,
} from '@/lib/universe';

export const DEFAULT_AUTOPILOT_MAX_CREDITS = 500;
export const ABSOLUTE_AUTOPILOT_MAX_CREDITS = 100_000;

export type AutopilotShotPlan = {
  shotIndex: number;
  sceneNumber: number;
  sceneHeading: string;
  durationSec: number;
  prompt: string;
  isHeroShot: boolean;
  route: SpendRouteDecision;
  estimatedCredits: number;
  cumulativeCredits: number;
  withinCap: boolean;
};

export type AutopilotBudgetGuardResult = {
  ok: true;
  allowed: boolean;
  spendMode: SpendMode;
  maxCredits: number;
  spentCreditsSoFar: number;
  batchCredits: number;
  projectedTotalCredits: number;
  remainingCredits: number;
  stopReason: 'BUDGET_CAP_REACHED' | null;
  routedShots: Array<{
    index: number;
    durationSec: number;
    route: SpendRouteDecision;
    estimatedCredits: number;
  }>;
  dispatched: false;
  creditsCharged: 0;
};

function clampCreditsCap(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_AUTOPILOT_MAX_CREDITS;
  return Math.min(ABSOLUTE_AUTOPILOT_MAX_CREDITS, Math.max(10, Math.round(n)));
}

function estimateShotCredits(durationSec: number, route: SpendRouteDecision, isRetake = false): number {
  const sec = Math.min(15, Math.max(3, Math.round(durationSec || 6)));
  const perSec = route.quality === 'draft' ? CREDIT_COSTS.videoDraftPerSecond : CREDIT_COSTS.videoPerSecond;
  const base = sec * perSec + (route.quality === 'draft' ? CREDIT_COSTS.imageDraft : CREDIT_COSTS.image);
  return Math.max(1, Math.round(isRetake ? base * CREDIT_COSTS.retakeMultiplier : base));
}

export function planAutopilotPipeline(input: {
  sourceText: string;
  title?: string;
  spendMode?: unknown;
  maxCredits?: unknown;
  universe?: UniverseData | null;
  includeVoiceCritique?: boolean;
}) {
  const sourceText = String(input.sourceText || '').trim().slice(0, 250_000);
  if (!sourceText) {
    return { ok: false as const, error: 'sourceText is required' };
  }

  const spendMode = normalizeSpendMode(input.spendMode ?? DEFAULT_SPEND_MODE);
  const maxCredits = clampCreditsCap(input.maxCredits);
  const intake = runScriptIntake({ script: sourceText, mode: 'produce_package' });
  if (!intake.ok) {
    return { ok: false as const, error: intake.error };
  }

  const extracted = createUniverseFromInput({
    title: input.title || 'Autopilot Universe',
    sourceType: 'script',
    sourceText,
  });
  const activeUniverse: UniverseData | null =
    input.universe ?? (extracted.ok ? extracted.universe : null);
  const refs = activeUniverse ? resolveUniverseReferences(activeUniverse) : null;

  const pkg = intake.result.mode === 'produce_package' ? (intake.result as ProducePackageResult) : null;
  const scenes = pkg?.scenes ?? [];
  const rawShots = pkg?.suggestedShots ?? [];
  const sceneHeadingByNum = new Map(scenes.map((sc) => [sc.number, sc.heading]));
  const shots: AutopilotShotPlan[] = [];
  let cumulativeCredits = 0;
  let cappedShotCount = 0;

  const effectiveShots = rawShots.length > 0
    ? rawShots
    : scenes.map((sc) => ({ sceneNumber: sc.number, prompt: sc.heading, durationSec: 6, shotType: 'establishing' }));

  for (let i = 0; i < effectiveShots.length; i++) {
    const sh = effectiveShots[i] as { sceneNumber?: number; prompt?: string; description?: string; durationSec?: number; shotType?: string };
    const sceneNumber = Number(sh.sceneNumber) || 1;
    const durationSec = Math.min(15, Math.max(3, Math.round(Number(sh.durationSec) || 6)));
    const isHeroShot = i === 0 || /climax|hero|close/i.test(String(sh.shotType || sh.prompt || ''));
    const route = resolveSpendRoute({ mode: spendMode, isHeroShot });
    const estimatedCredits = estimateShotCredits(durationSec, route, false);
    cumulativeCredits += estimatedCredits;
    const withinCap = cumulativeCredits <= maxCredits;
    if (withinCap) cappedShotCount += 1;

    shots.push({
      shotIndex: i + 1,
      sceneNumber,
      sceneHeading: sceneHeadingByNum.get(sceneNumber) || `Scene ${sceneNumber}`,
      durationSec,
      prompt: String(sh.prompt || sh.description || sceneHeadingByNum.get(sceneNumber) || '').slice(0, 600),
      isHeroShot,
      route,
      estimatedCredits,
      cumulativeCredits,
      withinCap,
    });
  }

  const withinBudget = cumulativeCredits <= maxCredits;
  const voiceAlerts: Array<{ line: string; issueCount: number; topWarning: string }> = [];
  if (input.includeVoiceCritique !== false) {
    const dialogueCandidates = sourceText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 12 && l.length <= 240 && !/^(INT.|EXT.|FADE|CUT TO)/i.test(l))
      .slice(0, 20);
    for (const line of dialogueCandidates) {
      const crit = critiqueScriptEmotion({ text: line });
      if (crit.status !== 'pass' && crit.reasons.length > 0) {
        voiceAlerts.push({
          line: line.slice(0, 140),
          issueCount: crit.reasons.length,
          topWarning: crit.reasons[0] || 'Check delivery pacing/emotion',
        });
      }
    }
  }

  const lockedCastCount = refs?.lockedCharacters.length ?? 0;
  const lockedLocationCount = refs?.lockedLocations.length ?? 0;
  const lockedPropCount = refs?.lockedProps.length ?? 0;
  const lockWarnings: string[] = [];
  if (lockedCastCount === 0) {
    lockWarnings.push('No locked characters yet — lock lead cast in Universe Builder before rendering to prevent face/wardrobe drift.');
  }
  if (lockedLocationCount === 0) {
    lockWarnings.push('No locked locations yet — lock recurring sets/towns so backgrounds stay consistent across scenes.');
  }

  const verifiedNames = (refs?.lockedCharacters || []).map((c) => c.name);
  const anchorFirstSchedule = scheduleAnchorFirstShots(
    shots.map((sh) => ({
      id: `shot-${sh.shotIndex}`,
      storyIndex: sh.shotIndex,
      prompt: sh.prompt,
      shotType: sh.isHeroShot ? 'close-up' : 'medium',
      characterNames: pkg?.cast?.map((c) => c.name).slice(0, 3) || [],
    })),
    verifiedNames
  );

  const planHash = createHash('sha256')
    .update(JSON.stringify({ spendMode, maxCredits, shotCount: shots.length, cumulativeCredits, title: input.title || '' }))
    .digest('hex')
    .slice(0, 16);

  return {
    ok: true as const,
    planHash,
    title: input.title || activeUniverse?.title || 'Autopilot Episode Plan',
    budgetGuard: {
      spendMode,
      maxCredits,
      estimatedCredits: cumulativeCredits,
      withinBudget,
      blockedReason: withinBudget ? null : 'EXCEEDS_MAX_CREDITS',
      cappedShotCount,
      totalPlannedShots: shots.length,
      recommendedSpendMode: withinBudget ? spendMode : 'reserve',
      disclaimer: 'Credits meter generation usage and do not guarantee a specific number of finished episodes.',
    },
    universeLockSummary: {
      lockedCharacters: lockedCastCount,
      lockedLocations: lockedLocationCount,
      lockedProps: lockedPropCount,
      warnings: lockWarnings,
      promptContextReady: Boolean(refs?.promptContextBlock),
    },
    bridgePointsCount: pkg?.bridgePoints?.length ?? 0,
    voiceAlertsCount: voiceAlerts.length,
    voiceAlerts: voiceAlerts.slice(0, 8),
    sceneCount: scenes.length,
    anchorFirstSchedule,
    shots: shots.slice(0, 120),
    dispatched: false as const,
    dryRun: true as const,
    creditsCharged: 0 as const,
  };
}

export function checkAutopilotBudgetGuard(input: {
  spendMode?: unknown;
  maxCredits?: unknown;
  spentCreditsSoFar?: unknown;
  nextBatchShots: Array<{
    durationSec?: number;
    requires1080p?: boolean;
    isHeroShot?: boolean;
    requiresMultiRef?: boolean;
    isRetake?: boolean;
  }>;
}): AutopilotBudgetGuardResult {
  const spendMode = normalizeSpendMode(input.spendMode ?? DEFAULT_SPEND_MODE);
  const maxCredits = clampCreditsCap(input.maxCredits);
  const spentCreditsSoFar = Math.max(0, Math.round(Number(input.spentCreditsSoFar) || 0));

  const routedShots = (Array.isArray(input.nextBatchShots) ? input.nextBatchShots.slice(0, 100) : []).map((shot, idx) => {
    const durationSec = Math.min(15, Math.max(3, Math.round(Number(shot?.durationSec) || 6)));
    const route = resolveSpendRoute({
      mode: spendMode,
      requires1080p: Boolean(shot?.requires1080p),
      isHeroShot: Boolean(shot?.isHeroShot),
      requiresMultiRef: Boolean(shot?.requiresMultiRef),
    });
    const estimatedCredits = estimateShotCredits(durationSec, route, Boolean(shot?.isRetake));
    return { index: idx + 1, durationSec, route, estimatedCredits };
  });

  const batchCredits = routedShots.reduce((sum, s) => sum + s.estimatedCredits, 0);
  const projectedTotalCredits = spentCreditsSoFar + batchCredits;
  const allowed = projectedTotalCredits <= maxCredits;

  return {
    ok: true,
    allowed,
    spendMode,
    maxCredits,
    spentCreditsSoFar,
    batchCredits,
    projectedTotalCredits,
    remainingCredits: Math.max(0, maxCredits - projectedTotalCredits),
    stopReason: allowed ? null : 'BUDGET_CAP_REACHED',
    routedShots,
    dispatched: false,
    creditsCharged: 0,
  };
}

/**
 * Merges newly extracted Universe assets from a script/book/reference into an existing
 * Universe preview while strictly preserving every locked canonical asset.
 */
export function stageAutopilotUniverseDraft(input: {
  sourceText: string;
  title?: string;
  existingUniverse?: UniverseData | null;
}) {
  const sourceText = String(input.sourceText || '').trim().slice(0, 250_000);
  if (!sourceText) return { ok: false as const, error: 'sourceText is required' };

  const created = createUniverseFromInput({
    title: input.title || input.existingUniverse?.title || 'Autopilot Universe',
    sourceType: 'script',
    sourceText,
  });
  if (!created.ok) return { ok: false as const, error: created.error };

  const existingAssets: UniverseAsset[] = input.existingUniverse?.assets ?? [];
  const lockedByKey = new Map<string, UniverseAsset>();
  for (const asset of existingAssets) {
    if (asset.locked) {
      lockedByKey.set(`${asset.category}:${asset.name.toLowerCase()}`, asset);
    }
  }

  const mergedAssets: UniverseAsset[] = [...existingAssets];
  const existingKeys = new Set(existingAssets.map((a) => `${a.category}:${a.name.toLowerCase()}`));
  let addedCount = 0;
  let preservedLockedCount = 0;

  for (const candidate of created.universe.assets) {
    const key = `${candidate.category}:${candidate.name.toLowerCase()}`;
    if (lockedByKey.has(key)) {
      preservedLockedCount += 1;
      continue;
    }
    if (!existingKeys.has(key)) {
      mergedAssets.push(candidate);
      existingKeys.add(key);
      addedCount += 1;
    }
  }

  return {
    ok: true as const,
    title: input.title || input.existingUniverse?.title || created.universe.title,
    addedAssetsCount: addedCount,
    preservedLockedCount,
    totalAssetsCount: mergedAssets.length,
    assets: mergedAssets,
    persisted: false as const,
    dispatched: false as const,
    dryRun: true as const,
    creditsCharged: 0 as const,
  };
}
