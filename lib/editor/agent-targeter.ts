import { completeText } from '@/lib/xai';
import { resolveExecution } from '@/lib/editor/v2v-adapters';
import {
  defaultTargetScope,
  parseAgentEditPlan,
  type AgentEditPlan,
  type EditLayer,
  type EditOperation,
  type EditorAspectRatio,
  type GradePreset,
  type NormalizedBBox,
  type RegionType,
  type TargetScope,
  type VideoAnalysisIR,
} from '@/lib/editor/types';

export type PlanRequest = {
  prompt: string;
  analysis: VideoAnalysisIR;
  currentSelection?: Partial<TargetScope> | null;
  currentLayers?: EditLayer[];
};

const ORDINAL: Record<string, number> = {
  first: 1,
  '1st': 1,
  one: 1,
  second: 2,
  '2nd': 2,
  two: 2,
  third: 3,
  '3rd': 3,
  three: 3,
  fourth: 4,
  '4th': 4,
  four: 4,
  fifth: 5,
  fifthly: 5,
  last: -1,
};

function normalizePrompt(prompt: string): string {
  return prompt.toLowerCase().replace(/[“”]/g, '"').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
}

function shotByNumber(analysis: VideoAnalysisIR, n: number) {
  if (n === -1) return analysis.shots[analysis.shots.length - 1];
  return analysis.shots.find((shot) => shot.index === n - 1) || analysis.shots[n - 1];
}

function extractShotNumbers(prompt: string, analysis: VideoAnalysisIR): number[] {
  const found = new Set<number>();
  const numbered = [...prompt.matchAll(/\bshots?\s*(\d+)(?:\s*(?:and|&|,)\s*(\d+))?/g)];
  for (const match of numbered) {
    found.add(Number(match[1]));
    if (match[2]) found.add(Number(match[2]));
  }
  const ordinal = [...prompt.matchAll(/\b(first|second|third|fourth|fifth|last|1st|2nd|3rd|4th)\s+shot\b/g)];
  for (const match of ordinal) {
    const n = ORDINAL[match[1]];
    if (n === -1) found.add(analysis.shots.length);
    else if (n) found.add(n);
  }
  const shotOrdinal = [...prompt.matchAll(/\bshot\s+(one|two|three|four|five)\b/g)];
  for (const match of shotOrdinal) {
    const n = ORDINAL[match[1]];
    if (n) found.add(n);
  }
  return [...found].filter((n) => n >= 1 && n <= Math.max(1, analysis.shots.length));
}

function extractTimeRange(prompt: string, durationSec: number): { startSec: number; endSec: number } | null {
  const between = prompt.match(/\b(?:from|between)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)?\s*(?:to|and|-)\s*(\d+(?:\.\d+)?)/);
  if (between) {
    return { startSec: Number(between[1]), endSec: Number(between[2]) };
  }
  const stamp = prompt.match(/\b(\d{1,2}):(\d{2}(?:\.\d+)?)\s*(?:-|to)\s*(\d{1,2}):(\d{2}(?:\.\d+)?)/);
  if (stamp) {
    return {
      startSec: Number(stamp[1]) * 60 + Number(stamp[2]),
      endSec: Number(stamp[3]) * 60 + Number(stamp[4]),
    };
  }
  const at = prompt.match(/\bat\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/);
  if (at) {
    const startSec = Number(at[1]);
    return { startSec, endSec: Math.min(durationSec, startSec + 2) };
  }
  return null;
}

function regionFromPrompt(prompt: string): { regionType: RegionType; bbox?: NormalizedBBox } {
  if (/\bbackground\b/.test(prompt)) return { regionType: 'background' };
  if (/\b(subject|person|face|actor)\b/.test(prompt) && !/\bswap\b/.test(prompt)) return { regionType: 'subject' };
  if (/\btop[- ]right\b/.test(prompt)) return { regionType: 'bbox', bbox: { x: 0.68, y: 0.04, w: 0.28, h: 0.28 } };
  if (/\btop[- ]left\b/.test(prompt)) return { regionType: 'bbox', bbox: { x: 0.04, y: 0.04, w: 0.28, h: 0.28 } };
  if (/\bbottom[- ]right\b/.test(prompt)) return { regionType: 'bbox', bbox: { x: 0.68, y: 0.68, w: 0.28, h: 0.28 } };
  if (/\bbottom[- ]left\b/.test(prompt)) return { regionType: 'bbox', bbox: { x: 0.04, y: 0.68, w: 0.28, h: 0.28 } };
  if (/\b(corner|region|box|brush|mask)\b/.test(prompt)) return { regionType: 'bbox' };
  return { regionType: 'full_frame' };
}

