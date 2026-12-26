/**
 * Per-shot Director Controls: camera, lens, performance, and look.
 * Auto defaults compile to an empty directive so prompts stay lean.
 */

export const CAMERA_MOTIONS = [
  'auto',
  'static',
  'dolly_in',
  'dolly_out',
  'tracking_pan',
  'handheld',
  'crane_orbit',
  'whip_pan',
] as const;

export const LENS_FRAMINGS = [
  'auto',
  'wide_24mm',
  'classic_35mm',
  'portrait_50mm',
  'closeup_85mm',
  'anamorphic',
] as const;

export const PERFORMANCE_EMOTIONS = [
  'auto',
  'focused',
  'joy',
  'tension',
  'anger',
  'vulnerability',
  'deadpan',
] as const;

export const VISUAL_LOOKS = [
  'auto',
  'modern_cinema',
  'seventies_film',
  'eighties_neon',
  'nineties_35mm',
  'noir_contrast',
  'commercial_gloss',
] as const;

export type CameraMotion = (typeof CAMERA_MOTIONS)[number];
export type LensFraming = (typeof LENS_FRAMINGS)[number];
export type PerformanceEmotion = (typeof PERFORMANCE_EMOTIONS)[number];
export type VisualLook = (typeof VISUAL_LOOKS)[number];

export type DirectorControls = {
  cameraMotion: CameraMotion;
  lensFraming: LensFraming;
  performanceEmotion: PerformanceEmotion;
  /** Optional intensity 1-10 (default 5). */
  emotionIntensity?: number;
  visualLook: VisualLook;
};

export type DirectorPromptTarget = 'frame' | 'video';

export const DEFAULT_DIRECTOR_CONTROLS: DirectorControls = {
  cameraMotion: 'auto',
  lensFraming: 'auto',
  performanceEmotion: 'auto',
  emotionIntensity: 5,
  visualLook: 'auto',
};

export const DIRECTOR_DIRECTIVE_PREFIX = 'Cinematography directive:';
export const DIRECTOR_CONTROLS_PROMPT_VERSION = 'director-controls-1.0';

export const CAMERA_MOTION_LABELS: Record<CameraMotion, string> = {
  auto: 'Auto',
  static: 'Static',
  dolly_in: 'Dolly in',
  dolly_out: 'Dolly out',
  tracking_pan: 'Tracking pan',
  handheld: 'Handheld',
  crane_orbit: 'Crane orbit',
  whip_pan: 'Whip pan',
};

export const LENS_FRAMING_LABELS: Record<LensFraming, string> = {
  auto: 'Auto',
  wide_24mm: 'Wide 24mm',
  classic_35mm: 'Classic 35mm',
  portrait_50mm: 'Portrait 50mm',
  closeup_85mm: 'Close-up 85mm',
  anamorphic: 'Anamorphic',
};

export const PERFORMANCE_EMOTION_LABELS: Record<PerformanceEmotion, string> = {
  auto: 'Auto',
  focused: 'Focused',
  joy: 'Joy',
  tension: 'Tension',
  anger: 'Anger',
  vulnerability: 'Vulnerability',
  deadpan: 'Deadpan',
};

export const VISUAL_LOOK_LABELS: Record<VisualLook, string> = {
  auto: 'Auto',
  modern_cinema: 'Modern cinema',
  seventies_film: '1970s film',
  eighties_neon: '1980s neon',
  nineties_35mm: '1990s 35mm',
  noir_contrast: 'Noir contrast',
  commercial_gloss: 'Commercial gloss',
};

const CAMERA_FRAME: Record<Exclude<CameraMotion, 'auto'>, string> = {
  static: 'locked-off static camera, no drift',
  dolly_in: 'dolly-in key pose, subject slightly larger in frame',
  dolly_out: 'dolly-out key pose, more of the set revealed',
  tracking_pan: 'tracking-pan composition with lateral lead room',
  handheld: 'subtle handheld energy, lived-in framing',
  crane_orbit: 'elevated crane-orbit vantage',
  whip_pan: 'whip-pan peak, directional motion in the still',
};

