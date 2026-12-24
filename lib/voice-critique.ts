/**
 * Voice critique core — pure, deterministic, zero-cost (no network, no paid APIs).
 * Safe to import from client components: no Node built-ins here.
 *
 *  - sanitizeTtsText: strip unspoken stage directions, keep verified xAI speech tags
 *  - critiqueScriptEmotion: pre-render script check (stage directions, flat delivery, pacing)
 *  - analyzeAudioPcm: DSP critique of mono PCM (robotic monotone, emotion match, clipping…)
 *  - parseWavPcm / critiqueAudioBuffer: WAV decoding in pure TS; compressed media via ffmpeg
 *
 * Tag lists verified against https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
 * (14 inline tags, 12 wrapping tags).
 */

/** Official xAI TTS inline tags `[tag]` — placed at a point in the text. */
export const XAI_TTS_INLINE_TAGS = [
  '[pause]',
  '[long-pause]',
  '[hum-tune]',
  '[laugh]',
  '[chuckle]',
  '[giggle]',
  '[cry]',
  '[tsk]',
  '[tongue-click]',
  '[lip-smack]',
  '[breath]',
  '[inhale]',
  '[exhale]',
  '[sigh]',
] as const;

/** Official xAI TTS wrapping tags `<tag>…</tag>` — wrap a phrase to change delivery. */
export const XAI_TTS_WRAPPING_TAGS = [
  'soft',
  'whisper',
  'loud',
  'build-intensity',
  'decrease-intensity',
  'higher-pitch',
  'lower-pitch',
  'slow',
  'fast',
  'sing-song',
  'singing',
  'emphasis',
] as const;

const INLINE_SET = new Set<string>(XAI_TTS_INLINE_TAGS.map((t) => t.slice(1, -1)));
const WRAPPING_SET = new Set<string>(XAI_TTS_WRAPPING_TAGS);

export type VoiceEmotion =
  | 'neutral'
  | 'excited'
  | 'angry'
  | 'laughing'
  | 'whisper'
  | 'sad'
  | 'sarcastic'
  | 'urgent'
  | 'deadpan'
  | 'robot';

export const VOICE_EMOTIONS: VoiceEmotion[] = [
  'neutral',
  'excited',
  'angry',
  'laughing',
  'whisper',
  'sad',
  'sarcastic',
  'urgent',
  'deadpan',
  'robot',
];

export type CritiqueStatus = 'pass' | 'review' | 'regen_recommended';
export type CritiqueAction = 'keep' | 'adjust_tags' | 'redub_tts' | 'regen_video_audio';
export type VoiceAudioSource = 'tts_dub' | 'video_audio';

/* ------------------------------------------------------------------ */
/* Sanitizer                                                           */
/* ------------------------------------------------------------------ */

export type SanitizeResult = {
  sanitized: string;
  strippedStages: string[];
  keptInlineTags: string[];
  keptWrappingTags: string[];
};

function tidyWhitespace(text: string): string {
  return text
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .replace(/([\(\[]) +/g, '$1')
    .replace(/ +([\)\]])/g, '$1')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[,;:]+\s*/, '')
    .trim();
}

/**
 * Remove unspoken stage directions — (whispering), *sighs*, [angrily], _beat_, <angry> —
 * while preserving the verified xAI inline and wrapping tags. Normal punctuation is kept.
 */
export function sanitizeTtsText(input: unknown): SanitizeResult {
  const strippedStages: string[] = [];
  const keptInlineTags: string[] = [];
  const keptWrappingTags: string[] = [];
  let text = typeof input === 'string' ? input : '';

  // [bracketed] — keep verified inline tags (normalised to lowercase), drop anything else.
  text = text.replace(/\[([^\[\]\n]{0,80})\]/g, (m, inner: string) => {
    const key = inner.trim().toLowerCase();
    if (INLINE_SET.has(key)) {
      keptInlineTags.push(`[${key}]`);
      return `[${key}]`;
    }
    strippedStages.push(m);
    return ' ';
  });

  // <tag> / </tag> — keep verified wrapping tags only. "<" not followed by a letter is left alone.
  text = text.replace(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)\s*>/g, (m, slash: string, name: string) => {
    const key = name.toLowerCase();
    if (WRAPPING_SET.has(key)) {
      const tag = `<${slash}${key}>`;
      keptWrappingTags.push(tag);
      return tag;
    }
    strippedStages.push(m);
    return ' ';
  });

  // (parenthetical) stage directions.
  text = text.replace(/\(([^()\n]{0,120})\)/g, (m) => {
    strippedStages.push(m);
    return ' ';
  });

  // *asterisk* stage directions.
  text = text.replace(/\*+([^*\n]{1,120}?)\*+/g, (m) => {
    strippedStages.push(m);
    return ' ';
  });

  // _underscored_ stage directions (not snake_case words).
  text = text.replace(/(^|[\s(\[])_([^_\n]{1,120})_(?=$|[\s.,!?;:)\]])/g, (_m, lead: string, inner: string) => {
    strippedStages.push(`_${inner}_`);
    return `${lead} `;
  });

  return { sanitized: tidyWhitespace(text), strippedStages, keptInlineTags, keptWrappingTags };
}