function detectOperation(prompt: string): { operation: EditOperation; params: Record<string, unknown> } | null {
  if (/\b(swap|replace)\b.*\b(person|actor|character|face|man|woman)\b/.test(prompt) || /\bswap the person\b/.test(prompt)) {
    return { operation: 'swap_person', params: { keepAudio: true } };
  }
  if (/\b(swap|replace)\b.*\b(object|prop|car|phone|cup)\b/.test(prompt)) {
    return { operation: 'swap_object', params: {} };
  }
  if (
    /\b(change|replace|swap|make)\b.*\b(background|location|set)\b/.test(prompt) ||
    /\bbackground\b.*\b(cooler|warmer|darker|night|day)\b/.test(prompt) ||
    /\bchange only the background\b/.test(prompt)
  ) {
    return { operation: 'change_location', params: { region: 'background' } };
  }
  if (/\b(change|new)\b.*\b(angle|camera angle)\b/.test(prompt)) {
    return { operation: 'change_angle', params: {} };
  }
  if (/\b(relight|golden hour|warm light|cool night|moody rim|bright lift)\b/.test(prompt) || /\brelight\b/.test(prompt)) {
    let preset = 'warm_golden';
    if (/\bcool|night|moon\b/.test(prompt)) preset = 'cool_night';
    else if (/\brim|moody\b/.test(prompt)) preset = 'moody_rim';
    else if (/\bbright|lift\b/.test(prompt)) preset = 'bright_lift';
    return { operation: 'relight', params: { preset } };
  }
  if (/\b(grade|teal|orange|noir|warm film|spring daylight|muted drama|color)\b/.test(prompt) && !/\bbackground\b/.test(prompt)) {
    let preset: GradePreset = 'teal_orange';
    if (/\bnoir\b/.test(prompt)) preset = 'noir';
    else if (/\bwarm film\b/.test(prompt)) preset = 'warm_film';
    else if (/\bspring\b/.test(prompt)) preset = 'spring_daylight';
    else if (/\bmuted\b/.test(prompt)) preset = 'muted_drama';
    else if (/\bteal|orange\b/.test(prompt)) preset = 'teal_orange';
    return { operation: 'grade', params: { preset } };
  }
  if (/\b(blur|spotlight|desaturate|tint|spot edit)\b/.test(prompt)) {
    let mode = 'blur';
    if (/\bspotlight\b/.test(prompt)) mode = 'spotlight';
    else if (/\bdesaturate\b/.test(prompt)) mode = 'desaturate';
    else if (/\btint\b/.test(prompt)) mode = 'tint';
    return { operation: 'brush_region_edit', params: { mode, tint: '#c23b22' } };
  }
  if (/\b(zoom|push in|pull out|pan left|pan right|drift|move camera|dolly)\b/.test(prompt)) {
    let move = 'push_in';
    if (/\bpull out|zoom out\b/.test(prompt)) move = 'pull_out';
    else if (/\bpan left\b/.test(prompt)) move = 'pan_left';
    else if (/\bpan right\b/.test(prompt)) move = 'pan_right';
    else if (/\bdrift\b/.test(prompt)) move = 'drift';
    return { operation: 'move_camera', params: { move, amount: 0.12 } };
  }
  if (/\b(2\.35|widescreen|letterbox|9:16|vertical|16:9|crop to)\b/.test(prompt)) {
    let aspectRatio: EditorAspectRatio = '16:9';
    if (/2\.35/.test(prompt) || /\bwidescreen\b/.test(prompt) || /\bletterbox\b/.test(prompt)) aspectRatio = '2.35:1';
    else if (/9:16|vertical/.test(prompt)) aspectRatio = '9:16';
    return { operation: 'grade', params: { preset: 'none', aspectRatio, finishingOnly: true } };
  }
  if (/\b(title card|coming soon|end slate|end card|trailer title)\b/.test(prompt)) {
    const quoted = prompt.match(/['"]([^'"]+)['"]/);
    const text = quoted?.[1] || (/\bcoming soon\b/.test(prompt) ? 'COMING SOON' : 'TITLE');
    const color = /\bred\b/.test(prompt) ? '#c81e1e' : '#e8d0a0';
    return { operation: 'title_card', params: { text: text.toUpperCase(), color, kind: /\bend\b/.test(prompt) ? 'end' : 'opener' } };
  }
  if (/\b(duck|ducking|loudnorm|lufs|audio mix|normalize)\b/.test(prompt)) {
    return {
      operation: 'audio_mix',
      params: {
        normalizeLufs: true,
        duckMusicUnderDialogue: /\bduck/.test(prompt),
        targetLufs: -16,
      },
    };
  }
  if (/\btrim\b/.test(prompt)) {
    return { operation: 'trim', params: {} };
  }
  return null;
}

