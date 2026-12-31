/**
 * 6-Panel Numbered Turnaround Sheets, Sealed 4-Block Prompt Compiler,
 * and Anchor-First Shot Scheduler (GroundShot / Draw Once Dec 2026 workflow).
 *
 * Pure deterministic helpers — never modify billing, plans, or Stripe math.
 */

import {
  lockedCharacterSideDetailsRestatement,
  withCharacterReferenceSheetRules,
  withLockedCharacterSideDetails,
} from '@/lib/character-sheet-rules';

export type TurnaroundPanel = {
  number: 1 | 2 | 3 | 4 | 5 | 6;
  key: 'front_neutral' | 'side_profile' | 'back_view' | 'face_closeup' | 'outfit_callout' | 'hero_prop';
  label: string;
  directive: string;
};

export const TURNAROUND_PANELS: readonly TurnaroundPanel[] = [
  { number: 1, key: 'front_neutral', label: 'Front Neutral', directive: 'Full-body front view in neutral stance, neutral face, lips closed, eyes open, full proportions and silhouette clearly visible' },
  { number: 2, key: 'side_profile', label: 'Side Profile', directive: 'Full-body 90-degree side profile showing nose bridge, jawline, hair volume, posture, and coat/armor depth' },
  { number: 3, key: 'back_view', label: 'Back View', directive: 'Full-body rear view showing back of hair, collar, cape/jacket seams, and belt/holster placement' },
  { number: 4, key: 'face_closeup', label: 'Face Close-Up', directive: 'One large close-up of the face locking exact eye shape, iris color, brows, scars/marks, and hair part; neutral face, lips closed' },
  { number: 5, key: 'outfit_callout', label: 'Outfit & Material', directive: 'Medium torso callout showing fabric weave, trim, fasteners, color palette swatches, and insignia' },
  { number: 6, key: 'hero_prop', label: 'Hero Prop / Detail', directive: 'Isolated detail of signature prop, accessory, or weapon at accurate scale and material finish' },
] as const;

export type TurnaroundSheetInput = {
  name: string;
  role?: string;
  medium?: string;
  description?: string;
  faceNotes?: string;
  wardrobe?: string;
  palette?: string;
  signatureProp?: string;
  doNotChange?: string;
};

