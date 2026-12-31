/**
 * Bridge Scanner — best-practice continuity pipeline.
 *
 * PLAYBOOK (how bridges should work):
 * 1. SCAN  — read both shots: frames and/or clips, dialogue/script, cast, set
 * 2. BRIEF — structured continuity document (free, no gen spend)
 * 3. LOCK  — inject cast + environment + brief into a bridge shot
 * 4. STILL — multi-image EDIT from frame A (+ B), never pure text invent
 * 5. MOTION — image-to-video from that still, same locks
 * 6. CUT   — assemble uses bridge clip; drop still-only plates
 *
 * Cost: scan is free. Still + motion are the only credit burns.
 * Accuracy: model never invents a third world because refs + brief bind it.
 */

import type { Character, EnvironmentLocation, Project, Shot } from '@/lib/types';
import { characterMemoryBlock } from '@/lib/character-memory';
import {
  CHARACTER_REFERENCE_SHEET_RULES,
  lockedCastSideDetailsRestatement,
} from '@/lib/character-sheet-rules';
import {
  preferredBridgeCharacterIds,
  preferredBridgeEnvironmentId,
  bridgeEditImageUrls,
  bridgeFrameReady,
  isTransitionShot,
} from '@/lib/transitions';

export type BridgeMediaKind = 'none' | 'frame' | 'clip' | 'both';

export interface ShotScanSlice {
  shotId: string;
  number: number;
  description: string;
  dialogue?: string;
  camera?: string;
  emotion?: string;
  media: BridgeMediaKind;
  imageUrl?: string;
  videoUrl?: string;
  characterIds: string[];
  characterNames: string[];
  environmentId?: string;
  environmentName?: string;
}

export interface BridgeScanBrief {
  scannedAt: string;
  from: ShotScanSlice;
  to: ShotScanSlice;
  /** Cast that may appear — intersection preferred */
  castIds: string[];
  castNames: string[];
  castModelSheets: string[];
  /** Locked set for the bridge */
  environmentId?: string;
  environmentName?: string;
  environmentSheet?: string;
  /** Script/dialogue continuity */
  scriptLines: string[];
  /** Visual assets used as edit sources (URLs) */
  referenceImageUrls: string[];
  /** Human-readable continuity brief */
  continuityBrief: string;
  /** Ready for image-edit gen? */
  canGenerateStill: boolean;
  stillBlocker?: string;
  /** Suggested bridge duration */
  durationSec: number;
  /** Motion intent one-liner */
  motionIntent: string;
  /** Non-fatal scanner notes (auto-bound cast/set, missing B frame, etc.) */
  warnings?: string[];
  /** 3–4 selectable transition options grounded in shots A + B (free, local) */
  transitionOptions?: BridgeTransitionOption[];
  /** Sensible pre-selected option */
  defaultOptionId?: BridgeTransitionOptionId;
  /** Characters detected in A + B plus project cast, with default lock state */
  castCandidates?: BridgeCastCandidate[];
}

function mediaKind(s: Shot): BridgeMediaKind {
  const hasI = !!s.imageUrl;
  const hasV = !!s.videoUrl;
  if (hasI && hasV) return 'both';
  if (hasV) return 'clip';
  if (hasI) return 'frame';
  return 'none';
}

function sliceShot(project: Project, s: Shot): ShotScanSlice {
  const chars = (project.characters || []).filter((c) => (s.characterIds || []).includes(c.id));
  const envId = s.environmentId || project.defaultEnvironmentId;
  const env = (project.environments || []).find((e) => e.id === envId);
  return {
    shotId: s.id,
    number: s.number,
    description: s.description || '',
    dialogue: s.dialogue || s.voiceoverScript,
    camera: s.cameraDetailed || s.camera,
    emotion: s.emotion,
    media: mediaKind(s),
    imageUrl: s.imageUrl,
    videoUrl: s.videoUrl,
    characterIds: s.characterIds || [],
    characterNames: chars.map((c) => c.name),
    environmentId: env?.id,
    environmentName: env?.name,
  };
}

function modelSheet(c: Character): string {
  if (c.consistencyLock?.modelSheet) return c.consistencyLock.modelSheet;
  return characterMemoryBlock(c);
}

