import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { verifyProjectAccess } from '@/lib/project-auth';
import { completeText } from '@/lib/xai';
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
  enforceMatchLocks,
  instructionAsksToRewriteLocks,
  lockedBoxKeys,
  normalizeClientDraft,
  parseScriptDraft,
  validateDraftInput,
  type BoxKey,
  type ScriptDraft,
} from '@/lib/script-draft';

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
  "sceneBeats": [{ "number": number, "title": string, "summary": string, "box": "beginning"|"middle"|"end" }],
  "episodes": [{ "number": number, "title": string, "logline": string, "movement": string, "endingShape": string, "beginning": string, "middle": string, "end": string }]
}
Use hookPoints from the provided list only. Keep each box under 4000 characters.`;

function hookDefinitions(ids: HookPointId[]): string {
  return ids.map((id) => `- ${id}: ${HOOK_POINT_LABELS[id]}`).join('\n');
}

function buildSystemPrompt(presetId: ScriptPresetId, scope: ScriptDraft['scope']): string {
  const preset = getScriptPreset(presetId);
  const beats = preset.beatMap[scope].map((line, idx) => `${idx + 1}. ${line}`).join('\n');
  const fired = [...preset.hooks.beginning, ...preset.hooks.middle, ...preset.hooks.end];
  return [
    'You are the showrunner for MovieDirector.ai, The Studio For Movie Directors.',
    'Write a director-ready teleplay draft: playable action, spoken lines, and a clear turn.',
    `Preset: ${preset.label}. ${preset.blurb}`,
    `Scope: ${scope}.`,
    'Beat map:',
    beats,
    'Beginning hooks: ' + preset.hooks.beginning.join(', '),
    'Middle hooks: ' + preset.hooks.middle.join(', '),
    'End hooks: ' + preset.hooks.end.join(', '),
    'Hook-point definitions:',
    hookDefinitions(fired),
    scope === 'season'
      ? `Season ending shapes rotate in this order: ${preset.endingShapes.join(', ')}. No two consecutive episodes may share the same endingShape. Cap at 12 episodes. Movements for a prestige season: hook, setup, escalation, collapse, payoff.`
      : 'Include sceneBeats when scope is episode or scene.',
    JSON_CONTRACT,
  ].join('\n');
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
  return {
    ok: true as const,
    type: String((doc as { type?: string }).type || ''),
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

  if (input.projectId) {
    try {
      const loaded = await loadProjectContext(auth.userId, input.projectId);
      if (!loaded.ok) {
        return NextResponse.json({ error: loaded.error }, { status: loaded.status });
      }
      projectType = loaded.type;
      projectContext = loaded.context;
    } catch {
      return NextResponse.json({ error: 'Could not load project' }, { status: 500 });
    }
  }

  const presetAuto = input.presetId === 'auto';
  const presetMatched: ScriptPresetId =
    input.presetId === 'auto'
      ? matchPreset(input.sentence, input.scope, projectType)
      : input.presetId;
  const preset = getScriptPreset(presetMatched);
  const ctx = {
    sentence: input.sentence,
    scope: input.scope,
    presetId: presetMatched,
    customNote: input.customNote,
  };

  const system = buildSystemPrompt(presetMatched, input.scope);
  let userMsg = '';

  if (input.action === 'generate') {
    userMsg = [
      `Sentence: ${input.sentence}`,
      `Scope: ${input.scope}`,
      `Preset: ${preset.label}`,
      input.customNote ? `Director note: ${input.customNote}` : '',
      projectContext ? `Project context:\n${projectContext}` : '',
      'Write the full draft now.',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    const draft = input.draft!;
    const locked = lockedBoxKeys(draft, input.editedBoxes);
    if (input.refineMode === 'match') {
      const baselineRaw = body && typeof body === 'object' ? (body as { baseline?: unknown }).baseline : undefined;
      const baseline = baselineRaw
        ? normalizeClientDraft(baselineRaw, ctx)
        : null;
      const diffs = baseline ? diffBoxes(baseline, draft) : {};
      const diffLines = BOX_KEYS.filter((key) => diffs[key]).map((key) => {
        const change = diffs[key]!;
        return `${key} diff:\nBEFORE:\n${change.before}\nAFTER:\n${change.after}`;
      });
      userMsg = [
        `Sentence: ${input.sentence}`,
        `Scope: ${input.scope}`,
        `Preset: ${preset.label}`,
        'Mode: match. Keep every locked box word-for-word. Rebuild unlocked boxes so pacing and hook points serve the director edits.',
        ...locked.map((key) => boxBlock(key.toUpperCase(), draft, key, true)),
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
        'Mode: custom. Write a fresh variation from the current boxes and the instruction.',
        locked.length && !instructionAsksToRewriteLocks(input.instruction)
          ? 'Preserve locked boxes unless the instruction asks to rewrite them.'
          : 'You may revise any box the instruction names.',
        ...BOX_KEYS.map((key) => boxBlock(key.toUpperCase(), draft, key, locked.includes(key))),
        input.instruction ? `Instruction: ${input.instruction}` : 'Instruction: offer a tighter variation.',
        projectContext ? `Project context:\n${projectContext}` : '',
        JSON_CONTRACT,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
  }

  try {
    const raw = await completeText(system, userMsg);
    let next = parseScriptDraft(raw, ctx, input.draft);
    if (input.action === 'refine' && input.draft) {
      if (input.refineMode === 'match') {
        next = enforceMatchLocks(input.draft, next, input.editedBoxes);
      } else if (!instructionAsksToRewriteLocks(input.instruction)) {
        next = enforceMatchLocks(input.draft, next, input.editedBoxes);
      }
    }
    return NextResponse.json({
      draft: next,
      presetMatched,
      presetAuto,
    });
  } catch {
    return NextResponse.json({ error: 'Script writing failed' }, { status: 500 });
  }
}