export function buildSealedInvarianceBlock(input: TurnaroundSheetInput): string {
  const alwaysParts = [
    input.faceNotes && `Face: ${input.faceNotes}`,
    input.wardrobe && `Wardrobe: ${input.wardrobe}`,
    input.palette && `Palette: ${input.palette}`,
    input.signatureProp && `Signature prop: ${input.signatureProp}`,
    input.description && `Look: ${input.description}`,
  ].filter(Boolean);

  const neverRule = input.doNotChange?.trim()
    ? input.doNotChange.trim()
    : 'Never alter facial structure, hair length/color, age, build, or signature outfit silhouette across cuts.';

  return [
    `CHARACTER LOCK [${input.name.trim()}]`,
    alwaysParts.length ? `ALWAYS: ${alwaysParts.join('; ')}` : `ALWAYS: Match locked reference sheet for ${input.name.trim()} verbatim.`,
    `NEVER: ${neverRule}`,
    withCharacterReferenceSheetRules('').trim(),
    lockedCharacterSideDetailsRestatement(input),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildTurnaroundSheetPrompt(input: TurnaroundSheetInput): string {
  const name = input.name.trim() || 'Character';
  const medium = input.medium?.trim() || 'cinematic production concept art';
  const panelLines = TURNAROUND_PANELS.map(
    (p) => `Panel ${p.number} (${p.label}): ${p.directive}.`
  ).join(' ' );
  const invariance = buildSealedInvarianceBlock(input);

  return withLockedCharacterSideDetails(
    [
      `Clean 6-panel numbered character turnaround reference sheet (3x2 grid, plain background, even soft lighting, zero background clutter) for "${name}"${input.role ? ` (${input.role})` : ''} in ${medium} style. One sheet per look (outfit, age, or style variant).`,
      `Every panel must depict the EXACT SAME person with 100% identical face geometry, age, proportions, hair, and costume. Neutral face, lips closed. Include one large close-up of the face.`,
      panelLines,
      invariance,
      'No text watermarks, no extra people, no dramatic shadows obscuring facial features. No emotion sheet.',
    ].join('\n'),
    input
  );
}

export type SealedShotPromptInput = {
  chapterOrScene: string;
  durationSec: number;
  visualStyle: string;
  beatSummary: string;
  characters: TurnaroundSheetInput[];
  screenLeft?: string[];
  screenRight?: string[];
  cameraDirection?: string;
  actionBeat: string;
  referenceSyntax?: 'generic' | 'kling' | 'seedance';
};

/**
 * Compiles a 4-block storyboard prompt with verbatim Character Invariance
 * and 180-degree Left/Right spatial blocking lock.
 */
export function compileSealedShotPrompt(input: SealedShotPromptInput): {
  prompt: string;
  blocks: {
    header: string;
    characterInvariance: string;
    spatialLock: string;
    actionBeat: string;
  };
} {
  const header = `[HEADER] ${input.chapterOrScene} | ${Math.max(1, Math.round(input.durationSec))}s | Style: ${input.visualStyle} | Beat: ${input.beatSummary}`;

  const characterInvariance = input.characters.length
    ? input.characters.map((c, idx) => {
        const refTag =
          input.referenceSyntax === 'seedance'
            ? ` (@Image ${idx + 1})`
            : input.referenceSyntax === 'kling'
              ? ` (@Image${idx + 1})`
              : '';
        return `${buildSealedInvarianceBlock(c)}${refTag}`;
      }).join('\n')
    : withCharacterReferenceSheetRules('[CHARACTER LOCK] Preserve locked scene cast verbatim.');

  const left = (input.screenLeft || []).filter(Boolean);
  const right = (input.screenRight || []).filter(Boolean);
  const spatialParts = [
    left.length ? `Screen-LEFT: ${left.join(', ')}` : null,
    right.length ? `Screen-RIGHT: ${right.join(', ')}` : null,
    'Maintain 180-degree axis — do not flip left/right character positions mid-cut.',
  ].filter(Boolean);
  const spatialLock = `[SPATIAL LOCK] ${spatialParts.join(' | ')}`;

  const actionBeat = `[ACTION & CAMERA] ${input.cameraDirection ? `Camera: ${input.cameraDirection}. ` : ''}${input.actionBeat.trim()}`;

  return {
    prompt: [header, characterInvariance, spatialLock, actionBeat].join('\n\n'),
    blocks: { header, characterInvariance, spatialLock, actionBeat },
  };
}

export type SchedulableShot = {
  id: string;
  storyIndex: number;
  prompt: string;
  shotType?: string;
  characterNames?: string[];
};

export type AnchorScheduledShot = {
  id: string;
  storyIndex: number;
  renderOrder: number;
  phase: 'anchor_closeup' | 'bridge_medium' | 'dependent_wide_action';
  reason: string;
  unverifiedCharacters: string[];
};

/**
 * GroundShot / Draw Once Anchor-First Scheduler:
 * Schedules clean close-up & medium solo anchor shots FIRST for characters lacking
 * verified anchor plates, then bridges/two-shots, then wide/action multi-cast shots.
 * Final assembly still follows storyIndex.
 */
export function scheduleAnchorFirstShots(
  shots: SchedulableShot[],
  verifiedCharacterNames: string[] = []
): {
  renderQueue: AnchorScheduledShot[];
  storyOrderIds: string[];
  anchorCount: number;
  dependentCount: number;
} {
  const verified = new Set(verifiedCharacterNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const coveredInAnchorPhase = new Set<string>(verified);

  const classified = shots.map((shot) => {
    const text = `${shot.shotType || ''} ${shot.prompt || ''}`.toLowerCase();
    const cast = (shot.characterNames || []).map((c) => c.trim()).filter(Boolean);
    const unverified = cast.filter((c) => !verified.has(c.toLowerCase()));

    const isWideOrAction = /\b(wide|establishing|aerial|crowd|battle|fight|explosion|chase|panoramic|master shot)\b/.test(text);
    const isCloseOrHero = /\b(close[- ]?up|cu|medium close|mcu|portrait|hero|headshot|reaction)\b/.test(text);

    let phase: AnchorScheduledShot['phase'];
    let reason: string;

    if (!isWideOrAction && (isCloseOrHero || cast.length <= 1) && unverified.length > 0) {
      phase = 'anchor_closeup';
      reason = `Generates clean anchor crop for ${unverified.join(', ')} before wide/action passes.`;
      for (const name of unverified) coveredInAnchorPhase.add(name.toLowerCase());
    } else if (isWideOrAction || cast.length >= 3) {
      phase = 'dependent_wide_action';
      reason = 'Deferred until character anchor crops are verified in the continuity bank.';
    } else {
      phase = 'bridge_medium';
      reason = unverified.length > 0
        ? `Medium coverage after initial anchor pass for ${unverified.join(', ')}.`
        : 'Cast already verified; safe for standard continuity pass.';
    }

    return {
      id: shot.id,
      storyIndex: shot.storyIndex,
      phase,
      reason,
      unverifiedCharacters: unverified,
    };
  });

  const phaseRank: Record<AnchorScheduledShot['phase'], number> = {
    anchor_closeup: 1,
    bridge_medium: 2,
    dependent_wide_action: 3,
  };

  const sorted = [...classified].sort(
    (a, b) => phaseRank[a.phase] - phaseRank[b.phase] || a.storyIndex - b.storyIndex
  );

  const renderQueue: AnchorScheduledShot[] = sorted.map((item, idx) => ({
    ...item,
    renderOrder: idx + 1,
  }));

  return {
    renderQueue,
    storyOrderIds: [...shots].sort((a, b) => a.storyIndex - b.storyIndex).map((s) => s.id),
    anchorCount: renderQueue.filter((s) => s.phase === 'anchor_closeup').length,
    dependentCount: renderQueue.filter((s) => s.phase === 'dependent_wide_action').length,
  };
}