function envSheet(env?: EnvironmentLocation): string | undefined {
  if (!env) return undefined;
  return (
    env.consistencyLock?.modelSheet ||
    [env.name, env.placeType, env.description, env.lighting, env.signatureProps].filter(Boolean).join(' — ')
  );
}

/**
 * Free structural scan — always run before generating a bridge.
 * Auto-binds project cast + default/first set when shots untagged.
 */
export function scanBridgePair(project: Project, from: Shot, to: Shot): BridgeScanBrief {
  const fromS = sliceShot(project, from);
  const toS = sliceShot(project, to);
  const warnings: string[] = [];

  let castIds = preferredBridgeCharacterIds(from, to);
  if (!castIds.length && (project.characters || []).length > 0) {
    castIds = (project.characters || []).map((c) => c.id);
    warnings.push(
      'Neither shot had cast tags — auto-bound full project cast. Tag cast on shots 1 & 2 for tighter control.'
    );
  }
  const cast = (project.characters || []).filter((c) => castIds.includes(c.id));

  let envId = preferredBridgeEnvironmentId(from, to, project.defaultEnvironmentId);
  if (!envId && (project.environments || []).length > 0) {
    envId = project.environments![0].id;
    warnings.push(
      `No set on shots — auto-bound “${project.environments![0].name}”. Assign SETS on each shot for series reuse.`
    );
  }
  const env = (project.environments || []).find((e) => e.id === envId);

  const scriptLines: string[] = [];
  if (from.dialogue?.trim()) scriptLines.push(`A: ${from.dialogue.trim()}`);
  if (to.dialogue?.trim()) scriptLines.push(`B: ${to.dialogue.trim()}`);
  if (from.voiceoverScript?.trim()) scriptLines.push(`A VO: ${from.voiceoverScript.trim()}`);
  if (to.voiceoverScript?.trim()) scriptLines.push(`B VO: ${to.voiceoverScript.trim()}`);
  if (project.script?.trim()) {
    const snippet = project.script.trim().slice(0, 400);
    scriptLines.push(`Master script context: ${snippet}${project.script.length > 400 ? '…' : ''}`);
  }

  // Neighbor frames first (required for identity), then cast/set refs
  const frameRefs = [from.imageUrl, to.imageUrl].filter(
    (u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)
  );
  const extra = bridgeEditImageUrls(
    project,
    { characterIds: castIds, environmentId: envId } as Shot,
    from,
    to
  ).filter((u) => !frameRefs.includes(u));
  const referenceImageUrls = [...frameRefs, ...extra].slice(0, 3);

  let canGenerateStill = frameRefs.length >= 1;
  let stillBlocker: string | undefined;
  if (frameRefs.length === 0) {
    canGenerateStill = false;
    stillBlocker =
      'Generate frames on BOTH neighboring shots first. Bridge is an IMAGE EDIT of those frames — never a new scene from text.';
  } else if (frameRefs.length < 2) {
    warnings.push(
      'Only one neighbor has a frame. Generate the other shot’s frame for best cast/set match.'
    );
  }

  const styleSafe = (project.style?.description || '')
    .replace(/berserker|mythic|summon|unchained/gi, '')
    .trim();

  const continuityBrief = [
    `BRIDGE SCAN — "${project.title}" (CONTINUITY ONLY — not berserker invent mode)`,
    `FROM shot ${from.number} [${fromS.media}]: ${fromS.description.slice(0, 220)}`,
    `TO shot ${to.number} [${toS.media}]: ${toS.description.slice(0, 220)}`,
    cast.length
      ? [
          `CAST LOCK (ONLY these faces — exact likeness from refs + frames): ${cast.map((c) => c.name).join(', ')}. ${cast.map(modelSheet).join(' | ')} ${CHARACTER_REFERENCE_SHEET_RULES}`,
          lockedCastSideDetailsRestatement(cast.filter((c) => c.consistencyLock?.locked)),
        ]
          .filter(Boolean)
          .join(' ')
      : 'CAST: none — do not invent people.',
    env
      ? `SET LOCK (SAME place): ${env.name} (${env.placeType}). ${envSheet(env)}. ${env.consistencyLock?.doNotChange || 'Do not redesign architecture or furniture.'}`
      : 'SET: match walls, lighting, geography EXACTLY from reference frames A and B. No new location.',
    scriptLines.length ? `SCRIPT: ${scriptLines.join(' / ')}` : 'SCRIPT: no dialogue on these beats.',
    styleSafe ? `STYLE (match A/B grade): ${styleSafe}` : '',
    project.continuity?.doNotBreak ? `DO NOT BREAK: ${project.continuity.doNotBreak}` : '',
    project.continuity?.wardrobeRules ? `WARDROBE: ${project.continuity.wardrobeRules}` : '',
    `MOTION: exit shot ${from.number} → enter shot ${to.number}. Micro-action only.`,
    'ABSOLUTE FORBIDDEN: new characters, random extras, new buildings, costume redesign, cold open, myth/berserker cameos.',
    warnings.length ? `NOTES: ${warnings.join(' ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const brief: BridgeScanBrief = {
    scannedAt: new Date().toISOString(),
    from: fromS,
    to: toS,
    castIds,
    castNames: cast.map((c) => c.name),
    castModelSheets: cast.map(modelSheet),
    environmentId: env?.id,
    environmentName: env?.name,
    environmentSheet: envSheet(env),
    scriptLines,
    referenceImageUrls,
    continuityBrief,
    canGenerateStill,
    stillBlocker,
    durationSec: 4,
    motionIntent: `Midpoint continuity from shot ${from.number} into shot ${to.number} — same people, same place as the reference frames.`,
    warnings,
  };
  brief.transitionOptions = buildBridgeTransitionOptions(brief);
  brief.defaultOptionId = defaultBridgeOptionId(brief.transitionOptions);
  brief.castCandidates = bridgeCastCandidates(project, from, to, castIds);
  return brief;
}

/** Build gen prompt from a completed scan (frame or video). */
export function promptFromBridgeScan(brief: BridgeScanBrief, kind: 'frame' | 'video'): string {
  if (kind === 'frame') {
    return [
      'You are editing the PROVIDED reference image(s) into a continuity bridge still.',
      'Image 1 = SCENE A (outgoing frame from the film). Image 2 (if present) = SCENE B (incoming frame).',
      'Your output MUST look like a natural in-between frame of THIS sequence — same room, same people, same grade.',
      'Do NOT generate a new unrelated scene. Do NOT invent new faces or locations.',
      `Cast allowed: ${brief.castNames.join(', ') || 'only people already visible in the reference frames'}.`,
      brief.environmentName
        ? `Stay inside locked set: ${brief.environmentName}. ${brief.environmentSheet || ''}`
        : 'Stay inside the set visible in the reference frames.',
      brief.continuityBrief,
      'Keep identity of every person in the refs. Mild camera/pose change only.',
      'No text overlays. No copyrighted characters. No berserker myth figures.',
    ].join('\n');
  }
  return [
    'Animate the seed still as a short continuity bridge — same people, same place.',
    brief.continuityBrief,
    brief.motionIntent,
    'No new faces. No new locations. Smooth continuous motion. Native ambient audio.',
  ].join('\n');
}

/** Create / update a bridge Shot from a scan brief. */
export function shotFromBridgeScan(
  brief: BridgeScanBrief,
  opts?: { id?: string; number?: number }
): Shot {
  return {
    id: opts?.id || `tr-${Date.now().toString(36)}`,
    number: opts?.number || brief.from.number + 1,
    shotKind: 'transition',
    isTransition: true,
    bridgeFromShotId: brief.from.shotId,
    bridgeToShotId: brief.to.shotId,
    description: brief.motionIntent + ' ' + brief.from.description.slice(0, 80) + ' → ' + brief.to.description.slice(0, 80),
    camera: brief.from.camera || 'Match cut / motivated move',
    duration: brief.durationSec,
    emotion: brief.from.emotion || brief.to.emotion,
    actingCues: 'Micro-action continuity only',
    characterIds: brief.castIds,
    environmentId: brief.environmentId,
    styleNotes: 'Scanner-built bridge — use continuityBrief as law',
    // Bake full brief into locked prompts so gen always uses scan, not thin text
    lockedFramePrompt: promptFromBridgeScan(brief, 'frame'),
    lockedVideoPrompt: promptFromBridgeScan(brief, 'video'),
    framePromptOverride: promptFromBridgeScan(brief, 'frame'),
    videoPromptOverride: promptFromBridgeScan(brief, 'video'),
  };
}

/**
 * Insert scanner bridge between two story shots (by id).
 * Places the bridge immediately after `fromShotId` in the list.
 * Removes any existing bridge linking this same pair.
 */
export function insertScannedBridge(
  shots: Shot[],
  fromShotId: string,
  toShotId: string,
  brief: BridgeScanBrief
): Shot[] {
  if (fromShotId === toShotId) return shots;

  // Drop prior bridge for this pair
  let list = shots.filter(
    (s) =>
      !(
        isTransitionShot(s) &&
        s.bridgeFromShotId === fromShotId &&
        s.bridgeToShotId === toShotId
      )
  );

  const fromIndex = list.findIndex((s) => s.id === fromShotId);
  const toIndex = list.findIndex((s) => s.id === toShotId);
  if (fromIndex < 0 || toIndex < 0) return shots;
  if (isTransitionShot(list[fromIndex]) || isTransitionShot(list[toIndex])) return shots;

  // Insert right after "from" (even if to is not the next card — e.g. user picked #1 and #3)
  const insertAt = fromIndex + 1;
  const bridge = shotFromBridgeScan(brief, { number: insertAt + 1 });
  const next = [...list.slice(0, insertAt), bridge, ...list.slice(insertAt)];
  return next.map((s, i) => ({ ...s, number: i + 1 }));
}

/** Resolve two explicit story shot ids for scanning. */
export function findShotPairByIds(
  shots: Shot[],
  fromShotId: string,
  toShotId: string
): { from: Shot; to: Shot; fromIndex: number; toIndex: number } | null {
  if (!fromShotId || !toShotId || fromShotId === toShotId) return null;
  const fromIndex = shots.findIndex((s) => s.id === fromShotId);
  const toIndex = shots.findIndex((s) => s.id === toShotId);
  if (fromIndex < 0 || toIndex < 0) return null;
  const from = shots[fromIndex];
  const to = shots[toIndex];
  if (isTransitionShot(from) || isTransitionShot(to)) return null;
  return { from, to, fromIndex, toIndex };
}

/** @deprecated prefer findShotPairByIds — next story shot after id */
export function findShotPair(
  shots: Shot[],
  afterShotId: string
): { from: Shot; to: Shot; fromIndex: number } | null {
  const fromIndex = shots.findIndex((s) => s.id === afterShotId);
  if (fromIndex < 0 || fromIndex >= shots.length - 1) return null;
  let toIndex = fromIndex + 1;
  while (toIndex < shots.length && isTransitionShot(shots[toIndex])) toIndex++;
  if (toIndex >= shots.length) return null;
  const from = shots[fromIndex];
  const to = shots[toIndex];
  if (isTransitionShot(from) || isTransitionShot(to)) return null;
  return { from, to, fromIndex };
}

/** Characters the director can toggle in the Bridge Scanner lock list. */
export interface BridgeCastCandidate {
  id: string;
  name: string;
  /** Where this character was detected */
  sources: Array<'shotA' | 'shotB' | 'mentioned' | 'project'>;
  /** Default toggle state — true for the auto-detected cast (legacy behavior) */
  autoLocked: boolean;
  hasReference: boolean;
  /** Locked voice preset id, if the character has one */
  voiceId?: string;
}

export type BridgeTransitionOptionId =
  | 'match-cut'
  | 'emotional-linger'
  | 'kinetic-momentum'
  | 'quiet-time-skip';

/** One selectable bridge transition grounded in Shot A + Shot B. */
export interface BridgeTransitionOption {
  id: BridgeTransitionOptionId;
  label: string;
  summary: string;
  action: string;
  cameraNote: string;
  dialogue?: string;
  /** Pre-filled editable bridge script (action + camera + optional dialogue) */
  script: string;
  motionIntent: string;
  recommended?: boolean;
}

export const BRIDGE_CUSTOM_SCRIPT_MAX = 900;

/** Choices a director makes in the scanner after the free scan. */
export interface BridgeGenerationChoices {
  optionId?: string;
  customScript?: string;
  /** Explicit locked character ids. undefined = legacy auto cast. [] = no cast lock. */
  characterIds?: string[];
}

function httpsOnly(u: unknown): u is string {
  return typeof u === 'string' && /^https:\/\//i.test(u);
}

function short(s: string | undefined, n: number): string {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function mentionsName(text: string, name: string): boolean {
  const n = (name || '').trim();
  if (n.length < 2 || !text) return false;
  try {
    return new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRegExp(n) + '($|[^\\p{L}\\p{N}])', 'iu').test(text);
  } catch {
    return text.toLowerCase().includes(n.toLowerCase());
  }
}

export function characterVoiceId(c: Character): string | undefined {
  return c.ttsVoiceId || c.voiceProfile?.presetVoiceId || c.activeVoiceId || undefined;
}

function characterRefUrls(c: Character): string[] {
  return [c.referenceImageUrl, ...(c.consistencyLock?.referenceUrls || []), ...(c.visualReferenceUrls || [])].filter(
    httpsOnly
  );
}

/**
 * Characters detected across Shot A + Shot B (tagged cast or named in
 * description / dialogue) plus the rest of the project cast.
 * Default locks = the scan's auto cast, so legacy behavior is preserved.
 */
export function bridgeCastCandidates(
  project: Project,
  from: Shot,
  to: Shot,
  autoCastIds: string[]
): BridgeCastCandidate[] {
  const textA = [from.description, from.dialogue, from.voiceoverScript].filter(Boolean).join(' ');
  const textB = [to.description, to.dialogue, to.voiceoverScript].filter(Boolean).join(' ');
  return (project.characters || []).map((c) => {
    const sources: BridgeCastCandidate['sources'] = [];
    if ((from.characterIds || []).includes(c.id)) sources.push('shotA');
    if ((to.characterIds || []).includes(c.id)) sources.push('shotB');
    if (!sources.length && (mentionsName(textA, c.name) || mentionsName(textB, c.name))) sources.push('mentioned');
    sources.push('project');
    return {
      id: c.id,
      name: c.name,
      sources,
      autoLocked: autoCastIds.includes(c.id),
      hasReference: characterRefUrls(c).length > 0,
      voiceId: characterVoiceId(c),
    };
  });
}

function composeScript(action: string, cameraNote: string, dialogue?: string): string {
  return ['ACTION: ' + action, 'CAMERA: ' + cameraNote, dialogue ? 'DIALOGUE: ' + dialogue : '']
    .filter(Boolean)
    .join('\n');
}

/**
 * Free, local, deterministic: 4 distinct bridge transition options grounded in
 * both shots' visual, camera, emotion, dialogue, cast and set metadata.
 */
export function buildBridgeTransitionOptions(
  brief: Pick<BridgeScanBrief, 'from' | 'to' | 'castNames' | 'environmentName' | 'motionIntent'>
): BridgeTransitionOption[] {
  const a = brief.from;
  const b = brief.to;
  const cast = brief.castNames.length ? brief.castNames.join(' and ') : 'the people already visible in frames A and B';
  const lead = brief.castNames[0] || 'the subject';
  const set = brief.environmentName || 'the same location seen in frames A and B';
  const descA = short(a.description, 110) || 'the outgoing beat';
  const descB = short(b.description, 110) || 'the incoming beat';
  const camA = short(a.camera, 70);
  const camB = short(b.camera, 70);
  const emoA = short(a.emotion, 50);
  const emoB = short(b.emotion, 50);
  const lineA = short(a.dialogue, 90);
  const lineB = short(b.dialogue, 90);

  const kineticSignal = /whip|pan|track|handheld|run|chase|rush|sprint|fast|crash|fight|dash|zoom/i.test(
    [a.camera, b.camera, a.description, b.description].filter(Boolean).join(' ')
  );
  const emotionSignal = !!(emoA || emoB || lineA || lineB);
  const recommendedId: BridgeTransitionOptionId = kineticSignal
    ? 'kinetic-momentum'
    : emotionSignal
      ? 'emotional-linger'
      : 'match-cut';

  const mk = (
    id: BridgeTransitionOptionId,
    label: string,
    summary: string,
    action: string,
    cameraNote: string,
    motionIntent: string,
    dialogue?: string
  ): BridgeTransitionOption => ({
    id,
    label,
    summary,
    action,
    cameraNote,
    dialogue,
    script: composeScript(action, cameraNote, dialogue),
    motionIntent,
    recommended: id === recommendedId,
  });

  return [
    mk(
      'match-cut',
      'Match-cut visual echo',
      'Carry a shape, gesture, or composition from A straight into B.',
      'Echo the composition of shot ' + a.number + ' (' + descA + ') and land on the matching shape or gesture that opens shot ' + b.number + ' (' + descB + '). ' + cast + ' hold position continuity; the frame rhymes visually across the cut.',
      'Locked-off or gently matched framing' + (camA ? ' continuing "' + camA + '"' : '') + (camB ? ' toward "' + camB + '"' : '') + '. Keep the horizon and eye-line identical to frames A and B.',
      'Match-cut bridge from shot ' + a.number + ' into shot ' + b.number + ' — a visual echo of the same shapes, same people, same place.'
    ),
    mk(
      'emotional-linger',
      'Emotional linger / reaction',
      'Hold on the reaction between the two beats before moving on.',
      'Linger on ' + lead + "'s reaction after shot " + a.number + (emoA ? ' (' + emoA + ')' : '') + ', letting the feeling settle' + (emoB ? ' as it shifts toward ' + emoB : '') + ' before shot ' + b.number + ' begins. Small breath, glance, or posture change only.',
      'Slow push-in or static close-to-medium hold on the face; no cuts inside the bridge.',
      'Emotional reaction bridge between shot ' + a.number + ' and shot ' + b.number + ' — hold on the feeling, same faces, same place.',
      lineB ? '(softly) ' + lineB : lineA ? '(under breath, echoing) ' + lineA : undefined
    ),
    mk(
      'kinetic-momentum',
      'Kinetic momentum / whip-pan',
      'Carry motion energy out of A and whip into B.',
      'Continue the movement energy leaving shot ' + a.number + ' (' + descA + ') and carry it through to the start of shot ' + b.number + ' (' + descB + '). ' + cast + ' keep the same direction of travel.',
      'Fast whip-pan or motivated tracking move' + (camA ? ' out of "' + camA + '"' : '') + (camB ? ' into "' + camB + '"' : '') + ', with brief motion blur; end settled on the B framing.',
      'Kinetic whip-pan bridge carrying momentum from shot ' + a.number + ' into shot ' + b.number + ' — same people, same place.'
    ),
    mk(
      'quiet-time-skip',
      'Quiet establishing / time-skip',
      'A calm empty-or-wide beat that lets time pass in ' + set + '.',
      'Show a quiet moment in ' + set + ' between shot ' + a.number + ' and shot ' + b.number + ': light shifts, a curtain moves, or the space rests. If anyone is present it is ' + cast + ', still and small in frame. Suggests a gentle time skip.',
      'Wide or detail insert, very slow drift or static; calm pacing, no sudden moves.',
      'Quiet establishing time-skip bridge between shot ' + a.number + ' and shot ' + b.number + ' — same set, calm passage of time.'
    ),
  ];
}

export function defaultBridgeOptionId(options: BridgeTransitionOption[]): BridgeTransitionOptionId {
  return (options.find((o) => o.recommended) || options[0]).id;
}

/**
 * Sanitize a director-written bridge script. Returns undefined when empty.
 * Strips control chars / tags / code fences, neutralizes URLs, caps length.
 */
export function sanitizeBridgeCustomScript(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  let s = input.normalize('NFKC');
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/\x60{3,}/g, ' ');
  s = s.replace(/\bhttps?:\/\/\S+/gi, '[link removed]');
  s = s.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!s) return undefined;
  if (s.length > BRIDGE_CUSTOM_SCRIPT_MAX) s = s.slice(0, BRIDGE_CUSTOM_SCRIPT_MAX).trim();
  return s;
}

/** Parse ACTION / CAMERA / DIALOGUE lines out of a custom script (best effort). */
export function parseBridgeScript(script: string | undefined): { action?: string; cameraNote?: string; dialogue?: string } {
  if (!script) return {};
  const out: { action?: string; cameraNote?: string; dialogue?: string } = {};
  for (const line of script.split('\n')) {
    const m = /^\s*(ACTION|CAMERA|DIALOGUE)\s*:\s*(.+)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toUpperCase();
    const val = m[2].trim();
    if (key === 'ACTION') out.action = val;
    else if (key === 'CAMERA') out.cameraNote = val;
    else out.dialogue = val;
  }
  if (!out.action && !out.cameraNote && !out.dialogue) out.action = script.replace(/\s+/g, ' ').trim();
  return out;
}

export interface ResolvedBridgeChoices {
  option?: BridgeTransitionOption;
  customScript?: string;
  /** undefined = legacy cast; array = explicit locks (may be empty) */
  lockedCharacterIds?: string[];
  lockedCharacters: Character[];
  excludedCharacters: Character[];
  explicitCast: boolean;
  hasChoices: boolean;
}

export type BridgeChoiceResult =
  | { ok: true; resolved: ResolvedBridgeChoices }
  | { ok: false; error: string; code: string };

/**
 * Validate + sanitize director choices from the client. Never trusts client
 * names: character ids are filtered against the project's own cast.
 */
export function resolveBridgeChoices(
  project: Project,
  brief: BridgeScanBrief,
  choices: BridgeGenerationChoices | undefined
): BridgeChoiceResult {
  const c = choices || {};
  const options =
    Array.isArray(brief.transitionOptions) && brief.transitionOptions.length
      ? brief.transitionOptions
      : buildBridgeTransitionOptions(brief);

  let option: BridgeTransitionOption | undefined;
  if (c.optionId !== undefined && c.optionId !== null && c.optionId !== '') {
    if (typeof c.optionId !== 'string') {
      return { ok: false, error: 'optionId must be a string', code: 'BRIDGE_BAD_OPTION' };
    }
    option = options.find((o) => o.id === c.optionId);
    if (!option) {
      return { ok: false, error: 'Unknown bridge transition option', code: 'BRIDGE_BAD_OPTION' };
    }
  }

  if (c.customScript !== undefined && c.customScript !== null && typeof c.customScript !== 'string') {
    return { ok: false, error: 'customScript must be text', code: 'BRIDGE_BAD_SCRIPT' };
  }
  const customScript = sanitizeBridgeCustomScript(c.customScript);

  const roster = project.characters || [];
  let explicitCast = false;
  let lockedCharacterIds: string[] | undefined;
  if (c.characterIds !== undefined && c.characterIds !== null) {
    if (!Array.isArray(c.characterIds) || c.characterIds.some((x) => typeof x !== 'string')) {
      return { ok: false, error: 'characterIds must be a list of character ids', code: 'BRIDGE_BAD_CAST' };
    }
    explicitCast = true;
    const wanted = [...new Set(c.characterIds as string[])];
    lockedCharacterIds = roster.filter((ch) => wanted.includes(ch.id)).map((ch) => ch.id);
    if (wanted.length && !lockedCharacterIds.length) {
      return { ok: false, error: 'None of the selected characters exist in this project', code: 'BRIDGE_BAD_CAST' };
    }
  }

  const effectiveIds = explicitCast ? lockedCharacterIds! : brief.castIds || [];
  const lockedCharacters = roster.filter((ch) => effectiveIds.includes(ch.id));
  const excludedCharacters = explicitCast ? roster.filter((ch) => !effectiveIds.includes(ch.id)) : [];

  return {
    ok: true,
    resolved: {
      option,
      customScript,
      lockedCharacterIds,
      lockedCharacters,
      excludedCharacters,
      explicitCast,
      hasChoices: !!option || !!customScript || explicitCast,
    },
  };
}

function lockedCastLine(c: Character): string {
  const voice = characterVoiceId(c);
  const tone = c.voiceProfile?.tone ? ', tone ' + c.voiceProfile.tone : '';
  return c.name + ': ' + modelSheet(c) + (voice ? ' [locked voice: ' + voice + tone + ']' : '');
}

/** Prompt lines appended for director choices (empty when no choices → legacy prompt). */
export function bridgeChoicePromptLines(brief: BridgeScanBrief, r: ResolvedBridgeChoices, kind: 'frame' | 'video'): string[] {
  const lines: string[] = [];
  if (r.explicitCast) {
    if (r.lockedCharacters.length) {
      lines.push(
        'DIRECTOR CAST LOCK (overrides any earlier cast list — ONLY these characters may appear): ' +
          r.lockedCharacters.map((c) => c.name).join(', ') +
          '. ' +
          r.lockedCharacters.map(lockedCastLine).join(' | ')
      );
    } else {
      lines.push(
        'DIRECTOR CAST LOCK: no characters are locked for this bridge. Do not feature or invent any person; an empty or set-only connecting frame is preferred.'
      );
    }
    if (r.excludedCharacters.length) {
      lines.push(
        'NOT LOCKED — do not add or feature: ' +
          r.excludedCharacters.map((c) => c.name).join(', ') +
          '. If one of them is already visible in a reference frame, keep them incidental and out of focus.'
      );
    }
  }
  if (r.option) {
    lines.push(
      'TRANSITION STYLE — ' + r.option.label + ': ' + r.option.action + ' CAMERA: ' + r.option.cameraNote +
        (r.option.dialogue && !r.customScript ? ' DIALOGUE: ' + r.option.dialogue : '')
    );
    if (kind === 'video') lines.push('TRANSITION MOTION: ' + r.option.motionIntent);
  }
  if (r.customScript) {
    lines.push(
      (kind === 'frame'
        ? 'DIRECTOR BRIDGE SCRIPT (stage this moment in the still; obey every cast/set lock above):'
        : 'DIRECTOR BRIDGE SCRIPT (perform this action and camera move; obey every cast/set lock above):') +
        '\n' +
        r.customScript
    );
  }
  return lines;
}

/** Prompt with director choices applied. Identical to promptFromBridgeScan when no choices. */
export function promptFromBridgeScanWithChoices(
  brief: BridgeScanBrief,
  kind: 'frame' | 'video',
  r?: ResolvedBridgeChoices
): string {
  const base = promptFromBridgeScan(brief, kind);
  if (!r || !r.hasChoices) return base;
  const extra = bridgeChoicePromptLines(brief, r, kind);
  return extra.length ? [base, ...extra].join('\n') : base;
}

/**
 * Reference images for the still edit. Legacy (no explicit cast) returns the
 * brief refs unchanged. With explicit locks: frames A/B first, then a locked
 * character's reference, then the set plate. Never a toggled-off character.
 */
export function bridgeReferenceUrlsForChoices(
  project: Project,
  brief: BridgeScanBrief,
  r: ResolvedBridgeChoices
): string[] {
  if (!r.explicitCast) return brief.referenceImageUrls || [];
  const frames = [brief.from?.imageUrl, brief.to?.imageUrl].filter(httpsOnly);
  const castRef = r.lockedCharacters.flatMap(characterRefUrls)[0];
  const env = (project.environments || []).find((e) => e.id === brief.environmentId);
  const envRef = env?.referenceImageUrl && httpsOnly(env.referenceImageUrl) ? env.referenceImageUrl : undefined;
  const out: string[] = [];
  for (const u of [...frames, castRef, envRef]) {
    if (u && !out.includes(u)) out.push(u);
    if (out.length >= 3) break;
  }
  return out;
}

/** Metadata stored on the generated bridge shot. */
export interface BridgeChoiceMetadata {
  bridgeTransitionOptionId?: string;
  bridgeCustomScript?: string;
  bridgeLockedCharacterIds?: string[];
}

export function bridgeChoiceMetadata(r: ResolvedBridgeChoices): BridgeChoiceMetadata {
  const m: BridgeChoiceMetadata = {};
  if (r.option) m.bridgeTransitionOptionId = r.option.id;
  if (r.customScript) m.bridgeCustomScript = r.customScript;
  if (r.explicitCast) m.bridgeLockedCharacterIds = r.lockedCharacterIds || [];
  return m;
}

/**
 * Apply director choices to a bridge shot: metadata, cast ids, and baked
 * prompts so later shot-card regenerations keep the same choices.
 * With no choices, returns the shot unchanged.
 */
export function applyBridgeChoicesToShot(
  shot: Shot,
  brief: BridgeScanBrief,
  r: ResolvedBridgeChoices
): Shot {
  if (!r.hasChoices) return shot;
  const next: Shot = { ...shot, ...bridgeChoiceMetadata(r) };
  if (r.explicitCast) next.characterIds = [...(r.lockedCharacterIds || [])];
  const frame = promptFromBridgeScanWithChoices(brief, 'frame', r);
  const video = promptFromBridgeScanWithChoices(brief, 'video', r);
  next.lockedFramePrompt = frame;
  next.framePromptOverride = frame;
  next.lockedVideoPrompt = video;
  next.videoPromptOverride = video;
  if (r.customScript) {
    const parsed = parseBridgeScript(r.customScript);
    if (parsed.action) next.description = parsed.action;
    if (parsed.cameraNote) next.camera = parsed.cameraNote;
    next.dialogue = parsed.dialogue || undefined;
  } else if (r.option) {
    next.description = r.option.action;
    next.camera = r.option.cameraNote;
    if (r.option.dialogue) next.dialogue = r.option.dialogue;
  }
  return next;
}