/* ------------------------------------------------------------------ */
/* Script emotion pre-check                                            */
/* ------------------------------------------------------------------ */

export type ScriptEmotionInput = {
  text: string;
  expectedEmotion?: string;
  isRobotCharacter?: boolean;
  /** Other lines in the scene (in order) to compare pacing/energy against. */
  sceneLines?: string[];
};

export type ScriptEmotionCheck = {
  status: CritiqueStatus;
  reasons: string[];
  suggestions: string[];
  sanitized: string;
  strippedStages: string[];
  detectedEmotion: VoiceEmotion | null;
  hasExpressiveTags: boolean;
  expectedEmotion: VoiceEmotion | null;
};

const EMOTION_WORDS: Record<Exclude<VoiceEmotion, 'neutral'>, RegExp> = {
  angry: /\b(angry|angrily|furious|furiously|rage|mad|yell(?:s|ing|ed)?|shout(?:s|ing|ed)?|scream(?:s|ing|ed)?|snarl(?:s|ing)?|growl(?:s|ing)?)\b/i,
  excited: /\b(excited|excitedly|thrilled|ecstatic|amaz(?:ed|ing)|incredible|awesome|hooray|yay|woohoo|can'?t believe)\b/i,
  laughing: /\b(laugh(?:s|ing|ed|ter)?|haha+|hehe+|lol|giggl(?:e|es|ing)|chuckl(?:e|es|ing))\b/i,
  whisper: /\b(whisper(?:s|ing|ed)?|quietly|hush|under (?:his|her|their) breath)\b/i,
  sad: /\b(sad|sadly|cry(?:ing|s)?|tearful|sob(?:s|bing)?|heartbroken|miserable|grief)\b/i,
  sarcastic: /\b(sarcastic(?:ally)?|yeah,? right|oh,? great|sure,? whatever|wow,? amazing)\b/i,
  urgent: /\b(hurry|urgent(?:ly)?|now!|run!|quick(?:ly)?|watch out|look out|help!)\b/i,
  deadpan: /\b(deadpan|flatly|monotone|dryly)\b/i,
  robot: /\b(robot(?:ic|ically)?|mechanical(?:ly)?|processing)\b/i,
};

/** Tags / wrappers that carry expression for a given emotion. */
const EMOTION_TAGS: Record<VoiceEmotion, string[]> = {
  neutral: [],
  angry: ['[breath]', '<loud>', '<emphasis>', '<build-intensity>', '<fast>', '<higher-pitch>'],
  excited: ['<loud>', '<fast>', '<higher-pitch>', '<build-intensity>', '<emphasis>', '[laugh]', '[giggle]'],
  laughing: ['[laugh]', '[chuckle]', '[giggle]'],
  whisper: ['<whisper>', '<soft>'],
  sad: ['[cry]', '[sigh]', '<soft>', '<slow>', '<lower-pitch>', '<decrease-intensity>', '[pause]', '[long-pause]'],
  sarcastic: ['<slow>', '<emphasis>', '[pause]', '[tsk]', '<sing-song>'],
  urgent: ['<fast>', '<loud>', '<build-intensity>', '[breath]', '[inhale]'],
  deadpan: ['<slow>', '[pause]'],
  robot: [],
};

export function normalizeEmotion(value: unknown): VoiceEmotion | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if ((VOICE_EMOTIONS as string[]).includes(v)) return v as VoiceEmotion;
  const alias: Record<string, VoiceEmotion> = {
    happy: 'excited',
    joy: 'excited',
    joyful: 'excited',
    furious: 'angry',
    mad: 'angry',
    laugh: 'laughing',
    whispering: 'whisper',
    whispered: 'whisper',
    crying: 'sad',
    sorrow: 'sad',
    sarcasm: 'sarcastic',
    panic: 'urgent',
    panicked: 'urgent',
    flat: 'deadpan',
    robotic: 'robot',
  };
  return alias[v] || null;
}

