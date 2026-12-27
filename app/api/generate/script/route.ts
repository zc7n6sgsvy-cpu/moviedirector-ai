import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { completeText } from '@/lib/xai';
import { detectPromptInjection, hardenSystemPrompt, scrubSystemPromptLeak, wrapUserPromptData } from '@/lib/ai-guard';
import { logSecurityEvent } from '@/lib/security-log';
import {
  HOOK_POINT_LABELS,
  getScriptPreset,
  matchPreset,
  type HookPointId,
  type ScriptPresetId,
} from '@/lib/script-presets';
import {
  BOX_KEYS,
  compactProjectContext,
  diffBoxes,
  enforceBeatLocks,
  enforceCliffhangerLock,
  enforceMatchLocks,
  instructionAsksToRewriteLocks,
  lockedBeatKeys,
  lockedBoxKeys,
  normalizeClientDraft,
  parseScriptDraft,
  validateDraftInput,
  type BoxKey,
  type ScriptDraft,
} from '@/lib/script-draft';
import {
  SCRIPT_PRESETS_PROMPT_VERSION,
  isDemoTrainingSession,
  logTrainingEvent,
} from '@/lib/training-data';
import { buildRuntimeApiPayload } from '@/lib/runtime-formats';
import { microDramaPromptBlock } from '@/lib/micro-drama';

export const maxDuration = 120;

const JSON_CONTRACT = `Return ONLY JSON with this shape:
{
  "title": string,
  "logline": string,
  "boxes": {
    "beginning": { "text": string, "hookPoints": string[] },
    "middle": { "text": string, "hookPoints": string[] },
    "end": { "text": string, "hookPoints": string[] }
  },
  "proBeatDrafts": [{ "key": string, "label": string, "text": string }],
  "cliffhangerChain": { "shape": string, "seed": string, "misread": string, "snap": string, "nextEpHook": string },
  "sceneBeats": [{ "number": number, "title": string, "summary": string, "box": "beginning"|"middle"|"end" }],
  "episodes": [{ "number": number, "title": string, "logline": string, "movement": string, "endingShape": string, "beginning": string, "middle": string, "end": string }]
}
Use hookPoints from the provided list only. Keep each box and pro beat under 4000 characters. Keep 3-box beginning/middle/end filled even when proBeatDrafts are present.`;

function hookDefinitions(ids: HookPointId[]): string {
  return ids.map((id) => `- ${id}: ${HOOK_POINT_LABELS[id]}`).join('\n');
}

function buildSystemPrompt(presetId: ScriptPresetId, scope: ScriptDraft['scope']): string {
  const preset = getScriptPreset(presetId);
  const beats = preset.beatMap[scope].map((line, idx) => `${idx + 1}. ${line}`).join('\n');
  const fired = [...preset.hooks.beginning, ...preset.hooks.middle, ...preset.hooks.end];
  const proBeats = preset.proBeats
    .map((beat) => `- ${beat.key}: ${beat.label}${beat.timing ? ` (${beat.timing})` : ''} — ${beat.role}`)
    .join('\n');
  return [
    'You are the showrunner for MovieDirector.ai, The Studio For Movie Directors.',
    'Write a director-ready teleplay draft: playable action, spoken lines, and a clear turn.',
    `Preset: ${preset.label}. ${preset.blurb}`,
    `Scope: ${scope}.`,
    'Beat map:',
    beats,
    'Pro Beats (fill every key):',
    proBeats,
    'Beginning hooks: ' + preset.hooks.beginning.join(', '),
    'Middle hooks: ' + preset.hooks.middle.join(', '),
    'End hooks: ' + preset.hooks.end.join(', '),
    'Hook-point definitions:',
    hookDefinitions(fired),
    'Cliffhanger chain: design the Snap first, then plant a concrete visual or verbal Seed backwards into the opening (0–5s) and a Misread into the middle (~60% turn). Cut before the reaction.',
    scope === 'season' || scope === 'episode'
      ? 'Include nextEpHook for this serialized scope: the next open that pays the unpaid reaction.'
      : 'nextEpHook is optional for a standalone scene.',
    `Ending shapes for this preset: ${preset.endingShapes.join(', ')}.`,
    scope === 'season'
      ? `Season ending shapes rotate in this order: ${preset.endingShapes.join(', ')}. No two consecutive episodes may share the same endingShape. Cap at 12 episodes. Movements for a prestige season: hook, setup, escalation, collapse, payoff.`
      : 'Include sceneBeats when scope is episode or scene.',
    JSON_CONTRACT,
  ].join('\n');
}