function scopeFromSelection(
  analysis: VideoAnalysisIR,
  prompt: string,
  selection?: Partial<TargetScope> | null
): TargetScope {
  const scope = defaultTargetScope(analysis.durationSec);
  const shotNumbers = extractShotNumbers(prompt, analysis);
  const time = extractTimeRange(prompt, analysis.durationSec);
  const region = regionFromPrompt(prompt);

  if (shotNumbers.length) {
    const shots = shotNumbers.map((n) => shotByNumber(analysis, n)).filter(Boolean);
    scope.shotIds = shots.map((shot) => shot!.shotId);
    scope.timeRange = {
      startSec: Math.min(...shots.map((shot) => shot!.startSec)),
      endSec: Math.max(...shots.map((shot) => shot!.endSec)),
    };
  } else if (selection?.shotIds?.length) {
    scope.shotIds = [...selection.shotIds];
    const shots = analysis.shots.filter((shot) => scope.shotIds.includes(shot.shotId));
    if (shots.length) {
      scope.timeRange = {
        startSec: Math.min(...shots.map((shot) => shot.startSec)),
        endSec: Math.max(...shots.map((shot) => shot.endSec)),
      };
    }
  } else if (time) {
    scope.timeRange = time;
    scope.shotIds = analysis.shots
      .filter((shot) => shot.startSec < time.endSec && shot.endSec > time.startSec)
      .map((shot) => shot.shotId);
  } else if (analysis.shots.length === 1) {
    scope.shotIds = [analysis.shots[0].shotId];
    scope.timeRange = { startSec: analysis.shots[0].startSec, endSec: analysis.shots[0].endSec };
  }

  if (selection?.bbox) {
    scope.bbox = selection.bbox;
    scope.regionType = selection.regionType || 'bbox';
    scope.maskDataUrl = selection.maskDataUrl;
  } else {
    scope.regionType = region.regionType;
    if (region.bbox) scope.bbox = region.bbox;
  }
  if (selection?.regionType && !region.bbox && region.regionType === 'full_frame') {
    scope.regionType = selection.regionType;
  }
  scope.preserveAudio = selection?.preserveAudio !== false;
  return scope;
}

function collectWarnings(analysis: VideoAnalysisIR, scope: TargetScope, operation: EditOperation): string[] {
  const warnings: string[] = [];
  const shots = analysis.shots.filter((shot) => scope.shotIds.includes(shot.shotId));
  const highMotion = shots.filter((shot) => shot.motionIntensity >= 0.55);
  if (highMotion.length && (operation === 'swap_person' || operation === 'change_location' || operation === 'change_angle' || operation === 'brush_region_edit')) {
    warnings.push('High-motion morph risk: one or more targeted shots move quickly, so a swap or region edit may smear.');
  }
  const speechHit = analysis.audioProfile.speechSegments.some(
    (seg) => seg.startSec < scope.timeRange.endSec && scope.timeRange.startSec < seg.endSec
  );
  if (speechHit && (operation === 'swap_person' || operation === 'change_angle' || operation === 'trim')) {
    warnings.push('Speech / lip-sync overlap: dialogue sits inside this range. Audio is preserved, but mouth shapes may drift on a generative swap.');
  }
  if (scope.preserveAudio) {
    warnings.push('Original production audio stays locked unless you turn Preserve Audio off.');
  }
  return warnings;
}

function clarificationPlan(analysis: VideoAnalysisIR, question: string, selection?: Partial<TargetScope> | null): AgentEditPlan {
  const execution = resolveExecution('grade');
  return {
    summary: 'Need a clearer target before editing.',
    targetScope: scopeFromSelection(analysis, '', selection),
    operation: 'grade',
    params: {},
    executionMode: execution.mode,
    executionBadge: execution.badge,
    confidence: 0.2,
    needsClarification: true,
    clarificationQuestion: question,
    warnings: [],
    estimatedCostLabel: execution.badge,
  };
}