function detectEmotionInText(text: string): VoiceEmotion | null {
  for (const key of Object.keys(EMOTION_WORDS) as Array<Exclude<VoiceEmotion, 'neutral'>>) {
    if (EMOTION_WORDS[key].test(text)) return key;
  }
  return null;
}

function pacingSignature(text: string): string {
  const s = sanitizeTtsText(text);
  const words = s.sanitized.replace(/<[^>]+>|\[[^\]]+\]/g, ' ').split(/\s+/).filter(Boolean).length;
  const bucket = words <= 4 ? 'short' : words <= 12 ? 'medium' : 'long';
  const end = /!\s*$/.test(s.sanitized) ? '!' : /\?\s*$/.test(s.sanitized) ? '?' : /\.{3}|…/.test(s.sanitized) ? '...' : '.';
  const expressive = s.keptInlineTags.length + s.keptWrappingTags.length;
  return `${bucket}|${end}|${expressive > 0 ? 'tagged' : 'plain'}`;
}

/** Zero-cost pre-render check on a dub line before any TTS spend. */
export function critiqueScriptEmotion(input: ScriptEmotionInput): ScriptEmotionCheck {
  const raw = typeof input.text === 'string' ? input.text : '';
  const s = sanitizeTtsText(raw);
  const reasons: string[] = [];
  const suggestions: string[] = [];
  const expected = normalizeEmotion(input.expectedEmotion);
  const robot = input.isRobotCharacter === true || expected === 'robot';
  const hasExpressiveTags = s.keptInlineTags.length + s.keptWrappingTags.length > 0;
  let status: CritiqueStatus = 'pass';
  const bump = (next: CritiqueStatus) => {
    if (next === 'regen_recommended' || status === 'pass') status = next;
  };

  if (s.strippedStages.length > 0) {
    reasons.push(
      `Unspoken stage direction${s.strippedStages.length > 1 ? 's' : ''} removed before TTS: ${s.strippedStages
        .slice(0, 4)
        .join(', ')}. xAI would otherwise read them aloud.`
    );
    const dirEmotion = detectEmotionInText(s.strippedStages.join(' '));
    const target = dirEmotion || (expected && expected !== 'neutral' ? expected : null);
    if (target && EMOTION_TAGS[target].length) {
      suggestions.push(`Express "${target}" with a speech tag instead, e.g. ${EMOTION_TAGS[target].slice(0, 2).join(' or ')}.`);
    } else {
      suggestions.push('Use a verified xAI speech tag (e.g. [sigh], [pause], <whisper>…</whisper>) instead of a stage direction.');
    }
    bump('review');
  }

  const cue = detectEmotionInText(s.strippedStages.join(' '));
  const detectedEmotion = expected && expected !== 'neutral' ? expected : cue || detectEmotionInText(s.sanitized);
  const flatEmotions: VoiceEmotion[] = ['angry', 'excited', 'laughing', 'whisper', 'sad', 'sarcastic', 'urgent'];

  if (!robot && detectedEmotion && flatEmotions.includes(detectedEmotion)) {
    const wanted = EMOTION_TAGS[detectedEmotion];
    const kept = [...s.keptInlineTags, ...s.keptWrappingTags];
    const matches = kept.some((t) => wanted.includes(t));
    if (!matches) {
      reasons.push(
        `Line reads as "${detectedEmotion}" but has no matching expressive speech tag, so delivery may come out flat.`
      );
      suggestions.push(`Try adding ${wanted.slice(0, 3).join(', ')}.`);
      bump('review');
    }
  }

  if (Array.isArray(input.sceneLines) && input.sceneLines.length >= 2 && !robot) {
    const sigs = input.sceneLines.map(pacingSignature);
    let run = 1;
    let longest = 1;
    for (let i = 1; i < sigs.length; i++) {
      run = sigs[i] === sigs[i - 1] ? run + 1 : 1;
      longest = Math.max(longest, run);
    }
    if (longest >= 3) {
      reasons.push(
        `${longest} consecutive lines share the same pacing and energy (length, ending, no tag changes); the exchange may sound monotone.`
      );
      suggestions.push('Vary pacing with [pause], <fast>/<slow>, or emphasis on the beat that turns the scene.');
      bump('review');
    }
  }

  if (robot && status === 'pass' && s.strippedStages.length === 0) {
    suggestions.push('Robot / deadpan character: flat delivery is intentional and is not flagged.');
  }

  return {
    status,
    reasons,
    suggestions,
    sanitized: s.sanitized,
    strippedStages: s.strippedStages,
    detectedEmotion: detectedEmotion || null,
    hasExpressiveTags,
    expectedEmotion: expected,
  };
}

