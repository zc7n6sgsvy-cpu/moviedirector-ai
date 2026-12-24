/**
 * Script Intake Agent — deterministic, zero-cost (no LLM, no network, no paid calls).
 *
 * Parses pasted / uploaded scripts (plain text, Markdown, Fountain) and runs one of
 * four modes:
 *   - enhance: per-scene structural notes + a tightened draft
 *   - finish: detects open endings / incomplete acts and appends continuation scaffolding
 *   - produce_package: cast, locations, props, scenes, suggested shots, bridge points
 *   - expand_to_seasons: maps the script into 1-5 private lab seasons (delegates to planPrivateLabSeasons)
 *
 * Every result is a dry run: dispatched: false, dryRun: true, creditsCharged: 0.
 * Outputs are deterministic scaffolds that can be handed to a live LLM polish step later.
 */

import { auditCliffhangerChain, emptyDraft, type CliffhangerAudit, type CliffhangerChain } from '@/lib/script-draft';
import { critiqueScriptEmotion, type ScriptEmotionCheck } from '@/lib/voice-critique';
// private-lab imports this module; the cycle is safe because planPrivateLabSeasons is only called at request time.
import { planPrivateLabSeasons, type PrivateLabPlan } from '@/lib/private-lab';
import { execFileSync } from 'node:child_process';
import { accessSync, constants as fsConstants, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export const SCRIPT_INTAKE_MAX_CHARS = 250_000;
export const SCRIPT_INTAKE_MODES = ['enhance', 'finish', 'produce_package', 'expand_to_seasons'] as const;
export type ScriptIntakeMode = (typeof SCRIPT_INTAKE_MODES)[number];
export type ScriptFormat = 'fountain' | 'markdown' | 'plain';

export function isScriptIntakeMode(value: unknown): value is ScriptIntakeMode {
  return typeof value === 'string' && (SCRIPT_INTAKE_MODES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Parsed shapes
// ---------------------------------------------------------------------------

export type ScriptElementKind = 'action' | 'character' | 'parenthetical' | 'dialogue' | 'transition';

export type ScriptElement = {
  kind: ScriptElementKind;
  text: string;
  speaker?: string;
  line: number;
};

export type ParsedLocation = {
  interior: 'INT' | 'EXT' | 'INT/EXT' | 'UNSPECIFIED';
  name: string;
  timeOfDay: string | null;
  key: string;
};

export type ParsedScene = {
  id: string;
  number: number;
  episode: number | null;
  heading: string;
  location: ParsedLocation | null;
  elements: ScriptElement[];
  startLine: number;
};

export type ParsedScript = {
  format: ScriptFormat;
  title: string | null;
  scenes: ParsedScene[];
  episodeMarkers: Array<{ episode: number; label: string; line: number }>;
  charCount: number;
  truncated: boolean;
};

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

const SCENE_HEADING_RE = /^(?:\.(?=[^\.]))?\s*((?:INT|EXT|EST|I\/E|INT\.?\/EXT)\.?(?:\/EXT\.?)?)\s+(.+)$/i;
const SCENE_LABEL_RE = /^(?:#{1,4}\s*)?scene\s+\d+/i;
const TRANSITION_RE = /^(?:>\s*)?(?:[A-Z][A-Z ]*\sTO:|FADE (?:OUT|IN)\.?|FADE TO BLACK\.?|CUT TO BLACK\.?|SMASH CUT:?|DISSOLVE TO:?)$/;
const EPISODE_RE =
  /^(?:\[\s*episode(?:\s*[:#-]?\s*(\d+))?[^\]]*\]|#{1,4}\s*episode\s*(\d+)?\b.*|(?:episode|ep\.?)\s+(\d+)\b.*)$/i;
const CUE_RE = /^@?([A-Z][A-Z0-9 .'\-]{0,40}?)(?:\s*\((V\.O\.|O\.S\.|O\.C\.|CONT'D|CONTD|ON PHONE|FILTERED)\))?\s*(?:\^)?$/;

function stripMarkdown(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s*[-*]\s+(?=[A-Z])/, '');
}

function isAllCaps(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length > 0 && letters === letters.toUpperCase();
}

export function normalizeSpeaker(raw: string): string {
  return raw
    .replace(/^@/, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\^$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function titleCase(text: string): string {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function parseLocationHeading(heading: string): ParsedLocation | null {
  const clean = heading.replace(/^\./, '').replace(/^#{1,4}\s*/, '').replace(/\s+#.*#$/, '').trim();
  const m = clean.match(SCENE_HEADING_RE);
  if (!m) {
    if (SCENE_LABEL_RE.test(clean) || /^\d+[.:)]\s+/.test(clean)) {
      const name = clean.replace(/^(?:scene\s+\d+|\d+)\s*[.:)\-–]?\s*/i, '').trim() || clean;
      const inner = name.match(SCENE_HEADING_RE);
      if (inner) return parseLocationHeading(name);
      return { interior: 'UNSPECIFIED', name: name.toUpperCase(), timeOfDay: null, key: 'UNSPECIFIED|' + name.toUpperCase() };
    }
    return null;
  }
  const prefixRaw = m[1].toUpperCase().replace(/\./g, '');
  const interior: ParsedLocation['interior'] =
    prefixRaw === 'INT'
      ? 'INT'
      : prefixRaw === 'EXT' || prefixRaw === 'EST'
        ? 'EXT'
        : prefixRaw.includes('/') || prefixRaw === 'I/E'
          ? 'INT/EXT'
          : 'UNSPECIFIED';
  const rest = m[2].trim();
  const parts = rest.split(/\s+[-–—]\s+/);
  const timeOfDay = parts.length > 1 ? parts[parts.length - 1].trim().toUpperCase() : null;
  const name = (parts.length > 1 ? parts.slice(0, -1).join(' - ') : rest).replace(/\s+#.*#$/, '').trim().toUpperCase();
  return { interior, name, timeOfDay, key: interior + '|' + name };
}

function looksLikeHeading(line: string): boolean {
  const t = line.trim().replace(/^#{1,4}\s*/, '');
  if (!t) return false;
  if (SCENE_HEADING_RE.test(t)) return true;
  if (SCENE_LABEL_RE.test(line.trim())) return true;
  return false;
}

function episodeNumberFrom(line: string, fallback: number): number | null {
  const m = line.trim().match(EPISODE_RE);
  if (!m) return null;
  const n = m[1] || m[2] || m[3];
  if (n) return Number(n);
  return fallback;
}

export function detectScriptFormat(text: string): ScriptFormat {
  const lines = text.split(/\r?\n/);
  if (lines.some((l) => /^\s*(Title|Author|Credit|Draft date)\s*:/i.test(l))) return 'fountain';
  if (lines.some((l) => /^\s*\.(?=[^\s.])/.test(l) || /^\s*@/.test(l) || /^\s*>.*<$/.test(l))) return 'fountain';
  if (lines.some((l) => /^\s*#{1,6}\s+/.test(l) || /\*\*[^*]+\*\*/.test(l))) return 'markdown';
  const headings = lines.filter((l) => SCENE_HEADING_RE.test(l.trim())).length;
  return headings > 0 ? 'fountain' : 'plain';
}

export function parseScript(input: string): ParsedScript {
  const raw = typeof input === 'string' ? input.replace(/\u0000/g, '') : '';
  const truncated = raw.length > SCRIPT_INTAKE_MAX_CHARS;
  const text = raw.slice(0, SCRIPT_INTAKE_MAX_CHARS);
  const format = detectScriptFormat(text);
  const lines = text.split(/\r?\n/);

  let title: string | null = null;
  const scenes: ParsedScene[] = [];
  const episodeMarkers: ParsedScript['episodeMarkers'] = [];
  let current: ParsedScene | null = null;
  let currentEpisode: number | null = null;
  let inTitlePage = lines.slice(0, 3).some((l) => /^\s*(Title|Author|Credit|Draft date)\s*:/i.test(l));
  let lastSpeaker: string | null = null;
  let inDialogue = false;

  const ensureScene = (lineNo: number): ParsedScene => {
    if (!current) {
      current = {
        id: 'scene-' + (scenes.length + 1),
        number: scenes.length + 1,
        episode: currentEpisode,
        heading: 'UNTITLED OPENING',
        location: null,
        elements: [],
        startLine: lineNo,
      };
      scenes.push(current);
    }
    return current;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const original = lines[i];
    const line = stripMarkdown(original).trim();

    if (inTitlePage) {
      const tm = line.match(/^Title\s*:\s*(.+)$/i);
      if (tm) title = tm[1].replace(/\*\*/g, '').trim();
      if (!line && i > 0) inTitlePage = false;
      continue;
    }
    if (!line) {
      inDialogue = false;
      lastSpeaker = null;
      continue;
    }
    if (!title && /^\s*#\s+/.test(original) && !/episode|scene/i.test(original)) {
      title = original.replace(/^\s*#\s+/, '').trim();
      continue;
    }

    const epNum = episodeNumberFrom(line, episodeMarkers.length + 1);
    if (epNum !== null && !looksLikeHeading(line)) {
      currentEpisode = epNum;
      episodeMarkers.push({ episode: epNum, label: line.replace(/^\[|\]$/g, '').replace(/^#+\s*/, '').trim(), line: lineNo });
      inDialogue = false;
      continue;
    }

    if (looksLikeHeading(line)) {
      const heading = line.replace(/^#{1,4}\s*/, '').replace(/^\.(?=[^\.])/, '').trim();
      current = {
        id: 'scene-' + (scenes.length + 1),
        number: scenes.length + 1,
        episode: currentEpisode,
        heading: heading.toUpperCase(),
        location: parseLocationHeading(heading),
        elements: [],
        startLine: lineNo,
      };
      scenes.push(current);
      inDialogue = false;
      lastSpeaker = null;
      continue;
    }

    const scene = ensureScene(lineNo);

    if (TRANSITION_RE.test(line) && isAllCaps(line.replace(/^>\s*/, ''))) {
      scene.elements.push({ kind: 'transition', text: line.replace(/^>\s*/, ''), line: lineNo });
      inDialogue = false;
      lastSpeaker = null;
      continue;
    }

    // "MARA: Hello" inline plain-text / Markdown format
    const inline = line.match(/^@?([A-Z][A-Z0-9 .'\-]{0,30}?)\s*(?:\(([^)]*)\))?\s*:\s+(.+)$/);
    if (inline && isAllCaps(inline[1]) && !/^(INT|EXT|SCENE|EPISODE)$/.test(inline[1].trim())) {
      const speaker = normalizeSpeaker(inline[1]);
      scene.elements.push({ kind: 'character', text: speaker, speaker, line: lineNo });
      scene.elements.push({ kind: 'dialogue', text: inline[3].trim(), speaker, line: lineNo });
      lastSpeaker = speaker;
      inDialogue = false;
      continue;
    }

    const cueMatch = line.match(CUE_RE);
    const next = stripMarkdown(lines[i + 1] || '').trim();
    if (
      cueMatch &&
      isAllCaps(cueMatch[1]) &&
      !/[.!?]$/.test(cueMatch[1].trim()) &&
      next &&
      (!inDialogue || line.startsWith('@')) &&
      cueMatch[1].trim().split(/\s+/).length <= 4 &&
      !TRANSITION_RE.test(line)
    ) {
      const speaker = normalizeSpeaker(cueMatch[1]);
      scene.elements.push({ kind: 'character', text: speaker, speaker, line: lineNo });
      lastSpeaker = speaker;
      inDialogue = true;
      continue;
    }

    if (inDialogue && lastSpeaker) {
      if (/^\(.*\)$/.test(line)) {
        scene.elements.push({ kind: 'parenthetical', text: line, speaker: lastSpeaker, line: lineNo });
      } else {
        scene.elements.push({ kind: 'dialogue', text: line, speaker: lastSpeaker, line: lineNo });
      }
      continue;
    }

    scene.elements.push({ kind: 'action', text: line, line: lineNo });
  }

  // Drop bare "Scene N" labels that only introduce the real heading on the next line.
  const merged = scenes.filter(
    (scene, idx) => !(scene.elements.length === 0 && /^SCENE\s+\d+$/i.test(scene.heading) && idx + 1 < scenes.length)
  );
  merged.forEach((scene, idx) => {
    scene.number = idx + 1;
    scene.id = 'scene-' + (idx + 1);
  });

  return { format, title, scenes: merged, episodeMarkers, charCount: raw.length, truncated };
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function sceneText(scene: ParsedScene): string {
  return scene.elements.map((e) => e.text).join(' ');
}

function dialogueOf(scene: ParsedScene) {
  return scene.elements.filter((e) => e.kind === 'dialogue');
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

const DRY_RUN = { dispatched: false as const, dryRun: true as const, creditsCharged: 0 as const, charged: false as const };

const CONFLICT_RE =
  /\b(but|no|never|stop|why|won'?t|can'?t|fight|argu\w*|refus\w*|demand\w*|threat\w*|lie|lied|secret|steal|stole|betray\w*|angry|yell\w*|shout\w*)\b|[?!]/i;
const TURN_RE = /\b(suddenly|then|but|reveal\w*|realiz\w*|instead|until|when)\b/i;
const RESOLUTION_RE = /\b(the end|finally|at last|resolv\w*|forgiv\w*|reconcil\w*|peace|happily|together at last|fade out|fade to black)\b/i;
const CONTINUED_RE = /\b(to be continued|continued|tbc)\b/i;

// ---------------------------------------------------------------------------
// Serialize
// ---------------------------------------------------------------------------

export function serializeScript(parsed: ParsedScript): string {
  const out: string[] = [];
  if (parsed.title) out.push(parsed.title, '');
  let lastEp: number | null = null;
  for (const scene of parsed.scenes) {
    if (scene.episode !== null && scene.episode !== lastEp) out.push('[EPISODE ' + scene.episode + ']', '');
    lastEp = scene.episode;
    out.push(scene.heading);
    for (const el of scene.elements) {
      if (el.kind === 'character') out.push('', el.speaker || el.text);
      else if (el.kind === 'dialogue' || el.kind === 'parenthetical') out.push(el.text);
      else out.push('', el.text);
    }
    out.push('');
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Enhance
// ---------------------------------------------------------------------------

export type SceneEnhancementNote = {
  sceneId: string;
  sceneNumber: number;
  heading: string;
  category: 'pacing' | 'conflict' | 'dialogue' | 'structure';
  severity: 'info' | 'suggestion';
  note: string;
};

export type DialogueCritique = {
  sceneId: string;
  speaker: string;
  line: string;
  status: ScriptEmotionCheck['status'];
  reasons: string[];
  suggestions: string[];
};

export type EnhanceResult = {
  mode: 'enhance';
  notes: SceneEnhancementNote[];
  dialogueCritiques: DialogueCritique[];
  cliffhangerAudit: CliffhangerAudit & { chain: CliffhangerChain | null };
  tightenedDraft: string;
  tightenedStats: { beforeChars: number; afterChars: number; removedChars: number };
};

const FILLER_RE = /\b(?:very|really|just|quite|actually|basically|literally)\s+/gi;

/** Builds a Seed / Misread / Snap chain from the parsed script for auditCliffhangerChain. */
export function buildCliffhangerChain(parsed: ParsedScript): CliffhangerChain | null {
  if (!parsed.scenes.length) return null;
  const first = parsed.scenes[0];
  const last = parsed.scenes[parsed.scenes.length - 1];
  const opening = sceneText(first);
  const ending = sceneText(last);
  const middle = parsed.scenes.slice(1, -1).map(sceneText).join(' ').trim();
  const seedSentence =
    opening
      .split(/(?<=[.!?])\s+/)
      .find((s) => /\b(secret|strange|odd|missing|letter|key|note|promise|never|warning|map|locked)\b/i.test(s)) || '';
  const lastTransition = last.elements.filter((e) => e.kind === 'transition').map((e) => e.text).join(' ');
  return {
    shape: 'revelation',
    seed: seedSentence.slice(0, 400),
    misread: middle ? middle.slice(0, 600) : '',
    snap: parsed.scenes.length > 1 ? ending.slice(0, 400) : '',
    nextEpHook: CONTINUED_RE.test(ending + ' ' + lastTransition) ? ending.slice(0, 200) : undefined,
  };
}

function tightenElementText(text: string, action: boolean): string {
  let out = text.replace(/[ \t]+/g, ' ').trim();
  if (action) out = out.replace(FILLER_RE, '');
  return out;
}

export function enhanceScript(parsed: ParsedScript): EnhanceResult {
  const notes: SceneEnhancementNote[] = [];
  const dialogueCritiques: DialogueCritique[] = [];

  for (const scene of parsed.scenes) {
    const text = sceneText(scene);
    const words = wordCount(text);
    const dialogue = dialogueOf(scene);
    const base = { sceneId: scene.id, sceneNumber: scene.number, heading: scene.heading };

    if (words > 260) {
      notes.push({ ...base, category: 'pacing', severity: 'suggestion', note: 'Scene runs long (~' + words + ' words). Trim repeated exposition or split at the turn.' });
    } else if (words < 25 && parsed.scenes.length > 1) {
      notes.push({ ...base, category: 'pacing', severity: 'info', note: 'Scene is very short (~' + words + ' words). Confirm it earns its place or merge it with a neighbour.' });
    }
    if (!CONFLICT_RE.test(text)) {
      notes.push({ ...base, category: 'conflict', severity: 'suggestion', note: 'No clear conflict or obstacle detected. Give a character something to want and something in the way.' });
    }
    if (!TURN_RE.test(text) && words >= 25) {
      notes.push({ ...base, category: 'structure', severity: 'info', note: 'No turn detected. End the scene on a change of information, power, or emotion.' });
    }
    if (!dialogue.length) {
      notes.push({ ...base, category: 'dialogue', severity: 'info', note: 'No dialogue in this scene. Visual storytelling is fine; confirm the intent reads without words.' });
    }

    const sceneLines = dialogue.map((d) => d.text);
    dialogue.forEach((d, idx) => {
      const check = critiqueScriptEmotion({
        text: d.text,
        sceneLines: sceneLines.filter((_, j) => j !== idx),
      });
      const elIndex = scene.elements.indexOf(d);
      const prev = elIndex > 0 ? scene.elements[elIndex - 1] : undefined;
      const parenthetical = prev && prev.kind === 'parenthetical' ? prev : undefined;
      const inlineStage = /\((?:beat|pause|angry|sad|whisper\w*|shouting|laughing|sighs?)\)|\[[^\]]+\]/i.test(d.text);
      if (check.status !== 'pass' || parenthetical || inlineStage) {
        dialogueCritiques.push({
          sceneId: scene.id,
          speaker: d.speaker || 'UNKNOWN',
          line: d.text,
          status: check.status === 'pass' ? 'review' : check.status,
          reasons: [
            ...check.reasons,
            ...(parenthetical ? ['Parenthetical stage direction ' + parenthetical.text + ' will not be spoken; express it with delivery tags.'] : []),
            ...(inlineStage ? ['Inline stage direction inside the dialogue line will be read aloud unless removed.'] : []),
          ],
          suggestions: check.suggestions,
        });
      }
    });
  }

  const chain = buildCliffhangerChain(parsed);
  const cliffhangerAudit: EnhanceResult['cliffhangerAudit'] = { unearnedTwist: false, orphanedSeed: false, warnings: [], chain: null };
  if (chain) {
    const first = parsed.scenes[0];
    const draft = emptyDraft({ sentence: sceneText(first).slice(0, 400) || first.heading, scope: 'episode', presetId: 'custom' });
    draft.boxes.beginning.text = sceneText(first).slice(0, 4000);
    draft.cliffhangerChain = chain;
    const audit = auditCliffhangerChain(draft);
    Object.assign(cliffhangerAudit, audit, { chain });
    const lastScene = parsed.scenes[parsed.scenes.length - 1];
    const lastText = sceneText(lastScene) + ' ' + lastScene.elements.map((e) => e.text).join(' ');
    if (!CONTINUED_RE.test(lastText) && !RESOLUTION_RE.test(lastText) && !/[?…]\s*$|\.\.\.\s*$/.test(sceneText(lastScene).trim())) {
      cliffhangerAudit.warnings = [...cliffhangerAudit.warnings, 'Final scene neither resolves nor hooks forward. Consider a cliffhanger or a clear button ending.'];
    }
  }

  const before = serializeScript(parsed);
  const tightened: string[] = [];
  if (parsed.title) tightened.push(parsed.title.toUpperCase(), '');
  let lastEp: number | null = null;
  for (const scene of parsed.scenes) {
    if (scene.episode !== null && scene.episode !== lastEp) tightened.push('[EPISODE ' + scene.episode + ']', '');
    lastEp = scene.episode;
    tightened.push(scene.heading);
    for (const el of scene.elements) {
      if (el.kind === 'character') tightened.push('', el.speaker || el.text);
      else if (el.kind === 'dialogue' || el.kind === 'parenthetical') tightened.push(tightenElementText(el.text, false));
      else tightened.push('', tightenElementText(el.text, el.kind === 'action'));
    }
    tightened.push('');
  }
  const tightenedDraft = tightened.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';

  return {
    mode: 'enhance',
    notes,
    dialogueCritiques,
    cliffhangerAudit,
    tightenedDraft,
    tightenedStats: {
      beforeChars: before.length,
      afterChars: tightenedDraft.length,
      removedChars: Math.max(0, before.length - tightenedDraft.length),
    },
  };
}

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------

export type FinishBeat = {
  order: number;
  act: 'setup' | 'confrontation' | 'resolution';
  beat: string;
  purpose: string;
};

export type FinishSceneOutline = {
  order: number;
  heading: string;
  summary: string;
  cast: string[];
  estimatedDurationSec: number;
};

export type FinishResult = {
  mode: 'finish';
  scaffoldLabel: string;
  incomplete: boolean;
  detectedIssues: string[];
  acts: { setup: number; confrontation: number; resolution: number };
  continuationBeats: FinishBeat[];
  sceneOutlines: FinishSceneOutline[];
  finishedDraft: string;
};

export function finishScript(parsed: ParsedScript): FinishResult {
  const scenes = parsed.scenes;
  const n = scenes.length;
  const third = Math.max(1, Math.ceil(n / 3));
  const acts = {
    setup: Math.min(n, third),
    confrontation: Math.max(0, Math.min(n - third, third)),
    resolution: Math.max(0, n - 2 * third),
  };
  const last = scenes[n - 1];
  const lastText = last ? sceneText(last) : '';
  const issues: string[] = [];

  const continued = CONTINUED_RE.test(lastText);
  const endsHanging = /[?…]\s*$|\.\.\.\s*$/.test(lastText.trim());
  const resolved = Boolean(last) && RESOLUTION_RE.test(lastText) && !continued;
  if (!n) issues.push('No scenes detected.');
  if (n > 0 && n < 3) issues.push('Fewer than three scenes: the arc has no room for setup, confrontation, and resolution.');
  if (n >= 3 && acts.resolution === 0) issues.push('No resolution act detected.');
  if (continued) issues.push('Script ends on "to be continued".');
  else if (endsHanging) issues.push('Script ends on an open question or trailing beat.');
  else if (n && !resolved) issues.push('Ending does not clearly resolve the central conflict (open ending).');
  if (last && last.elements.length && last.elements[last.elements.length - 1].kind === 'character') {
    issues.push('Script ends on a speaker cue with no dialogue.');
  }
  const episodes = [...new Set(scenes.map((s) => s.episode).filter((e): e is number => e !== null))];
  if (episodes.length > 1) {
    const lastEpScenes = scenes.filter((s) => s.episode === episodes[episodes.length - 1]);
    if (lastEpScenes.length < 2) issues.push('Final episode ' + episodes[episodes.length - 1] + ' has fewer than two scenes.');
  }

  const incomplete = issues.length > 0;
  const cast = extractCast(parsed).slice(0, 3).map((c) => c.name);
  const lead = cast[0] ? titleCase(cast[0]) : 'The lead';
  const second = cast[1] ? titleCase(cast[1]) : 'the other lead';
  const mainLoc = extractLocations(parsed)[0];
  const locName = mainLoc ? mainLoc.name : 'THE MAIN LOCATION';
  const interior = mainLoc && mainLoc.interior !== 'UNSPECIFIED' ? mainLoc.interior : 'INT';

  const continuationBeats: FinishBeat[] = [];
  const sceneOutlines: FinishSceneOutline[] = [];
  if (incomplete) {
    const beats: Array<Omit<FinishBeat, 'order'>> = [];
    if (n < 3 || acts.confrontation === 0) {
      beats.push({ act: 'setup', beat: lead + ' states the goal clearly and the obstacle is established.', purpose: 'Anchor the setup.' });
      beats.push({ act: 'confrontation', beat: lead + ' commits to a plan and meets resistance from ' + second + '.', purpose: 'Raise the stakes and force a choice.' });
    }
    beats.push({ act: 'confrontation', beat: lead + "'s plan fails at the worst moment; the central secret or obstacle is exposed.", purpose: 'Low point / crisis before the climax.' });
    beats.push({ act: 'resolution', beat: lead + ' confronts ' + second + ' and the truth comes out.', purpose: 'Climax.' });
    beats.push({ act: 'resolution', beat: lead + ' pays the cost or earns the win; relationships land in a new normal.', purpose: 'Resolution.' });
    beats.push({ act: 'resolution', beat: 'Final button: a short closing beat that rewards the audience or seeds the next episode.', purpose: 'Button / optional hook.' });
    beats.forEach((b, i) => continuationBeats.push({ order: i + 1, ...b }));

    continuationBeats.forEach((b, i) => {
      const isLast = i === continuationBeats.length - 1;
      sceneOutlines.push({
        order: i + 1,
        heading: interior + '. ' + locName + ' - ' + (isLast ? 'NIGHT' : 'DAY'),
        summary: b.beat,
        cast: cast.map(titleCase),
        estimatedDurationSec: b.act === 'resolution' ? 60 : 75,
      });
    });
  }

  const parts: string[] = [serializeScript(parsed).trim()];
  if (sceneOutlines.length) {
    parts.push('', '/* DETERMINISTIC CONTINUATION SCAFFOLD - ready for live LLM polish */');
    for (const s of sceneOutlines) {
      parts.push('', s.heading, '', '[SCAFFOLD] ' + s.summary);
      if (s.cast.length) parts.push('', s.cast[0].toUpperCase(), '[SCAFFOLD DIALOGUE] ' + s.cast[0] + ' states the goal out loud.');
    }
    parts.push('', 'FADE OUT.', '', 'THE END');
  }

  return {
    mode: 'finish',
    scaffoldLabel: 'Deterministic scaffold (no LLM). Review and polish before production.',
    incomplete,
    detectedIssues: issues,
    acts,
    continuationBeats,
    sceneOutlines,
    finishedDraft: parts.join('\n').trim() + '\n',
  };
}

// ---------------------------------------------------------------------------
// Produce package
// ---------------------------------------------------------------------------

export type CastEntry = {
  name: string;
  lineCount: number;
  wordCount: number;
  firstAppearanceScene: number;
  dialogueSample: string;
};

export type LocationEntry = {
  name: string;
  interior: ParsedLocation['interior'];
  timesOfDay: string[];
  sceneNumbers: number[];
};

export type PropEntry = {
  name: string;
  mentions: number;
  sceneNumbers: number[];
  source: 'bracketed' | 'recurring';
};

export type SceneEntry = {
  id: string;
  number: number;
  episode: number | null;
  heading: string;
  location: string | null;
  cast: string[];
  dialogueLines: number;
  estimatedDurationSec: number;
};

export type SuggestedShot = {
  id: string;
  sceneId: string;
  sceneNumber: number;
  order: number;
  type: 'establishing' | 'master' | 'dialogue_coverage' | 'insert' | 'reaction';
  description: string;
  camera: string;
  estimatedDurationSec: number;
  cast: string[];
};

export type BridgePoint = {
  id: string;
  fromSceneId: string;
  toSceneId: string;
  fromSceneNumber: number;
  toSceneNumber: number;
  reason: 'location_change' | 'time_change' | 'episode_change' | 'interior_exterior_change';
  fromLocation: string | null;
  toLocation: string | null;
  bridgeConcept: string;
  suggestedBridgeDurationSec: number;
  needsBridge: true;
};

export type ProducePackageResult = {
  mode: 'produce_package';
  cast: CastEntry[];
  locations: LocationEntry[];
  props: PropEntry[];
  scenes: SceneEntry[];
  suggestedShots: SuggestedShot[];
  bridgePoints: BridgePoint[];
  totals: { scenes: number; shots: number; bridgePoints: number; estimatedRuntimeSec: number };
};

export function extractCast(parsed: ParsedScript): CastEntry[] {
  const map = new Map<string, CastEntry>();
  for (const scene of parsed.scenes) {
    for (const el of scene.elements) {
      if (el.kind === 'character' && el.speaker && !map.has(el.speaker)) {
        map.set(el.speaker, { name: el.speaker, lineCount: 0, wordCount: 0, firstAppearanceScene: scene.number, dialogueSample: '' });
      }
      if (el.kind !== 'dialogue' || !el.speaker) continue;
      const entry = map.get(el.speaker) || { name: el.speaker, lineCount: 0, wordCount: 0, firstAppearanceScene: scene.number, dialogueSample: '' };
      entry.lineCount += 1;
      entry.wordCount += wordCount(el.text);
      if (!entry.dialogueSample) entry.dialogueSample = el.text.slice(0, 160);
      map.set(el.speaker, entry);
    }
  }
  return [...map.values()].sort(
    (a, b) => b.lineCount - a.lineCount || a.firstAppearanceScene - b.firstAppearanceScene || a.name.localeCompare(b.name)
  );
}

export function extractLocations(parsed: ParsedScript): LocationEntry[] {
  const map = new Map<string, LocationEntry>();
  for (const scene of parsed.scenes) {
    const loc = scene.location;
    if (!loc) continue;
    const entry = map.get(loc.key) || { name: loc.name, interior: loc.interior, timesOfDay: [], sceneNumbers: [] };
    if (loc.timeOfDay && !entry.timesOfDay.includes(loc.timeOfDay)) entry.timesOfDay.push(loc.timeOfDay);
    entry.sceneNumbers.push(scene.number);
    map.set(loc.key, entry);
  }
  return [...map.values()];
}

const ABSTRACT_NOUNS = new Set([
  'door', 'room', 'way', 'man', 'woman', 'girl', 'boy', 'day', 'night', 'time', 'thing', 'other', 'same', 'first', 'last', 'rest',
  'floor', 'wall', 'air', 'light', 'sound', 'moment', 'silence', 'world', 'end', 'morning', 'evening', 'table', 'window', 'others',
  'middle', 'front', 'back', 'side', 'corner', 'edge', 'crowd', 'street', 'house', 'kitchen', 'office',
]);

export function extractProps(parsed: ParsedScript): PropEntry[] {
  const bracketed = new Map<string, PropEntry>();
  const counts = new Map<string, { mentions: number; scenes: Set<number> }>();
  for (const scene of parsed.scenes) {
    for (const el of scene.elements) {
      for (const m of el.text.matchAll(/\[(?:prop\s*:\s*)?([^\]\n]{2,40})\]/gi)) {
        const name = m[1].trim().toLowerCase();
        if (/^(episode|scaffold|beat|pause|laugh|sigh|breath)/.test(name)) continue;
        const entry = bracketed.get(name) || { name, mentions: 0, sceneNumbers: [], source: 'bracketed' as const };
        entry.mentions += 1;
        if (!entry.sceneNumbers.includes(scene.number)) entry.sceneNumbers.push(scene.number);
        bracketed.set(name, entry);
      }
      if (el.kind === 'character') continue;
      for (const m of el.text.matchAll(/\b(?:the|a|an|his|her|their)\s+([a-z]{3,})\b/gi)) {
        const noun = m[1].toLowerCase();
        const c = counts.get(noun) || { mentions: 0, scenes: new Set<number>() };
        c.mentions += 1;
        c.scenes.add(scene.number);
        counts.set(noun, c);
      }
    }
  }
  const castNames = new Set(extractCast(parsed).map((c) => c.name.toLowerCase()));
  const recurring: PropEntry[] = [...counts.entries()]
    .filter(([noun, c]) => c.mentions >= 2 && c.scenes.size >= 2 && !bracketed.has(noun) && !ABSTRACT_NOUNS.has(noun) && !castNames.has(noun))
    .map(([noun, c]) => ({ name: noun, mentions: c.mentions, sceneNumbers: [...c.scenes].sort((a, b) => a - b), source: 'recurring' as const }));
  return [...bracketed.values(), ...recurring].sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name)).slice(0, 40);
}

function estimateSceneDuration(scene: ParsedScene): number {
  let sec = 0;
  for (const el of scene.elements) {
    if (el.kind === 'dialogue') sec += Math.max(1.5, wordCount(el.text) / 2.5);
    else if (el.kind === 'action') sec += Math.max(1, wordCount(el.text) / 3.5);
  }
  return Math.max(4, Math.round(sec));
}

export function producePackage(parsed: ParsedScript): ProducePackageResult {
  const cast = extractCast(parsed);
  const locations = extractLocations(parsed);
  const props = extractProps(parsed);
  const scenes: SceneEntry[] = [];
  const suggestedShots: SuggestedShot[] = [];

  for (const scene of parsed.scenes) {
    const speakers = [...new Set(scene.elements.filter((e) => e.speaker).map((e) => e.speaker as string))];
    const duration = estimateSceneDuration(scene);
    scenes.push({
      id: scene.id,
      number: scene.number,
      episode: scene.episode,
      heading: scene.heading,
      location: scene.location?.name ?? null,
      cast: speakers,
      dialogueLines: dialogueOf(scene).length,
      estimatedDurationSec: duration,
    });
    let order = 0;
    const push = (type: SuggestedShot['type'], description: string, camera: string, sec: number, shotCast: string[]) => {
      order += 1;
      suggestedShots.push({
        id: scene.id + '-shot-' + order,
        sceneId: scene.id,
        sceneNumber: scene.number,
        order,
        type,
        description,
        camera,
        estimatedDurationSec: Math.max(2, Math.min(15, Math.round(sec))),
        cast: shotCast,
      });
    };
    const where = scene.location?.name || scene.heading;
    push('establishing', 'Establish ' + where + (scene.location?.timeOfDay ? ' (' + scene.location.timeOfDay.toLowerCase() + ')' : '') + '.', 'Wide establishing', Math.min(6, duration), speakers);
    if (speakers.length) push('master', 'Master coverage of ' + speakers.map(titleCase).join(', ') + ' in ' + where + '.', 'Wide / master', duration * 0.4, speakers);
    for (const sp of speakers.slice(0, 4)) {
      const lines = scene.elements.filter((e) => e.kind === 'dialogue' && e.speaker === sp);
      const sec = lines.reduce((a, l) => a + Math.max(1.5, wordCount(l.text) / 2.5), 0);
      push('dialogue_coverage', titleCase(sp) + ' coverage (' + lines.length + ' line' + (lines.length === 1 ? '' : 's') + ').', speakers.length > 1 ? 'Over-the-shoulder / medium close-up' : 'Medium close-up', sec, [sp]);
    }
    if (speakers.length > 1) push('reaction', 'Reaction shots between ' + speakers.map(titleCase).join(' and ') + '.', 'Close-up reaction', 3, speakers);
    const sceneProps = props.filter((p) => p.sceneNumbers.includes(scene.number));
    if (sceneProps.length) push('insert', 'Insert on ' + sceneProps[0].name + '.', 'Insert / close-up', 2, []);
  }

  const bridgePoints: BridgePoint[] = [];
  for (let i = 1; i < parsed.scenes.length; i++) {
    const from = parsed.scenes[i - 1];
    const to = parsed.scenes[i];
    let reason: BridgePoint['reason'] | null = null;
    const fl = from.location;
    const tl = to.location;
    if (from.episode !== to.episode && (from.episode !== null || to.episode !== null)) reason = 'episode_change';
    else if ((fl?.key || from.heading) !== (tl?.key || to.heading)) {
      if (fl && tl && fl.name === tl.name && fl.interior !== tl.interior) reason = 'interior_exterior_change';
      else if (fl && tl && fl.name === tl.name) reason = 'time_change';
      else reason = 'location_change';
    } else if (fl && tl && fl.timeOfDay !== tl.timeOfDay) reason = 'time_change';
    if (!reason) continue;
    bridgePoints.push({
      id: 'bridge-' + from.number + '-' + to.number,
      fromSceneId: from.id,
      toSceneId: to.id,
      fromSceneNumber: from.number,
      toSceneNumber: to.number,
      reason,
      fromLocation: fl?.name ?? from.heading,
      toLocation: tl?.name ?? to.heading,
      bridgeConcept:
        reason === 'time_change'
          ? 'Bridge Creator time-passage bridge: hold the locked set, shift light and time of day, carry cast continuity.'
          : reason === 'episode_change'
            ? 'Bridge Creator episode bridge: carry the previous episode ending into the new opening with the locked cast.'
            : 'Bridge Creator transition: scan the last shot of the outgoing scene and the first shot of the incoming scene, lock cast and set, then generate the bridge still before motion.',
      suggestedBridgeDurationSec: reason === 'episode_change' ? 6 : 4,
      needsBridge: true,
    });
  }

  const estimatedRuntimeSec =
    scenes.reduce((a, s) => a + s.estimatedDurationSec, 0) + bridgePoints.reduce((a, b) => a + b.suggestedBridgeDurationSec, 0);

  return {
    mode: 'produce_package',
    cast,
    locations,
    props,
    scenes,
    suggestedShots,
    bridgePoints,
    totals: { scenes: scenes.length, shots: suggestedShots.length, bridgePoints: bridgePoints.length, estimatedRuntimeSec },
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export type ScriptIntakeResult = {
  ok: true;
  mode: ScriptIntakeMode;
  format: ScriptFormat;
  title: string | null;
  sceneCount: number;
  episodeCount: number;
  truncated: boolean;
  parsed: { scenes: Array<{ id: string; number: number; episode: number | null; heading: string }> };
  result: EnhanceResult | FinishResult | ProducePackageResult | ExpandToSeasonsResult;
  dispatched: false;
  dryRun: true;
  charged: false;
  creditsCharged: 0;
  note: string;
};

export type ExpandToSeasonsResult = {
  mode: 'expand_to_seasons';
  seasonCount: number;
  plan: PrivateLabPlan;
};

export type ScriptIntakeError = { ok: false; error: string; status: number };

export type ScriptIntakeInput = {
  script: unknown;
  mode?: unknown;
  seasonCount?: unknown;
  episodesPerSeason?: unknown;
  tier?: unknown;
};

export function runScriptIntake(input: ScriptIntakeInput): ScriptIntakeResult | ScriptIntakeError {
  if (typeof input.script !== 'string' || !input.script.trim()) {
    return { ok: false, error: 'script text is required', status: 400 };
  }
  if (input.script.length > SCRIPT_INTAKE_MAX_CHARS) {
    return { ok: false, error: 'script exceeds ' + SCRIPT_INTAKE_MAX_CHARS + ' characters', status: 413 };
  }
  const mode = input.mode === undefined || input.mode === null || input.mode === '' ? 'enhance' : input.mode;
  if (!isScriptIntakeMode(mode)) {
    return { ok: false, error: 'mode must be one of: ' + SCRIPT_INTAKE_MODES.join(', '), status: 400 };
  }
  const parsed = parseScript(input.script);
  let result: ScriptIntakeResult['result'];
  if (mode === 'expand_to_seasons') {
    const plan = planPrivateLabSeasons({
      script: input.script,
      requestedSeasons: input.seasonCount,
      episodesPerSeason: input.episodesPerSeason,
      tier: input.tier,
      savedToLab: false,
    });
    if ('error' in plan) {
      return { ok: false, error: plan.error.replace(/requestedSeasons/g, 'seasonCount'), status: plan.status };
    }
    result = { mode: 'expand_to_seasons', seasonCount: plan.requestedSeasons, plan };
  } else {
    result = mode === 'enhance' ? enhanceScript(parsed) : mode === 'finish' ? finishScript(parsed) : producePackage(parsed);
  }
  const episodes = new Set(parsed.scenes.map((s) => s.episode).filter((e) => e !== null));
  return {
    ok: true,
    mode,
    format: parsed.format,
    title: parsed.title,
    sceneCount: parsed.scenes.length,
    episodeCount: Math.max(episodes.size, parsed.scenes.length ? 1 : 0),
    truncated: parsed.truncated,
    parsed: { scenes: parsed.scenes.map((s) => ({ id: s.id, number: s.number, episode: s.episode, heading: s.heading })) },
    result,
    ...DRY_RUN,
    note: 'Deterministic script intake. No generation was dispatched and no credits were charged.',
  };
}

// ---------------------------------------------------------------------------
// Uploaded script files (.txt / .md / .fountain / .pdf)
// ---------------------------------------------------------------------------

export const SCRIPT_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const SCRIPT_UPLOAD_EXTENSIONS = ['txt', 'md', 'fountain', 'pdf'] as const;
export const PDF_FALLBACK_MESSAGE =
  'PDF text extraction is not available on this server. Please paste the script text or upload a .txt or .fountain file.';

export type UploadReadResult = { ok: true; text: string; fileName: string; kind: string } | ScriptIntakeError;

function uploadExtension(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

function pdftotextOnPath(): boolean {
  const dirs = (process.env.PATH || '').split(delimiter).filter(Boolean);
  return dirs.some((dir) => {
    try {
      accessSync(join(dir, 'pdftotext'), fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/** Extracts text from a PDF with pdftotext (no shell). Returns null when extraction fails. */
export function extractPdfText(bytes: Uint8Array): string | null {
  if (!pdftotextOnPath()) return null;
  let dir: string | null = null;
  try {
    dir = mkdtempSync(join(tmpdir(), 'md-script-pdf-'));
    const pdfPath = join(dir, 'upload.pdf');
    writeFileSync(pdfPath, bytes);
    const out = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', '-q', pdfPath, '-'], {
      timeout: 15_000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.toString('utf8');
  } catch {
    return null;
  } finally {
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best effort cleanup
      }
    }
  }
}

/** Validates and decodes an uploaded script file. Never fabricates text. */
export async function readUploadedScriptFile(file: File): Promise<UploadReadResult> {
  const fileName = typeof file.name === 'string' ? file.name : '';
  const ext = uploadExtension(fileName);
  const isPdf = ext === 'pdf' || (!ext && file.type === 'application/pdf');
  const kind = isPdf ? 'pdf' : ext;
  if (!(SCRIPT_UPLOAD_EXTENSIONS as readonly string[]).includes(kind)) {
    return { ok: false, error: 'Unsupported file type. Upload a .txt, .md, .fountain, or .pdf file, or paste the script.', status: 415 };
  }
  if (file.size > SCRIPT_UPLOAD_MAX_BYTES) {
    return { ok: false, error: 'Uploaded script is too large (max 5 MB).', status: 413 };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (kind === 'pdf') {
    if (!pdftotextOnPath()) return { ok: false, error: PDF_FALLBACK_MESSAGE, status: 422 };
    const extracted = extractPdfText(bytes);
    if (extracted === null || !extracted.trim()) {
      return {
        ok: false,
        error: 'Could not extract text from this PDF (it may be scanned or invalid). Please paste the script text or upload a .txt or .fountain file.',
        status: 422,
      };
    }
    text = extracted;
  } else {
    text = new TextDecoder('utf-8').decode(bytes);
  }
  if (text.length > SCRIPT_INTAKE_MAX_CHARS) {
    return { ok: false, error: 'script exceeds ' + SCRIPT_INTAKE_MAX_CHARS + ' characters', status: 413 };
  }
  return { ok: true, text, fileName, kind };
}