export function planEditDeterministic(request: PlanRequest): AgentEditPlan {
  const prompt = normalizePrompt(request.prompt || '');
  const analysis = request.analysis;
  if (!prompt) {
    return clarificationPlan(analysis, 'What should change, and in which shot?', request.currentSelection);
  }

  const detected = detectOperation(prompt);
  const shotNumbers = extractShotNumbers(prompt, analysis);
  const time = extractTimeRange(prompt, analysis.durationSec);
  const hasSelection = Boolean(request.currentSelection?.shotIds?.length || request.currentSelection?.bbox);
  const vague = /^(fix that|make it better|do something|change it|edit this|improve it)[\s!.]*$/.test(prompt);

  if (vague || (!detected && !shotNumbers.length && !time && !hasSelection)) {
    return clarificationPlan(
      analysis,
      'Which shot or region should I change, and should it be a relight, grade, camera move, or swap?',
      request.currentSelection
    );
  }
  if (!detected) {
    return clarificationPlan(analysis, 'I could not tell the edit type. Try relight, grade, blur, camera move, title card, or swap.', request.currentSelection);
  }
  if (
    analysis.shots.length > 1 &&
    !shotNumbers.length &&
    !time &&
    !hasSelection &&
    detected.operation !== 'audio_mix' &&
    detected.params.finishingOnly !== true &&
    detected.operation !== 'title_card'
  ) {
    return clarificationPlan(analysis, 'Which shot should this edit apply to?', request.currentSelection);
  }

  const scope = scopeFromSelection(analysis, prompt, request.currentSelection);
  if (detected.params.finishingOnly === true) {
    scope.shotIds = analysis.shots.map((shot) => shot.shotId);
    scope.timeRange = { startSec: 0, endSec: analysis.durationSec };
    scope.regionType = 'full_frame';
  }
  if (detected.operation === 'brush_region_edit' && scope.regionType === 'full_frame' && !scope.bbox) {
    scope.regionType = 'bbox';
    scope.bbox = { x: 0.35, y: 0.35, w: 0.3, h: 0.3 };
  }
  if (detected.operation === 'change_location') {
    scope.regionType = 'background';
  }

  const execution = resolveExecution(detected.operation);
  const shotLabel = scope.shotIds.length
    ? scope.shotIds
        .map((id) => {
          const shot = analysis.shots.find((row) => row.shotId === id);
          return shot ? `Shot ${shot.index + 1}` : id;
        })
        .join(', ')
    : 'Full clip';
  const warnings = collectWarnings(analysis, scope, detected.operation);
  return {
    summary: `${detected.operation.replace(/_/g, ' ')} on ${shotLabel}`,
    targetScope: scope,
    operation: detected.operation,
    params: detected.params,
    executionMode: execution.mode,
    executionBadge: execution.badge,
    confidence: shotNumbers.length || hasSelection || detected.params.finishingOnly ? 0.86 : 0.7,
    warnings,
    estimatedCostLabel: execution.mode === 'local_ffmpeg' ? 'Instant Local FFmpeg · $0' : execution.badge,
    engineLabel: execution.engineLabel,
    vendorPayload: execution.vendorPayload,
  };
}

async function planWithLlm(request: PlanRequest): Promise<AgentEditPlan | null> {
  if (!process.env.XAI_API_KEY) return null;
  try {
    const raw = await completeText(
      [
        'You resolve film-editor requests into JSON only.',
        'Keys: summary, operation, params, shotNumbers (1-based array), regionType, needsClarification, clarificationQuestion, confidence.',
        `Allowed operations: swap_person, swap_object, change_location, change_angle, move_camera, relight, brush_region_edit, trim, grade, audio_mix, title_card.`,
        'If the request is ambiguous, set needsClarification true and ask one crisp question. Never guess a destructive target.',
      ].join(' '),
      JSON.stringify({
        prompt: request.prompt,
        shots: request.analysis.shots.map((shot) => ({
          n: shot.index + 1,
          startSec: shot.startSec,
          endSec: shot.endSec,
          motionIntensity: shot.motionIntensity,
        })),
        selection: request.currentSelection || null,
      })
    );
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    if (parsed.needsClarification === true) {
      return clarificationPlan(
        request.analysis,
        String(parsed.clarificationQuestion || 'Which shot should this edit apply to?'),
        request.currentSelection
      );
    }
    const fallback = planEditDeterministic(request);
    const merged = parseAgentEditPlan(
      {
        ...fallback,
        ...parsed,
        targetScope: fallback.targetScope,
        executionMode: fallback.executionMode,
        executionBadge: fallback.executionBadge,
        estimatedCostLabel: fallback.estimatedCostLabel,
        warnings: fallback.warnings,
      },
      request.analysis.durationSec
    );
    return merged.ok ? merged.value : fallback;
  } catch {
    return null;
  }
}

export async function planEdit(request: PlanRequest): Promise<AgentEditPlan> {
  const llm = await planWithLlm(request);
  if (llm) return llm;
  return planEditDeterministic(request);
}