/* ------------------------------------------------------------------ */
/* PCM analysis                                                        */
/* ------------------------------------------------------------------ */

export type AudioCritiqueMetrics = {
  durationSec: number;
  sampleRate: number;
  peakDbfs: number;
  rmsDbfs: number;
  clippingRatio: number;
  dynamicRangeDb: number;
  activeRatio: number;
  silenceRatio: number;
  voicedRatio: number;
  pitchMeanHz: number | null;
  pitchStdHz: number | null;
  pitchCv: number | null;
  pitchRangeSemitones: number | null;
  energyCv: number;
  envelopeFlatness: number;
  zcrCv: number;
  tailRmsDbfs: number;
  abruptTail: boolean;
};

export type AudioCritiqueOptions = {
  expectedEmotion?: string;
  isRobotCharacter?: boolean;
  source?: VoiceAudioSource;
  /** Optional line text for the script pre-check (included by the API, not required). */
  text?: string;
};

export type AudioCritique = {
  status: CritiqueStatus;
  roboticScore: number;
  emotionMatchScore: number;
  recommendedAction: CritiqueAction;
  nextStep: string;
  reasons: string[];
  metrics: AudioCritiqueMetrics;
  expectedEmotion: VoiceEmotion | null;
  source: VoiceAudioSource;
};

const EPS = 1e-12;
const db = (x: number) => 20 * Math.log10(Math.max(x, EPS));
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = clamp((sorted.length - 1) * p, 0, sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function std(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

function cv(xs: number[]): number {
  const m = mean(xs);
  return Math.abs(m) > EPS ? std(xs) / Math.abs(m) : 0;
}

/** Normalized-autocorrelation F0 estimate for one frame; null when unvoiced. */
function framePitch(frame: Float32Array, sampleRate: number): number | null {
  const n = frame.length;
  const minLag = Math.max(2, Math.floor(sampleRate / 450));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / 75));
  if (maxLag <= minLag) return null;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += frame[i] * frame[i];
  if (energy <= EPS) return null;
  const corr = new Float64Array(maxLag + 2);
  let bestLag = -1;
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let e1 = 0;
    let e2 = 0;
    for (let i = 0; i + lag < n; i++) {
      sum += frame[i] * frame[i + lag];
      e1 += frame[i] * frame[i];
      e2 += frame[i + lag] * frame[i + lag];
    }
    const norm = Math.sqrt(e1 * e2);
    const c = norm > EPS ? sum / norm : 0;
    corr[lag] = c;
    if (c > best) {
      best = c;
      bestLag = lag;
    }
  }
  if (bestLag < 0 || best < 0.6) return null;
  // Prefer the first strong local peak to avoid octave-down errors.
  for (let lag = minLag + 1; lag < bestLag; lag++) {
    if (corr[lag] >= 0.85 * best && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      bestLag = lag;
      break;
    }
  }
  // Parabolic interpolation around the peak.
  let lag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = corr[bestLag - 1];
    const b = corr[bestLag];
    const c = corr[bestLag + 1];
    const denom = a - 2 * b + c;
    if (Math.abs(denom) > EPS) lag = bestLag + (0.5 * (a - c)) / denom;
  }
  const f0 = sampleRate / lag;
  return f0 >= 70 && f0 <= 460 ? f0 : null;
}

type EmotionProfile = {
  pitchCv: [number, number];
  dyn: [number, number];
  level: [number, number];
  flatOk: boolean;
};

const PROFILES: Record<VoiceEmotion, EmotionProfile> = {
  neutral: { pitchCv: [0.04, 0.35], dyn: [6, 40], level: [-34, -10], flatOk: false },
  excited: { pitchCv: [0.1, 0.6], dyn: [10, 45], level: [-28, -8], flatOk: false },
  angry: { pitchCv: [0.08, 0.6], dyn: [9, 45], level: [-26, -6], flatOk: false },
  laughing: { pitchCv: [0.08, 0.7], dyn: [12, 50], level: [-30, -6], flatOk: false },
  whisper: { pitchCv: [0, 0.3], dyn: [4, 40], level: [-60, -26], flatOk: true },
  sad: { pitchCv: [0.03, 0.3], dyn: [5, 35], level: [-40, -16], flatOk: false },
  sarcastic: { pitchCv: [0.06, 0.5], dyn: [7, 40], level: [-34, -10], flatOk: false },
  urgent: { pitchCv: [0.07, 0.6], dyn: [8, 45], level: [-27, -6], flatOk: false },
  deadpan: { pitchCv: [0, 0.12], dyn: [0, 14], level: [-40, -10], flatOk: true },
  robot: { pitchCv: [0, 0.1], dyn: [0, 14], level: [-40, -8], flatOk: true },
};