const CAMERA_VIDEO: Record<Exclude<CameraMotion, 'auto'>, string> = {
  static: 'locked-off static camera, no drift or handheld shake',
  dolly_in: 'slow dolly in toward the subject',
  dolly_out: 'slow dolly out revealing more of the set',
  tracking_pan: 'smooth tracking pan that follows the action',
  handheld: 'controlled handheld camera with natural micro-movement',
  crane_orbit: 'crane orbit around the subject',
  whip_pan: 'fast whip pan landing on the next beat',
};

const LENS_TEXT: Record<Exclude<LensFraming, 'auto'>, string> = {
  wide_24mm: 'wide 24mm lens, expansive geography',
  classic_35mm: 'classic 35mm lens, natural perspective',
  portrait_50mm: 'portrait 50mm lens, intimate but readable',
  closeup_85mm: 'close-up 85mm lens, compressed background',
  anamorphic: 'anamorphic widescreen lens, oval bokeh, horizontal flare',
};

const EMOTION_TEXT: Record<Exclude<PerformanceEmotion, 'auto'>, string> = {
  focused: 'focused, intent performance',
  joy: 'open joy in the face and body',
  tension: 'held tension, alert eyes, restrained breath',
  anger: 'controlled anger, sharp energy',
  vulnerability: 'unguarded vulnerability, softer posture',
  deadpan: 'deadpan delivery, minimal reaction',
};

const LOOK_TEXT: Record<Exclude<VisualLook, 'auto'>, string> = {
  modern_cinema: 'modern cinema grade, clean contrast, contemporary lighting',
  seventies_film: '1970s film stock, warm grain, slightly faded color',
  eighties_neon: '1980s neon night grade, magenta and cyan practicals',
  nineties_35mm: '1990s 35mm photochemical look, natural grain',
  noir_contrast: 'noir contrast, hard shadows, low-key lighting',
  commercial_gloss: 'commercial gloss, polished highlights, product-clean lighting',
};

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function isCameraMotion(value: unknown): value is CameraMotion {
  return isOneOf(value, CAMERA_MOTIONS);
}

export function isLensFraming(value: unknown): value is LensFraming {
  return isOneOf(value, LENS_FRAMINGS);
}

export function isPerformanceEmotion(value: unknown): value is PerformanceEmotion {
  return isOneOf(value, PERFORMANCE_EMOTIONS);
}

export function isVisualLook(value: unknown): value is VisualLook {
  return isOneOf(value, VISUAL_LOOKS);
}

export function normalizeDirectorControls(raw: unknown): DirectorControls {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawIntensity = Number((raw as Record<string, unknown>)?.emotionIntensity);
  const emotionIntensity = Number.isFinite(rawIntensity) ? Math.max(1, Math.min(10, Math.round(rawIntensity))) : 5;
  return {
    emotionIntensity,
    cameraMotion: isCameraMotion(src.cameraMotion) ? src.cameraMotion : 'auto',
    lensFraming: isLensFraming(src.lensFraming) ? src.lensFraming : 'auto',
    performanceEmotion: isPerformanceEmotion(src.performanceEmotion) ? src.performanceEmotion : 'auto',
    visualLook: isVisualLook(src.visualLook) ? src.visualLook : 'auto',
  };
}

export function hasDirectorOverrides(raw: unknown): boolean {
  const controls = normalizeDirectorControls(raw);
  return (
    controls.cameraMotion !== 'auto' ||
    controls.lensFraming !== 'auto' ||
    controls.performanceEmotion !== 'auto' ||
    controls.visualLook !== 'auto'
  );
}