function chainBlock(draft: ScriptDraft, locked: boolean): string {
  const chain = draft.cliffhangerChain;
  if (!chain) return 'Cliffhanger chain: none yet.';
  return [
    `Cliffhanger chain${locked ? ' [LOCKED — keep word-for-word]' : ''}:`,
    `shape: ${chain.shape}`,
    `seed: ${chain.seed}`,
    `misread: ${chain.misread}`,
    `snap: ${chain.snap}`,
    chain.nextEpHook ? `nextEpHook: ${chain.nextEpHook}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function proBeatBlock(draft: ScriptDraft, lockedKeys: string[]): string {
  const beats = draft.proBeatDrafts || [];
  if (!beats.length) return '';
  return beats
    .map((beat) => {
      const locked = lockedKeys.includes(beat.key);
      return `${beat.label} (${beat.key})${locked ? ' [LOCKED — keep word-for-word]' : ''}:\n${beat.text}`;
    })
    .join('\n\n');
}

function boxBlock(label: string, draft: ScriptDraft, key: BoxKey, locked: boolean): string {
  const box = draft.boxes[key];
  return `${label}${locked ? ' [LOCKED — keep word-for-word]' : ''}:\n${box.text}`;
}

async function loadProjectContext(userId: string, projectId: string) {
  await dbConnect();
  const access = await verifyProjectAccess(userId, projectId);
  if (!access.ok) {
    const status = access.status === 400 ? 400 : 403;
    return { ok: false as const, status, error: access.status === 400 ? access.error : 'Forbidden' };
  }
  const doc = await Project.findById(projectId).lean();
  if (!doc) return { ok: false as const, status: 403, error: 'Forbidden' };
  const characters = Array.isArray((doc as { characters?: Array<{ name?: string }> }).characters)
    ? ((doc as { characters: Array<{ name?: string }> }).characters || [])
    : [];
  const context = compactProjectContext({
    title: (doc as { title?: string }).title,
    type: (doc as { type?: string }).type,
    castNames: characters.map((c) => c.name || '').filter(Boolean),
  });
  const generationSettings = (doc as { generationSettings?: { runtimeMinutes?: unknown; episodeFormat?: unknown } }).generationSettings;
  return {
    ok: true as const,
    type: String((doc as { type?: string }).type || ''),
    format: String((doc as { format?: string }).format || ''),
    runtimeMinutes: generationSettings?.runtimeMinutes,
    episodeFormat: typeof generationSettings?.episodeFormat === 'string' ? generationSettings.episodeFormat : undefined,
    context,
  };
}

/**
 * POST /api/generate/script
 * Free v1 script writing from one sentence. No credit charge.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`script:${auth.userId}:${clientIp(req)}`, 40, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'Script writing is coming soon' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const validated = validateDraftInput(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const input = validated.value;
  let projectType: string | undefined;
  let projectContext = '';
  let projectRuntime: unknown;
  let projectFormat: string | undefined;
  let projectEpisodeFormat: string | undefined;

  if (input.projectId) {
    try {
      const loaded = await loadProjectContext(auth.userId, input.projectId);
      if (!loaded.ok) {
        return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      }
      projectType = loaded.type;
      projectContext = loaded.context;
      projectRuntime = loaded.runtimeMinutes;
      projectFormat = loaded.format;
      projectEpisodeFormat = loaded.episodeFormat;
    } catch {
      return NextResponse.json({ error: 'Could not load project' }, { status: 500 });
    }
  }

  const presetAuto = input.presetId === 'auto';
  const presetMatched: ScriptPresetId =
    projectEpisodeFormat === 'micro-drama'
      ? 'micro-drama-cliffhanger'
      : input.presetId === 'auto'
        ? matchPreset(input.sentence, input.scope, projectType)
        : input.presetId;
  const preset = getScriptPreset(presetMatched);
  const ctx = {
    sentence: input.sentence,
    scope: input.scope,
    presetId: presetMatched,
    customNote: input.customNote,
  };

  const runtimePayload = buildRuntimeApiPayload({
    runtimeMinutes: input.runtimeMinutes ?? projectRuntime,
    projectType,
    productionFormat: projectFormat,
    episodeFormat: projectEpisodeFormat,
  });
  const microDramaBlock =
    projectEpisodeFormat === 'micro-drama' || presetMatched === 'micro-drama-cliffhanger'
      ? `\n\n${microDramaPromptBlock(runtimePayload.runtimeMinutes)}`
      : '';
  const system = hardenSystemPrompt(`${buildSystemPrompt(presetMatched, input.scope)}\n\n${runtimePayload.promptBlock}${microDramaBlock}`);
  let userMsg = '';

  if (input.action === 'generate') {
    userMsg = [
      `Sentence: ${input.sentence}`,
      `Scope: ${input.scope}`,
      `Preset: ${preset.label}`,
      `runtimeMinutes: ${runtimePayload.runtimeMinutes}`,
      runtimePayload.promptBlock,
      input.customNote ? `Director note: ${input.customNote}` : '',
      projectContext ? `Project context:\n${projectContext}` : '',
      'On generate: design the Cliffhanger Snap first, then plant the Seed backwards into the opening and the Misread into the middle. Cut before the reaction.',
      'Write the full draft now, including boxes, proBeatDrafts, and cliffhangerChain.',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    const draft = input.draft!;
    const locked = lockedBoxKeys(draft, input.editedBoxes);
    const lockedBeats = lockedBeatKeys(draft, input.editedBeatKeys);
    const chainLocked = Boolean(draft.cliffhangerChain?.locked);
    const endingLocked = locked.includes('end');
    if (input.refineMode === 'match') {
      const baselineRaw = body && typeof body === 'object' ? (body as { baseline?: unknown }).baseline : undefined;
      const baseline = baselineRaw
        ? normalizeClientDraft(baselineRaw, ctx)
        : null;
      const diffs = baseline ? diffBoxes(baseline, draft) : {};
      const openingChanged = Boolean(
        (baseline && baseline.boxes.beginning.text !== draft.boxes.beginning.text) ||
          diffs.beginning
      );
      const diffLines = BOX_KEYS.filter((key) => diffs[key]).map((key) => {
        const change = diffs[key]!;
        return `${key} diff:\nBEFORE:\n${change.before}\nAFTER:\n${change.after}`;
      });
      userMsg = [
        `Sentence: ${input.sentence}`,
        `Scope: ${input.scope}`,
        `Preset: ${preset.label}`,
        `runtimeMinutes: ${runtimePayload.runtimeMinutes}`,
        runtimePayload.promptBlock,
        'Mode: match. Keep every locked box and locked Pro Beat word-for-word. Rebuild unlocked boxes and beats so pacing and hook points serve the director edits.',
        openingChanged
          ? 'The Opening changed. Sharpen snap so it pays off the new seed.'
          : '',
        chainLocked || endingLocked
          ? 'Cliffhanger chain or Ending is locked. Plant clues backwards into unlocked Opening and Middle beats. Do not rewrite a locked chain or locked ending.'
          : 'If the chain is unlocked, you may retune seed, misread, and snap together.',
        ...locked.map((key) => boxBlock(key.toUpperCase(), draft, key, true)),
        proBeatBlock(draft, lockedBeats),
        chainBlock(draft, chainLocked),
        diffLines.length ? `Compact diffs:\n${diffLines.join('\n\n')}` : 'No box diffs.',
        input.instruction ? `Instruction: ${input.instruction}` : '',
        projectContext ? `Project context:\n${projectContext}` : '',
        JSON_CONTRACT,
      ]
        .filter(Boolean)
        .join('\n\n');
    } else {
      userMsg = [
        `Sentence: ${input.sentence}`,
        `Scope: ${input.scope}`,
        `Preset: ${preset.label}`,
        `runtimeMinutes: ${runtimePayload.runtimeMinutes}`,
        runtimePayload.promptBlock,
        'Mode: custom. Write a fresh variation from the current boxes and the instruction.',
        locked.length && !instructionAsksToRewriteLocks(input.instruction)
          ? 'Preserve locked boxes unless the instruction asks to rewrite them.'
          : 'You may revise any box the instruction names.',
        chainLocked && !instructionAsksToRewriteLocks(input.instruction)
          ? 'Preserve the locked cliffhanger chain word-for-word.'
          : '',
        ...BOX_KEYS.map((key) => boxBlock(key.toUpperCase(), draft, key, locked.includes(key))),
        proBeatBlock(draft, lockedBeats),
        chainBlock(draft, chainLocked),
        input.instruction ? `Instruction: ${input.instruction}` : 'Instruction: offer a tighter variation.',
        projectContext ? `Project context:\n${projectContext}` : '',
        JSON_CONTRACT,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
  }

  const started = Date.now();
  const bodyRecord = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const viewMode = bodyRecord.viewMode === 'pro' ? 'pro' : 'boxes';
  const surface = viewMode === 'pro' || bodyRecord.surface === 'pro_beats' ? 'pro_beats' : 'script_presets';
  const projectId = typeof input.projectId === 'string' ? input.projectId : undefined;

  try {
    if (detectPromptInjection(`${input.sentence || ''} ${input.customNote || ''} ${input.instruction || ''}`)) {
      logSecurityEvent('prompt_injection_flagged', { route: '/api/generate/script', userId: auth.userId, reason: 'script_input' });
    }
    const rawUnscrubbed = await completeText(system, wrapUserPromptData('script_request', userMsg, 12000));
    const raw = scrubSystemPromptLeak(rawUnscrubbed).text;
    let next = parseScriptDraft(raw, ctx, input.draft);
    if (input.action === 'refine' && input.draft) {
      if (input.refineMode === 'match') {
        next = enforceMatchLocks(input.draft, next, input.editedBoxes);
        next = enforceBeatLocks(input.draft, next, input.editedBeatKeys);
        next = enforceCliffhangerLock(input.draft, next);
      } else if (!instructionAsksToRewriteLocks(input.instruction)) {
        next = enforceMatchLocks(input.draft, next, input.editedBoxes);
        next = enforceBeatLocks(input.draft, next, input.editedBeatKeys);
        next = enforceCliffhangerLock(input.draft, next);
      }
    } else if (input.draft) {
      next = enforceCliffhangerLock(input.draft, next);
    }
    let trainingDataOptOut = false;
    try {
      const { default: UserModel } = await import('@/models/User');
      const ownerDoc = await UserModel.findById(auth.userId).select('trainingDataOptOut').lean();
      trainingDataOptOut = Boolean((ownerDoc as { trainingDataOptOut?: boolean } | null)?.trainingDataOptOut);
    } catch {
      trainingDataOptOut = true; // fail closed on consent lookup error
    }
    void logTrainingEvent({
      userId: auth.userId,
      trainingDataOptOut,
      isDemo: isDemoTrainingSession({ isDemo: bodyRecord.isDemo, projectId }),
      projectId,
      surface,
      eventType: 'generation',
      mode: input.action === 'refine' ? input.refineMode || 'refine' : 'generate',
      presetId: presetMatched,
      scope: input.scope,
      model: process.env.XAI_TEXT_MODEL || 'grok-4',
      promptVersion: SCRIPT_PRESETS_PROMPT_VERSION,
      input: { system, user: userMsg },
      output: next,
      latencyMs: Date.now() - started,
    });
    return NextResponse.json({
      draft: next,
      presetMatched,
      presetAuto,
      runtimeMinutes: runtimePayload.runtimeMinutes,
      structure: runtimePayload.structure,
    });
  } catch {
    return NextResponse.json({ error: 'Script writing failed' }, { status: 500 });
  }
}