function rangeScore(value: number, [lo, hi]: [number, number], slack: number): number {
  if (value >= lo && value <= hi) return 1;
  const dist = value < lo ? lo - value : value - hi;
  return clamp(1 - dist / slack, 0, 1);
}

export const NEXT_STEP_TEXT: Record<CritiqueAction, string> = {
  keep: 'Keep this audio.',
  adjust_tags: 'Adjust speech tags or expected emotion and re-check before spending on a re-take.',
  redub_tts: 'Re-dub TTS: regenerate this dub line with expressive tags that match the script.',
  regen_video_audio:
    'Regenerate video (or re-dub): the native video audio sounds robotic or has the wrong emotion, so regenerate the video or swap in a TTS re-dub.',
};

/**
 * Deterministic DSP critique of normalized mono PCM (values in [-1, 1]).
 */
export function analyzeAudioPcm(
  samples: Float32Array,
  sampleRate: number,
  opts: AudioCritiqueOptions = {}
): AudioCritique {
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 16000;
  const source: VoiceAudioSource = opts.source === 'video_audio' ? 'video_audio' : 'tts_dub';
  const expected = normalizeEmotion(opts.expectedEmotion);
  const robot = opts.isRobotCharacter === true || expected === 'robot' || expected === 'deadpan';
  const reasons: string[] = [];
  const n = samples.length;
  const durationSec = n / sr;

  let peak = 0;
  let sumSq = 0;
  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sumSq += samples[i] * samples[i];
    if (a >= 0.99) clipped++;
  }
  const rms = n ? Math.sqrt(sumSq / n) : 0;
  const peakDbfs = db(peak);
  const rmsDbfs = db(rms);
  const clippingRatio = n ? clipped / n : 0;

  // Frames: 40 ms window, 10 ms hop
  const win = Math.max(64, Math.round(sr * 0.04));
  const hop = Math.max(16, Math.round(sr * 0.01));
  const frameRms: number[] = [];
  const frameZcr: number[] = [];
  const frameStart: number[] = [];
  for (let start = 0; start + win <= n; start += hop) {
    let sq = 0;
    let zc = 0;
    let prev = samples[start];
    for (let i = 0; i < win; i++) {
      const v = samples[start + i];
      sq += v * v;
      if (i > 0 && ((v >= 0 && prev < 0) || (v < 0 && prev >= 0))) zc++;
      prev = v;
    }
    frameRms.push(Math.sqrt(sq / win));
    frameZcr.push(zc / win);
    frameStart.push(start);
  }

  const peakFrame = frameRms.reduce((a, b) => Math.max(a, b), 0);
  // Active = within 35 dB of the loudest frame and above -55 dBFS.
  const activeThresh = Math.max(peakFrame * 10 ** (-35 / 20), 10 ** (-55 / 20));
  const activeIdx: number[] = [];
  frameRms.forEach((r, i) => {
    if (r >= activeThresh && peakFrame > 0) activeIdx.push(i);
  });
  const activeRatio = frameRms.length ? activeIdx.length / frameRms.length : 0;
  const silenceRatio = 1 - activeRatio;

  const activeDb = activeIdx.map((i) => db(frameRms[i])).sort((a, b) => a - b);
  const dynamicRangeDb = activeDb.length ? percentile(activeDb, 0.95) - percentile(activeDb, 0.1) : 0;
  const activeLin = activeIdx.map((i) => frameRms[i]);
  const energyCv = cv(activeLin);

  const smooth: number[] = [];
  for (let k = 0; k < activeLin.length; k++) {
    const a = activeLin[Math.max(0, k - 2)];
    const b = activeLin[k];
    const c = activeLin[Math.min(activeLin.length - 1, k + 2)];
    smooth.push((a + b + c) / 3);
  }
  const envelopeFlatness = smooth.length ? clamp(1 - cv(smooth), 0, 1) : 1;
  const zcrCv = cv(activeIdx.map((i) => frameZcr[i]));

  // Pitch contour on active frames.
  const pitches: number[] = [];
  const scratch = new Float32Array(win);
  for (const i of activeIdx) {
    const start = frameStart[i];
    let m = 0;
    for (let k = 0; k < win; k++) m += samples[start + k];
    m /= win;
    for (let k = 0; k < win; k++) scratch[k] = samples[start + k] - m;
    const f0 = framePitch(scratch, sr);
    if (f0 !== null) pitches.push(f0);
  }
  const voicedRatio = activeIdx.length ? pitches.length / activeIdx.length : 0;
  const pitchMeanHz = pitches.length ? mean(pitches) : null;
  const pitchStdHz = pitches.length ? std(pitches) : null;
  const pitchCv = pitches.length >= 3 && pitchMeanHz ? pitchStdHz! / pitchMeanHz : null;
  let pitchRangeSemitones: number | null = null;
  if (pitches.length >= 3) {
    const sorted = [...pitches].sort((a, b) => a - b);
    const lo = percentile(sorted, 0.05);
    const hi = percentile(sorted, 0.95);
    pitchRangeSemitones = lo > 0 ? 12 * Math.log2(hi / lo) : null;
  }

  // Tail: last 80 ms RMS.
  const tailLen = Math.min(n, Math.round(sr * 0.08));
  let tailSq = 0;
  for (let i = n - tailLen; i < n; i++) if (i >= 0) tailSq += samples[i] * samples[i];
  const tailRms = tailLen > 0 ? Math.sqrt(tailSq / tailLen) : 0;
  const tailRmsDbfs = db(tailRms);
  const medianActive = activeDb.length ? percentile(activeDb, 0.5) : -120;
  // Abrupt cut: the tail is loud AND louder than the audio just before it (a sustained tone that
  // simply ends is not a cut; a word chopped mid-phoneme after a decay is).
  const preLen = Math.min(Math.max(0, n - tailLen), Math.round(sr * 0.16));
  let preSq = 0;
  for (let i = n - tailLen - preLen; i < n - tailLen; i++) if (i >= 0) preSq += samples[i] * samples[i];
  const preRmsDbfs = db(preLen > 0 ? Math.sqrt(preSq / preLen) : 0);
  const abruptTail =
    tailLen > 0 &&
    preLen > 0 &&
    tailRmsDbfs > -40 &&
    tailRmsDbfs > medianActive - 6 &&
    tailRmsDbfs > preRmsDbfs + 6;

  const metrics: AudioCritiqueMetrics = {
    durationSec: round(durationSec, 3),
    sampleRate: sr,
    peakDbfs: round(peakDbfs),
    rmsDbfs: round(rmsDbfs),
    clippingRatio: round(clippingRatio, 5),
    dynamicRangeDb: round(dynamicRangeDb),
    activeRatio: round(activeRatio, 3),
    silenceRatio: round(silenceRatio, 3),
    voicedRatio: round(voicedRatio, 3),
    pitchMeanHz: pitchMeanHz === null ? null : round(pitchMeanHz, 1),
    pitchStdHz: pitchStdHz === null ? null : round(pitchStdHz, 1),
    pitchCv: pitchCv === null ? null : round(pitchCv, 4),
    pitchRangeSemitones: pitchRangeSemitones === null ? null : round(pitchRangeSemitones),
    energyCv: round(energyCv, 4),
    envelopeFlatness: round(envelopeFlatness, 4),
    zcrCv: round(zcrCv, 4),
    tailRmsDbfs: round(tailRmsDbfs),
    abruptTail,
  };

  const finish = (
    status: CritiqueStatus,
    roboticScore: number,
    emotionMatchScore: number,
    recommendedAction: CritiqueAction
  ): AudioCritique => ({
    status,
    roboticScore: Math.round(clamp(roboticScore, 0, 100)),
    emotionMatchScore: Math.round(clamp(emotionMatchScore, 0, 100)),
    recommendedAction,
    nextStep: NEXT_STEP_TEXT[recommendedAction],
    reasons,
    metrics,
    expectedEmotion: expected,
    source,
  });
  const regenAction: CritiqueAction = source === 'video_audio' ? 'regen_video_audio' : 'redub_tts';

  if (n === 0 || peakDbfs < -45 || activeIdx.length === 0 || durationSec < 0.15) {
    reasons.push('Audio is silent or nearly silent (peak ' + metrics.peakDbfs + ' dBFS).');
    return finish('regen_recommended', 100, 0, regenAction);
  }

  // Robotic score (0..100, higher = more robotic)
  const pitchFlat = pitchCv === null ? 0.5 : clamp((0.1 - pitchCv) / (0.1 - 0.015), 0, 1);
  const rangeFlat =
    pitchRangeSemitones === null ? 0.5 : clamp((3 - pitchRangeSemitones) / (3 - 0.5), 0, 1);
  const energyFlat = clamp((12 - dynamicRangeDb) / (12 - 3), 0, 1);
  const envFlat = clamp((envelopeFlatness - 0.6) / 0.35, 0, 1);
  const zcrFlat = clamp((0.12 - zcrCv) / 0.1, 0, 1);

  let robotic =
    100 * (0.35 * pitchFlat + 0.15 * rangeFlat + 0.25 * energyFlat + 0.15 * envFlat + 0.1 * zcrFlat);
  if (silenceRatio < 0.03 && energyFlat > 0.6) robotic += 5;
  robotic = clamp(robotic, 0, 100);

  // Emotion match
  const profileEmotion: VoiceEmotion = robot ? (expected === 'deadpan' ? 'deadpan' : 'robot') : expected || 'neutral';
  const profile = PROFILES[profileEmotion];
  const pc = pitchCv ?? 0;
  let emotionMatch: number;
  if (robot) {
    const flatness =
      1 - 0.5 * clamp((pc - 0.12) / 0.2, 0, 1) - 0.5 * clamp((dynamicRangeDb - 16) / 20, 0, 1);
    emotionMatch = 100 * clamp(flatness, 0, 1);
  } else {
    const pScore = pitchCv === null ? 0.5 : rangeScore(pc, profile.pitchCv, 0.08);
    const dScore = rangeScore(dynamicRangeDb, profile.dyn, 8);
    const lScore = rangeScore(rmsDbfs, profile.level, 10);
    emotionMatch = 100 * (0.4 * pScore + 0.35 * dScore + 0.25 * lScore);
    if (!profile.flatOk && robotic >= 70) emotionMatch = Math.min(emotionMatch, 35);
    if (!profile.flatOk && robotic >= 55) emotionMatch = Math.min(emotionMatch, 55);
  }

  let status: CritiqueStatus = 'pass';
  let action: CritiqueAction = 'keep';

  if (clippingRatio > 0.001) {
    reasons.push(
      'Clipping detected: ' + round(clippingRatio * 100, 2) + '% of samples are at or above full scale.'
    );
    status = 'review';
    action = 'adjust_tags';
  }
  if (abruptTail) {
    reasons.push('Abrupt ending: the last 80 ms is still loud, so the line may be cut off.');
    if (status === 'pass') status = 'review';
    if (action === 'keep') action = 'adjust_tags';
  }

  if (robot) {
    reasons.push(
      (profileEmotion === 'deadpan' ? 'Deadpan' : 'Robot') +
        ' character: flat, steady delivery is intentional, so monotone is not flagged.'
    );
    if (robotic < 35) {
      reasons.push('Delivery varies a lot for a robot / deadpan character; check it still sounds intentional.');
      if (status === 'pass') status = 'review';
      if (action === 'keep') action = 'adjust_tags';
    }
    return finish(status, robotic, emotionMatch, action);
  }

  if (robotic >= 70) {
    reasons.push(
      'Sounds robotic / monotone: pitch and loudness barely change (pitch CV ' +
        (metrics.pitchCv ?? 'n/a') +
        ', dynamic range ' +
        metrics.dynamicRangeDb +
        ' dB).'
    );
    return finish('regen_recommended', robotic, emotionMatch, regenAction);
  }
  if (expected && expected !== 'neutral' && emotionMatch < 45) {
    reasons.push(
      'Emotion mismatch: delivery does not match the expected "' +
        expected +
        '" emotion (match ' +
        Math.round(emotionMatch) +
        '/100).'
    );
    return finish('regen_recommended', robotic, emotionMatch, regenAction);
  }
  if (robotic >= 50) {
    reasons.push('Delivery is fairly flat; consider expressive tags or a different take.');
    if (status === 'pass') status = 'review';
    if (action === 'keep') action = 'adjust_tags';
  }
  if (expected && expected !== 'neutral' && emotionMatch < 65) {
    reasons.push('Emotion only partly matches the expected "' + expected + '" emotion.');
    if (status === 'pass') status = 'review';
    if (action === 'keep') action = 'adjust_tags';
  }
  if (status === 'pass') reasons.push('Delivery has natural pitch and loudness variation.');
  return finish(status, robotic, emotionMatch, action);
}