export function directorControlsSummary(raw: unknown): string {
  const controls = normalizeDirectorControls(raw);
  if (!hasDirectorOverrides(controls)) return 'Auto';
  return [
    controls.cameraMotion !== 'auto' ? CAMERA_MOTION_LABELS[controls.cameraMotion] : '',
    controls.lensFraming !== 'auto' ? LENS_FRAMING_LABELS[controls.lensFraming] : '',
    controls.performanceEmotion !== 'auto' ? `${PERFORMANCE_EMOTION_LABELS[controls.performanceEmotion]}${(controls.emotionIntensity ?? 5) !== 5 ? ` (${controls.emotionIntensity}/10)` : ''}` : '',
    controls.visualLook !== 'auto' ? VISUAL_LOOK_LABELS[controls.visualLook] : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function compileDirectorDirective(raw: unknown, target: DirectorPromptTarget = 'video'): string {
  const controls = normalizeDirectorControls(raw);
  const parts: string[] = [];
  if (controls.cameraMotion !== 'auto') {
    parts.push(
      target === 'frame' ? CAMERA_FRAME[controls.cameraMotion] : CAMERA_VIDEO[controls.cameraMotion]
    );
  }
  if (controls.lensFraming !== 'auto') parts.push(LENS_TEXT[controls.lensFraming]);
  if (controls.performanceEmotion !== 'auto') {
    const lvl = controls.emotionIntensity ?? 5;
    const suffix = lvl !== 5 ? ` (${lvl <= 3 ? 'subtle, restrained' : lvl >= 8 ? 'high-intensity, heightened' : 'balanced'} intensity, ${lvl}/10)` : '';
    parts.push(`${EMOTION_TEXT[controls.performanceEmotion]}${suffix}`);
  }
  if (controls.visualLook !== 'auto') parts.push(LOOK_TEXT[controls.visualLook]);
  if (!parts.length) return '';
  return `${DIRECTOR_DIRECTIVE_PREFIX} ${parts.join('; ')}.`;
}

export function appendDirectorDirective(
  prompt: string,
  raw: unknown,
  target: DirectorPromptTarget = 'video'
): string {
  const body = String(prompt || '').trim();
  const directive = compileDirectorDirective(raw, target);
  if (!directive) return body;
  if (body.includes(DIRECTOR_DIRECTIVE_PREFIX)) return body;
  return body ? `${body} ${directive}` : directive;
}

export function directorControlsFromShot(shot: unknown): DirectorControls {
  if (!shot || typeof shot !== 'object') return { ...DEFAULT_DIRECTOR_CONTROLS };
  return normalizeDirectorControls((shot as { directorControls?: unknown }).directorControls);
}

export function applyShotDirectorControls(
  prompt: string,
  shot: unknown,
  target: DirectorPromptTarget
): string {
  return appendDirectorDirective(prompt, directorControlsFromShot(shot), target);
}

export function findShotDirectorControls(
  shots: unknown,
  shotId: unknown
): DirectorControls {
  if (!Array.isArray(shots) || typeof shotId !== 'string' || !shotId) {
    return { ...DEFAULT_DIRECTOR_CONTROLS };
  }
  const shot = shots.find((row) => row && typeof row === 'object' && (row as { id?: unknown }).id === shotId);
  return directorControlsFromShot(shot);
}

export function directorTrainingPayload(input: {
  shotId?: string;
  shotNumber?: number;
  controls: unknown;
  target?: DirectorPromptTarget;
}): {
  shotId?: string;
  shotNumber?: number;
  target?: DirectorPromptTarget;
  directorControls: DirectorControls;
  directive: string;
  summary: string;
} | null {
  const controls = normalizeDirectorControls(input.controls);
  if (!hasDirectorOverrides(controls)) return null;
  const target = input.target || 'video';
  return {
    shotId: input.shotId,
    shotNumber: input.shotNumber,
    target,
    directorControls: controls,
    directive: compileDirectorDirective(controls, target),
    summary: directorControlsSummary(controls),
  };
}