/* ------------------------------------------------------------------ */
/* WAV decoding (pure TypeScript)                                      */
/* ------------------------------------------------------------------ */

export type DecodedPcm = { samples: Float32Array; sampleRate: number };

function fourCC(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

export function isWavBuffer(buf: Uint8Array): boolean {
  return buf.length >= 12 && fourCC(buf, 0) === 'RIFF' && fourCC(buf, 8) === 'WAVE';
}

/** Decode RIFF/WAVE PCM 8/16/24/32-bit or IEEE float32 (incl. WAVE_FORMAT_EXTENSIBLE) to mono. */
export function parseWavPcm(buf: Uint8Array): DecodedPcm {
  if (!isWavBuffer(buf)) throw new Error('Not a RIFF/WAVE file');
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 12;
  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataStart = -1;
  let dataLen = 0;
  while (offset + 8 <= buf.length) {
    const id = fourCC(buf, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = view.getUint16(body + 24, true);
    } else if (id === 'data') {
      dataStart = body;
      dataLen = Math.min(size, buf.length - body);
    }
    offset = body + size + (size & 1);
  }
  if (dataStart < 0 || !channels || !sampleRate || !bits) throw new Error('WAV missing fmt or data chunk');
  const bytesPer = bits / 8;
  if (![1, 2, 3, 4].includes(bytesPer)) throw new Error('Unsupported WAV bit depth ' + bits);
  if (!(format === 1 || (format === 3 && bits === 32))) throw new Error('Unsupported WAV format ' + format);
  const frames = Math.floor(dataLen / (bytesPer * channels));
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let acc = 0;
    for (let c = 0; c < channels; c++) {
      const p = dataStart + (f * channels + c) * bytesPer;
      let v = 0;
      if (format === 3) v = view.getFloat32(p, true);
      else if (bits === 8) v = (buf[p] - 128) / 128;
      else if (bits === 16) v = view.getInt16(p, true) / 32768;
      else if (bits === 24) {
        let x = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
        if (x & 0x800000) x -= 0x1000000;
        v = x / 8388608;
      } else v = view.getInt32(p, true) / 2147483648;
      acc += v;
    }
    out[f] = clamp(acc / channels, -1, 1);
  }
  return { samples: out, sampleRate };
}

export type BufferCritique =
  | ({ available: true; decodedVia: 'wav' | 'ffmpeg' } & AudioCritique)
  | { available: false; reason: string };

export const FFMPEG_DECODE_RATE = 16000;
const FFMPEG_TIMEOUT_MS = 20_000;

/**
 * Critique an audio/video container buffer. WAV is decoded in pure TS; MP3/MP4/WebM and
 * other compressed media are decoded to mono 16 kHz PCM with ffmpeg when installed.
 * Server-side only for compressed media. Never calls a paid API.
 */
export async function critiqueAudioBuffer(
  buffer: Uint8Array,
  opts: AudioCritiqueOptions = {}
): Promise<BufferCritique> {
  const buf = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer as ArrayBufferLike);
  if (!buf.length) return { available: false, reason: 'Empty audio buffer' };
  if (isWavBuffer(buf)) {
    try {
      const { samples, sampleRate } = parseWavPcm(buf);
      return { available: true, decodedVia: 'wav', ...analyzeAudioPcm(samples, sampleRate, opts) };
    } catch (err) {
      return { available: false, reason: err instanceof Error ? err.message : 'WAV decode failed' };
    }
  }
  return decodeWithFfmpeg(buf, opts);
}

async function decodeWithFfmpeg(buf: Uint8Array, opts: AudioCritiqueOptions): Promise<BufferCritique> {
  const [{ execFile }, fs, os, path] = await Promise.all([
    import('node:child_process'),
    import('node:fs/promises'),
    import('node:os'),
    import('node:path'),
  ]);
  let dir: string | null = null;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-voice-critique-'));
    const input = path.join(dir, 'input.bin');
    await fs.writeFile(input, buf);
    const pcm = await new Promise<Buffer>((resolve, reject) => {
      execFile(
        'ffmpeg',
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          input,
          '-vn',
          '-ac',
          '1',
          '-ar',
          String(FFMPEG_DECODE_RATE),
          '-f',
          's16le',
          '-acodec',
          'pcm_s16le',
          'pipe:1',
        ],
        { encoding: 'buffer', timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 },
        (err, stdout) => (err ? reject(err) : resolve(stdout as Buffer))
      );
    });
    const count = Math.floor(pcm.length / 2);
    if (!count) return { available: false, reason: 'No audio stream found in media' };
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
    return { available: true, decodedVia: 'ffmpeg', ...analyzeAudioPcm(samples, FFMPEG_DECODE_RATE, opts) };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ENOENT') return { available: false, reason: 'ffmpeg is not available on this runtime' };
    return {
      available: false,
      reason: 'Could not decode audio: ' + (err instanceof Error ? err.message.slice(0, 200) : 'unknown error'),
    };
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
