/**
 * MovieDirector.ai MCP — thin Model Context Protocol server (JSON-RPC 2.0).
 *
 * Every tool is read-only or dry-run: no paid vendor calls, no credit charges,
 * no billing mutations. Auth is enforced by the route (lib/auth requireAuth).
 */

import { listVideoEngines } from '@/lib/video/catalog';
import { engineSpec, clampEngineDuration, minDurationForEngine } from '@/lib/video/engines';
import { KLING_ENGINE_ID, klingLiveDispatchReady, planKlingDispatch } from '@/lib/video/kling-provider';
import {
  XAI_VIDEO_COGS_PER_SEC,
  episodePromiseForPrice,
  finishedMinutesWithEditing,
  hybridAssembledMinutes,
  pureFinalMinutesAtBreakEven,
} from '@/lib/episode-economy';
import { scanBridgePair, type BridgeScanBrief } from '@/lib/bridge-scanner';
import { isTransitionShot } from '@/lib/transitions';
import { critiqueScriptEmotion } from '@/lib/voice-critique';
import type { Character, EnvironmentLocation, Project, Shot } from '@/lib/types';
import { runScriptIntake } from '@/lib/script-intake';
import { LAB_TIERS, normalizeLabTier, planPrivateLabSeasons, type LabTier } from '@/lib/private-lab';
import { parseVideoAnalysisIR, type TimeRange } from '@/lib/editor/types';
import {
  Universe,
  buildUniverseEpisodePackage,
  createUniverseFromInput,
  resolveUniverseReferences,
  serializeUniverse,
  type UniverseData,
} from '@/lib/universe';
import { checkAutopilotBudgetGuard, planAutopilotPipeline, stageAutopilotUniverseDraft } from '@/lib/mcp-autopilot';
import { buildEditQualityReport, VISUAL_FLAG_KINDS, type BridgeGapInput, type EndingHookInput, type VisualFlagInput, type VoiceCritiqueInput } from '@/lib/editor/quality-report';

export const MCP_SERVER_NAME = 'moviedirector-ai';
export const MCP_SERVER_VERSION = '0.1.0';
export const MCP_PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export const JSON_RPC_PARSE_ERROR = -32700;
export const JSON_RPC_INVALID_REQUEST = -32600;
export const JSON_RPC_METHOD_NOT_FOUND = -32601;
export const JSON_RPC_INVALID_PARAMS = -32602;
export const JSON_RPC_INTERNAL_ERROR = -32603;

type JsonRpcId = string | number | null;

export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export type McpAuthUser = { userId: string; username: string };

/** Returns an error when a projectId is not owned by the caller. */
export type ProjectAccessChecker = (
  userId: string,
  projectId: string
) => Promise<{ ok: true; project: unknown } | { ok: false; status: number; error: string }>;

export class McpParamError extends Error {}

class McpAccessError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function rpcError(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}

function rpcResult(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function strList(v: unknown, maxItems: number, maxLen: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).slice(0, maxItems).map((x) => x.trim().slice(0, maxLen));
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

type ToolDef = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const PROJECT_ID_PROP = {
  projectId: { type: 'string', description: 'Optional MovieDirector.ai project id. Must belong to the authenticated account.' },
};

export const MCP_TOOLS: ToolDef[] = [
  {
    name: 'list_engines',
    title: 'List video engines',
    description:
      'Read-only. Lists the MovieDirector.ai shot engine catalog (including Kling 4.5) with id, label, provider, group, and whether the engine is configured. Never returns secret values.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: 'estimate_episode_budget',
    title: 'Estimate episode budget',
    description:
      'Read-only estimate of generation cost for an episode from the episode-economy model (~$0.05 per second of pure final video). Accepts duration (minutes or seconds) and hybrid pacing params. Optional sponsorSlotPriceUsd adds honest sponsor-offset break-even math (no sponsorship is guaranteed). Does not charge credits.',
    inputSchema: {
      type: 'object',
      properties: {
        durationMinutes: { type: 'number', description: 'Assembled episode runtime in minutes.' },
        durationSec: { type: 'number', description: 'Assembled episode runtime in seconds (used if durationMinutes is absent).' },
        hybridStretch: { type: 'number', description: 'Hybrid pacing stretch 1.0–2.0 (assembled minutes per pure final minute). Default 1.5.' },
        wasteFactor: { type: 'number', description: 'Draft/retake multiplier 1.0–3.0. Default 1.5.' },
        planUsd: { type: 'number', description: 'Optional monthly plan price to compare against break-even minutes.' },
        sponsorSlotPriceUsd: { type: 'number', description: 'Optional sponsor slot price in USD. Break-even math is returned only when supplied.' },
        ...PROJECT_ID_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'scan_bridges',
    title: 'Scan bridge gaps',
    description:
      'Read-only Bridge Creator scan. Finds adjacent story shots that have no transition bridge between them and returns continuity briefs and suggestions. Pass shots/scenes inline, or a projectId you own.',
    inputSchema: {
      type: 'object',
      properties: {
        shots: { type: 'array', description: 'Shots to scan, in order.', items: { type: 'object' } },
        scenes: { type: 'array', description: 'Scenes, each with a shots array (alternative to shots).', items: { type: 'object' } },
        characters: { type: 'array', items: { type: 'object' } },
        environments: { type: 'array', items: { type: 'object' } },
        title: { type: 'string' },
        ...PROJECT_ID_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'critique_voice_script',
    title: 'Critique voice script',
    description:
      'Free, deterministic script pre-check before TTS: flags unspoken stage directions, flat delivery for emotional lines, and repeated pacing. No paid calls.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Script line to critique.' },
        expectedEmotion: { type: 'string', description: 'Optional expected emotion, e.g. angry, sad, excited, whisper.' },
        isRobotCharacter: { type: 'boolean' },
        sceneLines: { type: 'array', items: { type: 'string' } },
        ...PROJECT_ID_PROP,
      },
      required: ['text'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'queue_shot_dry_run',
    title: 'Queue shot (dry run)',
    description:
      'Validates a shot payload (engine, duration, prompt, optional cast/continuity refs) and returns a dry-run plan. Always returns dispatched: false — nothing is rendered, queued, or charged.',
    inputSchema: {
      type: 'object',
      properties: {
        engine: { type: 'string', description: 'Engine id from list_engines.' },
        prompt: { type: 'string' },
        duration: { type: 'number', description: 'Requested shot duration in seconds.' },
        aspectRatio: { type: 'string' },
        resolution: { type: 'string' },
        castRefs: { type: 'array', items: { type: 'string' }, description: 'Cast / character reference ids or URLs.' },
        continuityRefs: { type: 'array', items: { type: 'string' }, description: 'Continuity reference image URLs.' },
        ...PROJECT_ID_PROP,
      },
      required: ['engine', 'prompt'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },  {
    name: 'intake_script_dry_run',
    title: 'Script intake (dry run)',
    description:
      'Deterministic Script Intake Agent. mode enhance returns per-scene notes, dialogue emotion checks, a cliffhanger audit and a tightened draft; finish appends continuation scaffolding for open endings; produce_package extracts cast, locations, props, scenes, suggested shots and bridge points; expand_to_seasons maps the script into seasonCount (1-5) private lab seasons. Returns the same structured payload as the native POST /api/script/intake. Always dispatched: false, no credits charged.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'Script text (plain text, Markdown, or Fountain). Max 250,000 characters.' },
        mode: { type: 'string', enum: ['enhance', 'finish', 'produce_package', 'expand_to_seasons'], description: 'Default enhance.' },
        seasonCount: { type: 'integer', description: 'For expand_to_seasons: number of seasons, 1 to 5. Default 5.' },
        episodesPerSeason: { type: 'integer', description: 'For expand_to_seasons: episodes per season, capped at 12. Default 6.' },
        ...PROJECT_ID_PROP,
      },
      required: ['script'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'plan_private_lab_seasons',
    title: 'Plan Private Lab seasons',
    description:
      'Deterministic 1–5 season Private Lab roadmap from a script, premise, or show bible. Seasons are private drafts with episode titles, premises, cliffhanger hooks, scene counts and runtimes, plus a preview of the proposed tier locks. Read-only: nothing is saved and no credits are charged.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string' },
        premise: { type: 'string' },
        showBible: { type: 'string' },
        title: { type: 'string' },
        requestedSeasons: { type: 'integer', description: '1 to 5. Default 5.' },
        episodesPerSeason: { type: 'integer', description: 'Capped at the season episode cap (12). Default 6.' },
        tier: { type: 'string', enum: ['free', 'creator', 'pro', 'studio'], description: 'Tier to preview locks for. Defaults to the stored tier of the authenticated account.' },
        ...PROJECT_ID_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'audit_edit_quality',
    title: 'Audit edit quality',
    description:
      'Deterministic Smart Editor Quality Report from a VideoAnalysis JSON (shots + audio profile), optional bridge gaps and voice critiques. Returns score, grade, timestamped findings and top fixes. No ffmpeg, no paid calls.',
    inputSchema: {
      type: 'object',
      properties: {
        analysis: { type: 'object', description: 'VideoAnalysisIR JSON as returned by the editor analyzer.' },
        bridgeGaps: { type: 'array', items: { type: 'object' } },
        voiceCritiques: { type: 'array', items: { type: 'object' } },
        targetPacingSec: { type: 'number' },
        intentionalSilenceRanges: { type: 'array', items: { type: 'object' }, description: 'Ranges of intentional silence drops / beats that should not be penalized as dead air.' },
        endingHook: { type: 'object', description: '{ hasCliffhanger?, note?, tailSilenceSec? } ending hook check.' },
        visualFlags: { type: 'array', items: { type: 'object' }, description: 'Supplied visual check metadata: { startSec, endSec, shotId?, kind: character_drift | visual_artifact | continuity_break, note? }.' },
        ...PROJECT_ID_PROP,
      },
      required: ['analysis'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'create_universe_dry_run',
    title: 'Create universe (dry run)',
    description:
      'Deterministic Universe Builder extraction. Turns a script, premise, or freeform description into a structured universe overview with character, location, prop, rule, and timeline assets (all unlocked drafts with placeholder visual anchors). Read-only: nothing is saved, dispatched: false, no credits charged.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceText: { type: 'string', description: 'Script, premise, or freeform description. Max 250,000 characters.' },
        sourceType: { type: 'string', enum: ['script', 'premise', 'freeform', 'project'], description: 'Default script.' },
        title: { type: 'string' },
        ...PROJECT_ID_PROP,
      },
      required: ['sourceText'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'resolve_universe_refs',
    title: 'Resolve universe references',
    description:
      'Returns the authoritative canonical reference bundle for a universe: locked characters, locations, props, active rules and timeline, promoted reference clips, and a promptContextBlock for generation. Pass an owned universeId, or an inline universe payload. Unlocked drafts are excluded from the locked lists. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        universeId: { type: 'string', description: 'Universe id owned by the authenticated account.' },
        universe: { type: 'object', description: 'Inline universe payload { title?, assets: [...] } as an alternative to universeId.' },
        ...PROJECT_ID_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'generate_universe_package_dry_run',
    title: 'Generate universe episode package (dry run)',
    description:
      'Builds a dry-run editable scene/episode package from a universe that inherits its locked cast, locations, props, rules, timeline, and reference clips, with Bridge Creator continuity cues between scene jumps. Pass an owned universeId or an inline universe payload. Always dispatched: false, creditsCharged: 0.',
    inputSchema: {
      type: 'object',
      properties: {
        universeId: { type: 'string', description: 'Universe id owned by the authenticated account.' },
        universe: { type: 'object', description: 'Inline universe payload { title?, sourceText?, assets: [...] }.' },
        script: { type: 'string', description: 'Optional episode script. Defaults to the universe source text.' },
        title: { type: 'string' },
        episodeTitle: { type: 'string' },
        ...PROJECT_ID_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'plan_autopilot_pipeline',
    title: 'Plan budget-capped autopilot pipeline',
    description:
      'Turns a script, biography, or premise into a budget-capped, Spend-Mode-routed autopilot production plan with Universe Cast Lock checks, Bridge gap count, Voice emotion alerts, and a hard maxCredits ceiling. Always dispatched: false, creditsCharged: 0.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceText: { type: 'string', description: 'Script, biography, or premise text (max 250,000 chars).' },
        title: { type: 'string' },
        spendMode: { type: 'string', enum: ['reserve', 'unhinged', 'full_throttle'], description: 'Default reserve (lowest-cost auto-route).' },
        maxCredits: { type: 'number', description: 'Hard credit ceiling for autopilot (default 500, max 100,000).' },
        universeId: { type: 'string', description: 'Optional owned Universe id to enforce locked cast/locations.' },
        universe: { type: 'object', description: 'Optional inline universe payload.' },
        includeVoiceCritique: { type: 'boolean', description: 'Default true.' },
        ...PROJECT_ID_PROP,
      },
      required: ['sourceText'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'check_autopilot_budget_guard',
    title: 'Check autopilot budget guard',
    description:
      'Deterministic pre-flight budget gate for MCP autopilot loops. Routes each shot by Spend Mode and returns allowed: false with BUDGET_CAP_REACHED if the next batch would exceed maxCredits. Always dispatched: false, creditsCharged: 0.',
    inputSchema: {
      type: 'object',
      properties: {
        spendMode: { type: 'string', enum: ['reserve', 'unhinged', 'full_throttle'], description: 'Default reserve.' },
        maxCredits: { type: 'number', description: 'Hard credit ceiling.' },
        spentCreditsSoFar: { type: 'number', description: 'Credits already spent in this autopilot session.' },
        nextBatchShots: {
          type: 'array',
          description: 'Upcoming shots to route and budget-check.',
          items: { type: 'object' },
        },
        ...PROJECT_ID_PROP,
      },
      required: ['nextBatchShots'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: 'stage_autopilot_universe_draft',
    title: 'Stage lock-preserving autopilot universe draft',
    description:
      'Extracts Universe characters, locations, props, and rules from source text and merges them into an existing Universe draft while strictly preserving every locked canonical asset. Always persisted: false, dispatched: false, creditsCharged: 0.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceText: { type: 'string', description: 'Script, biography, or reference text.' },
        title: { type: 'string' },
        universeId: { type: 'string', description: 'Optional owned Universe id to merge against.' },
        universe: { type: 'object', description: 'Optional inline Universe payload.' },
        ...PROJECT_ID_PROP,
      },
      required: ['sourceText'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

export function mcpToolsSummary() {
  return MCP_TOOLS.map((tool) => ({ name: tool.name, title: tool.title, readOnly: true }));
}

export function engineGroupFor(engine: { id: string; provider?: string }): 'Grok Imagine' | 'Seedance' | 'More engines' {
  if (engine.id.startsWith('grok-imagine-video') || engine.provider === 'xai') return 'Grok Imagine';
  if (engine.id.includes('seedance')) return 'Seedance';
  return 'More engines';
}

export function listEnginesForMcp() {
  return listVideoEngines().map((engine) => {
    const kling = engine.id === KLING_ENGINE_ID;
    return {
      id: engine.id,
      label: engine.label,
      provider: engine.provider,
      group: engineGroupFor(engine),
      tier: engine.tier,
      maxDurationSec: engine.maxDurationSec,
      configured: engine.enabled,
      status: engine.enabled ? (kling && !klingLiveDispatchReady() ? 'configured_dry_run_only' : 'ready') : 'coming_soon',
      liveDispatch: kling ? klingLiveDispatchReady() : engine.enabled,
      notes: engine.notes,
    };
  });
}

// ---------------------------------------------------------------------------
// Project ownership
// ---------------------------------------------------------------------------

async function defaultProjectAccess(userId: string, projectId: string) {
  const { default: dbConnect } = await import('@/lib/mongodb');
  const { verifyProjectAccess } = await import('@/lib/project-auth');
  await dbConnect();
  const access = await verifyProjectAccess(userId, projectId);
  if (!access.ok) return access;
  return { ok: true as const, project: access.project };
}

type ToolContext = {
  user: McpAuthUser;
  checkProject: ProjectAccessChecker;
};

async function ownedProject(ctx: ToolContext, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  if (args.projectId === undefined || args.projectId === null || args.projectId === '') return null;
  if (typeof args.projectId !== 'string') throw new McpParamError('projectId must be a string');
  const access = await ctx.checkProject(ctx.user.userId, args.projectId.trim());
  if (!access.ok) throw new McpAccessError(access.error, access.status);
  const doc = access.project as { toObject?: () => Record<string, unknown> };
  return (typeof doc?.toObject === 'function' ? doc.toObject() : (access.project as Record<string, unknown>)) || null;
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function estimateEpisodeBudget(args: Record<string, unknown>) {
  const minutesArg = num(args.durationMinutes);
  const secondsArg = num(args.durationSec);
  const assembledMinutes = minutesArg ?? (secondsArg !== undefined ? secondsArg / 60 : 15);
  if (!(assembledMinutes > 0) || assembledMinutes > 240) {
    throw new McpParamError('durationMinutes must be between 0 and 240');
  }
  const stretchRaw = num(args.hybridStretch) ?? 1.5;
  const wasteRaw = num(args.wasteFactor) ?? 1.5;
  if (stretchRaw < 1 || stretchRaw > 2) throw new McpParamError('hybridStretch must be between 1.0 and 2.0');
  if (wasteRaw < 1 || wasteRaw > 3) throw new McpParamError('wasteFactor must be between 1.0 and 3.0');

  const pureFinalMinutes = assembledMinutes / stretchRaw;
  const pureFinalSeconds = pureFinalMinutes * 60;
  const generatedSeconds = pureFinalSeconds * wasteRaw;
  const pureCogsUsd = pureFinalSeconds * XAI_VIDEO_COGS_PER_SEC;
  const withRetakesCogsUsd = generatedSeconds * XAI_VIDEO_COGS_PER_SEC;

  const planUsd = num(args.planUsd);
  const planComparison =
    planUsd !== undefined && planUsd >= 0
      ? {
          planUsd,
          pureFinalMin: pureFinalMinutesAtBreakEven(planUsd),
          withEditingMin: finishedMinutesWithEditing(planUsd, wasteRaw),
          hybridEpisodeMin: hybridAssembledMinutes(finishedMinutesWithEditing(planUsd, wasteRaw), stretchRaw),
          promise: episodePromiseForPrice(planUsd),
        }
      : null;

  let sponsorSlotPriceUsd: number | null = null;
  if (args.sponsorSlotPriceUsd !== undefined && args.sponsorSlotPriceUsd !== null && args.sponsorSlotPriceUsd !== '') {
    const price = num(args.sponsorSlotPriceUsd);
    if (price === undefined || price <= 0 || price > 1_000_000) {
      throw new McpParamError('sponsorSlotPriceUsd must be a positive number');
    }
    sponsorSlotPriceUsd = price;
  }
  const episodeCostUsd = round2(withRetakesCogsUsd);
  const sponsorOffset =
    sponsorSlotPriceUsd === null
      ? {
          sponsorSlotPriceUsd: null,
          note: 'Supply sponsorSlotPriceUsd to see how many sponsor slots would offset this episode. Sponsorships are never guaranteed.',
        }
      : {
          sponsorSlotPriceUsd,
          episodeCostUsd,
          sponsorSlotsToBreakEven: Math.ceil(episodeCostUsd / sponsorSlotPriceUsd),
          episodesToBreakEven: Math.max(0, Math.floor(sponsorSlotPriceUsd / Math.max(episodeCostUsd, 0.01))),
          remainingNetCostUsd: round2(Math.max(0, episodeCostUsd - sponsorSlotPriceUsd)),
          surplusUsd: round2(Math.max(0, sponsorSlotPriceUsd - episodeCostUsd)),
          note: 'Illustrative math only: one sponsor slot at the supplied price offsets this episode render estimate. Sponsorships are not guaranteed.',
        };

  return {
    ok: true,
    readOnly: true,
    assembledMinutes: round2(assembledMinutes),
    hybridStretch: stretchRaw,
    wasteFactor: wasteRaw,
    pureFinalMinutes: round2(pureFinalMinutes),
    pureFinalSeconds: Math.round(pureFinalSeconds),
    generatedSecondsWithRetakes: Math.round(generatedSeconds),
    cogsPerSecUsd: XAI_VIDEO_COGS_PER_SEC,
    estimatedPureCogsUsd: round2(pureCogsUsd),
    estimatedCogsWithRetakesUsd: round2(withRetakesCogsUsd),
    planComparison,
    sponsorOffset,
    path: 'draft -> voice_critic -> final',
    nativeStudioAvailable: true,
    outsideAiRequired: false,
    note: 'Estimate only, based on Grok video cost of goods. No credits are charged by this tool.',
  };
}

function toShot(raw: unknown, index: number): Shot | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id, 80) || str(raw.shotId, 80) || 'shot-' + (index + 1);
  return {
    ...(raw as Partial<Shot>),
    id,
    number: num(raw.number) ?? index + 1,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '',
    camera: typeof raw.camera === 'string' ? raw.camera.slice(0, 400) : '',
    duration: num(raw.duration) ?? 6,
    characterIds: strList(raw.characterIds, 20, 80) ?? [],
  } as Shot;
}

function collectShots(args: Record<string, unknown>, project: Record<string, unknown> | null): Shot[] {
  let rawShots: unknown[] | undefined;
  if (Array.isArray(args.shots)) rawShots = args.shots;
  else if (Array.isArray(args.scenes)) {
    rawShots = args.scenes.flatMap((scene) => (isRecord(scene) && Array.isArray(scene.shots) ? scene.shots : isRecord(scene) && scene.id ? [scene] : []));
  } else if (project && Array.isArray(project.shots)) rawShots = project.shots;
  if (!rawShots) throw new McpParamError('Provide shots, scenes, or a projectId with saved shots');
  if (rawShots.length > 200) throw new McpParamError('Too many shots (max 200)');
  return rawShots.map(toShot).filter((s): s is Shot => Boolean(s));
}

function scanBridges(args: Record<string, unknown>, project: Record<string, unknown> | null) {
  const shots = collectShots(args, project);
  const characters = (Array.isArray(args.characters) ? args.characters : project?.characters) as Character[] | undefined;
  const environments = (Array.isArray(args.environments) ? args.environments : project?.environments) as EnvironmentLocation[] | undefined;
  const scanProject = {
    id: typeof project?._id === 'object' ? String(project._id) : str(project?.id, 80) || 'inline',
    title: str(args.title, 200) || str(project?.title, 200) || 'Untitled',
    shots,
    characters: Array.isArray(characters) ? characters.filter(isRecord) : [],
    environments: Array.isArray(environments) ? environments.filter(isRecord) : [],
    defaultEnvironmentId: str(project?.defaultEnvironmentId, 80),
    script: typeof project?.script === 'string' ? project.script : undefined,
    style: isRecord(project?.style) ? project?.style : undefined,
    continuity: isRecord(project?.continuity) ? project?.continuity : undefined,
  } as unknown as Project;

  const story = shots.filter((s) => !isTransitionShot(s));
  const bridges: Array<{
    fromShotId: string;
    toShotId: string;
    hasBridge: boolean;
    needsBridge: boolean;
    reasons: string[];
    suggestion: string;
    brief: Pick<BridgeScanBrief, 'castNames' | 'environmentName' | 'canGenerateStill' | 'stillBlocker' | 'durationSec' | 'motionIntent' | 'warnings' | 'continuityBrief'>;
  }> = [];

  for (let i = 0; i < story.length - 1; i++) {
    const from = story[i];
    const to = story[i + 1];
    const fromIdx = shots.indexOf(from);
    const toIdx = shots.indexOf(to);
    const hasBridge = shots.slice(fromIdx + 1, toIdx).some((s) => isTransitionShot(s));
    const brief = scanBridgePair(scanProject, from, to);
    const reasons: string[] = [];
    const fromEnv = from.environmentId || scanProject.defaultEnvironmentId;
    const toEnv = to.environmentId || scanProject.defaultEnvironmentId;
    if (fromEnv && toEnv && fromEnv !== toEnv) reasons.push('Set changes between shots.');
    const fromCast = new Set(from.characterIds || []);
    const toCast = new Set(to.characterIds || []);
    if (fromCast.size && toCast.size && ![...fromCast].some((id) => toCast.has(id))) reasons.push('Cast changes between shots.');
    if (brief.from.media === 'none' || brief.to.media === 'none') reasons.push('One or both shots have no frame or clip yet.');
    if (!hasBridge) reasons.push('No transition bridge between these story shots.');
    bridges.push({
      fromShotId: from.id,
      toShotId: to.id,
      hasBridge,
      needsBridge: !hasBridge,
      reasons,
      suggestion: hasBridge
        ? 'Bridge already present.'
        : 'Add a Bridge Creator transition: scan both shots, lock cast and set, then generate the bridge still before motion.',
      brief: {
        castNames: brief.castNames,
        environmentName: brief.environmentName,
        canGenerateStill: brief.canGenerateStill,
        stillBlocker: brief.stillBlocker,
        durationSec: brief.durationSec,
        motionIntent: brief.motionIntent,
        warnings: brief.warnings,
        continuityBrief: brief.continuityBrief,
      },
    });
  }

  return {
    ok: true,
    readOnly: true,
    shotCount: shots.length,
    storyShotCount: story.length,
    transitionCount: shots.length - story.length,
    gaps: bridges.filter((b) => b.needsBridge).length,
    pairs: bridges,
  };
}

function critiqueVoiceScript(args: Record<string, unknown>) {
  const text = typeof args.text === 'string' ? args.text.trim().slice(0, 5000) : '';
  if (!text) throw new McpParamError('text is required');
  const check = critiqueScriptEmotion({
    text,
    expectedEmotion: str(args.expectedEmotion, 40),
    isRobotCharacter: args.isRobotCharacter === true,
    sceneLines: strList(args.sceneLines, 50, 1000),
  });
  return { ok: true, readOnly: true, free: true, ...check };
}

function queueShotDryRun(args: Record<string, unknown>) {
  const errors: string[] = [];
  const engine = str(args.engine, 80);
  const prompt = str(args.prompt, 4000);
  if (!engine) errors.push('engine is required');
  if (!prompt) errors.push('prompt is required');
  const spec = engine ? engineSpec(engine) : undefined;
  if (engine && !spec) errors.push('Unknown engine: ' + engine);
  const durationArg = args.duration === undefined ? undefined : num(args.duration);
  if (args.duration !== undefined && (durationArg === undefined || durationArg <= 0 || durationArg > 120)) {
    errors.push('duration must be a number of seconds between 0 and 120');
  }
  const castRefs = strList(args.castRefs, 20, 500) ?? [];
  const continuityRefs = strList(args.continuityRefs, 20, 2000) ?? [];
  if (args.castRefs !== undefined && !Array.isArray(args.castRefs)) errors.push('castRefs must be an array of strings');
  if (args.continuityRefs !== undefined && !Array.isArray(args.continuityRefs)) errors.push('continuityRefs must be an array of strings');

  const base = {
    dispatched: false as const,
    dryRun: true as const,
    charged: false as const,
    creditsCharged: 0 as const,
  };
  if (errors.length || !spec || !prompt) {
    return { ok: false, ...base, errors };
  }

  const durationSec = clampEngineDuration(spec.id, durationArg, 8);
  const configured = listVideoEngines().find((e) => e.id === spec.id)?.enabled ?? false;
  const klingPlan =
    spec.id === KLING_ENGINE_ID
      ? planKlingDispatch({
          prompt,
          duration: durationSec,
          aspectRatio: str(args.aspectRatio, 12),
          resolution: str(args.resolution, 12),
          referenceImageUrls: continuityRefs.filter((u) => /^https:\/\//i.test(u)),
        })
      : undefined;

  return {
    ok: true,
    ...base,
    engine: spec.id,
    engineLabel: spec.label,
    provider: spec.provider,
    configured,
    liveDispatch: spec.id === KLING_ENGINE_ID ? klingLiveDispatchReady() : configured,
    durationSec,
    minDurationSec: minDurationForEngine(spec.id),
    maxDurationSec: spec.maxDurationSec,
    promptChars: prompt.length,
    castRefs,
    continuityRefs,
    ...(klingPlan ? { klingPlan: { status: klingPlan.status, payload: klingPlan.payload } } : {}),
    note: 'Dry run only: the shot was validated but not queued or rendered, and no credits were charged.',
  };
}

async function storedLabTierForMcp(userId: string): Promise<LabTier> {
  try {
    const { default: dbConnect } = await import('@/lib/mongodb');
    const User = (await import('@/models/User')).default;
    await dbConnect();
    const user = await User.findById(userId).select('plan planStatus').lean<{ plan?: string; planStatus?: string } | null>();
    if (!user) return 'free';
    if (user.planStatus && !['active', 'trialing'].includes(user.planStatus)) return 'free';
    return normalizeLabTier(user.plan);
  } catch {
    return 'free';
  }
}

async function intakeScriptDryRun(args: Record<string, unknown>, ctx: ToolContext, project: Record<string, unknown> | null) {
  void project;
  if (typeof args.script !== 'string') throw new McpParamError('script is required');
  const tier = args.mode === 'expand_to_seasons' ? await storedLabTierForMcp(ctx.user.userId) : undefined;
  const result = runScriptIntake({
    script: args.script,
    mode: args.mode,
    seasonCount: args.seasonCount,
    episodesPerSeason: args.episodesPerSeason,
    tier,
  });
  if (!result.ok) throw new McpParamError(result.error);
  // Same envelope as native POST /api/script/intake (which adds projectId).
  return { ...result, projectId: typeof args.projectId === 'string' && args.projectId ? args.projectId : null };
}

async function planLabSeasons(args: Record<string, unknown>, ctx: ToolContext) {
  let tier: unknown = args.tier;
  if (tier === undefined || tier === null || tier === '') {
    try {
      const { default: dbConnect } = await import('@/lib/mongodb');
      const User = (await import('@/models/User')).default;
      await dbConnect();
      const user = await User.findById(ctx.user.userId).select('plan planStatus').lean<{ plan?: string; planStatus?: string } | null>();
      tier = user && (!user.planStatus || ['active', 'trialing'].includes(user.planStatus)) ? user.plan : 'free';
    } catch {
      tier = 'free';
    }
  } else if (typeof tier !== 'string' || !(LAB_TIERS as string[]).includes(tier)) {
    throw new McpParamError('tier must be one of: ' + LAB_TIERS.join(', '));
  }
  const plan = planPrivateLabSeasons({
    script: typeof args.script === 'string' ? args.script : undefined,
    premise: typeof args.premise === 'string' ? args.premise : undefined,
    showBible: typeof args.showBible === 'string' ? args.showBible : undefined,
    title: typeof args.title === 'string' ? args.title : undefined,
    requestedSeasons: args.requestedSeasons,
    episodesPerSeason: args.episodesPerSeason,
    tier,
    savedToLab: false,
  });
  if ('error' in plan) throw new McpParamError(plan.error);
  return { ok: true, readOnly: true, persisted: false, plan };
}

function auditEditQuality(args: Record<string, unknown>) {
  const analysis = parseVideoAnalysisIR(args.analysis);
  if (!analysis.ok) throw new McpParamError(analysis.error);
  if (args.bridgeGaps !== undefined && !Array.isArray(args.bridgeGaps)) throw new McpParamError('bridgeGaps must be an array');
  if (args.voiceCritiques !== undefined && !Array.isArray(args.voiceCritiques)) throw new McpParamError('voiceCritiques must be an array');
  const target = args.targetPacingSec === undefined ? undefined : num(args.targetPacingSec);
  if (args.targetPacingSec !== undefined && (target === undefined || target <= 0 || target > 60)) {
    throw new McpParamError('targetPacingSec must be between 0 and 60');
  }
  let intentionalSilenceRanges: TimeRange[] | undefined;
  if (args.intentionalSilenceRanges !== undefined && args.intentionalSilenceRanges !== null) {
    if (!Array.isArray(args.intentionalSilenceRanges)) throw new McpParamError('intentionalSilenceRanges must be an array');
    intentionalSilenceRanges = [];
    for (const r of args.intentionalSilenceRanges.slice(0, 500)) {
      if (!isRecord(r)) throw new McpParamError('intentionalSilenceRanges entries must be objects');
      const start = num(r.startSec);
      const end = num(r.endSec);
      if (start === undefined || end === undefined || start < 0 || end < start) throw new McpParamError('intentionalSilenceRanges entries need 0 <= startSec <= endSec');
      intentionalSilenceRanges.push({ startSec: start, endSec: end });
    }
  }
  let endingHook: EndingHookInput | undefined;
  if (args.endingHook !== undefined && args.endingHook !== null) {
    if (!isRecord(args.endingHook)) throw new McpParamError('endingHook must be an object');
    endingHook = {};
    if (args.endingHook.hasCliffhanger !== undefined) {
      if (typeof args.endingHook.hasCliffhanger !== 'boolean') throw new McpParamError('endingHook.hasCliffhanger must be a boolean');
      endingHook.hasCliffhanger = args.endingHook.hasCliffhanger;
    }
    if (args.endingHook.note !== undefined) {
      if (typeof args.endingHook.note !== 'string') throw new McpParamError('endingHook.note must be a string');
      endingHook.note = args.endingHook.note.slice(0, 500);
    }
    if (args.endingHook.tailSilenceSec !== undefined) {
      const t = num(args.endingHook.tailSilenceSec);
      if (t === undefined || t < 0 || t > 3600) throw new McpParamError('endingHook.tailSilenceSec must be between 0 and 3600');
      endingHook.tailSilenceSec = t;
    }
  }
  let visualFlags: VisualFlagInput[] | undefined;
  if (args.visualFlags !== undefined && args.visualFlags !== null) {
    if (!Array.isArray(args.visualFlags)) throw new McpParamError('visualFlags must be an array');
    visualFlags = [];
    for (const f of args.visualFlags.slice(0, 500)) {
      if (!isRecord(f)) throw new McpParamError('visualFlags entries must be objects');
      if (typeof f.kind !== 'string' || !(VISUAL_FLAG_KINDS as string[]).includes(f.kind)) throw new McpParamError('visualFlags kind must be one of: ' + VISUAL_FLAG_KINDS.join(', '));
      const start = num(f.startSec);
      const end = f.endSec === undefined ? start : num(f.endSec);
      if (start === undefined || end === undefined || start < 0 || end < start) throw new McpParamError('visualFlags entries need 0 <= startSec <= endSec');
      visualFlags.push({
        startSec: start,
        endSec: end,
        kind: f.kind as VisualFlagInput['kind'],
        ...(typeof f.shotId === 'string' ? { shotId: f.shotId.slice(0, 120) } : {}),
        ...(typeof f.note === 'string' ? { note: f.note.slice(0, 500) } : {}),
      });
    }
  }
  return buildEditQualityReport({
    analysis: analysis.value,
    bridgeGaps: Array.isArray(args.bridgeGaps) ? (args.bridgeGaps.filter(isRecord).slice(0, 500) as BridgeGapInput[]) : undefined,
    voiceCritiques: Array.isArray(args.voiceCritiques) ? (args.voiceCritiques.filter(isRecord).slice(0, 500) as VoiceCritiqueInput[]) : undefined,
    targetPacingSec: target,
    intentionalSilenceRanges,
    endingHook,
    visualFlags,
  });
}

const INLINE_UNIVERSE_CATEGORIES = ['character', 'location', 'prop', 'rule', 'timeline'];

function inlineUniverse(raw: Record<string, unknown>): UniverseData {
  const assets: UniverseData['assets'] = [];
  const list = Array.isArray(raw.assets) ? raw.assets.slice(0, 1000) : [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const category = typeof item.category === 'string' && INLINE_UNIVERSE_CATEGORIES.includes(item.category) ? (item.category as UniverseData['assets'][number]['category']) : null;
    const name = str(item.name, 120);
    if (!category || !name) continue;
    const va = isRecord(item.visualAnchor) ? item.visualAnchor : {};
    const clips = Array.isArray(item.referenceClips)
      ? item.referenceClips
          .filter(isRecord)
          .filter((c) => typeof c.url === 'string' && /^https:\/\//i.test(c.url))
          .slice(0, 12)
          .map((c) => ({ url: String(c.url).slice(0, 2000), promotedAt: typeof c.promotedAt === 'string' ? c.promotedAt : '', ...(typeof c.clipId === 'string' ? { clipId: c.clipId.slice(0, 120) } : {}), ...(typeof c.note === 'string' ? { note: c.note.slice(0, 300) } : {}) }))
      : [];
    const version = num(item.canonicalVersion);
    assets.push({
      id: str(item.id, 120) || category + '-' + assets.length,
      category,
      name,
      summary: typeof item.summary === 'string' ? item.summary.slice(0, 2000) : '',
      visualAnchor: {
        description: typeof va.description === 'string' ? va.description.slice(0, 2000) : '',
        imageUrl: typeof va.imageUrl === 'string' && /^https:\/\//i.test(va.imageUrl) ? va.imageUrl.slice(0, 2000) : null,
        placeholder: !(typeof va.imageUrl === 'string' && /^https:\/\//i.test(va.imageUrl)),
      },
      locked: item.locked === true,
      canonicalVersion: version !== undefined && Number.isInteger(version) && version >= 1 ? version : 1,
      referenceClips: clips,
      constraints: strList(item.constraints, 20, 300) || [],
      ...(item.isPocketDimension === true && (category === 'timeline' || category === 'rule') ? { isPocketDimension: true } : {}),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
    });
  }
  const sourceType = typeof raw.sourceType === 'string' && ['script', 'premise', 'freeform', 'project'].includes(raw.sourceType) ? (raw.sourceType as UniverseData['sourceType']) : 'script';
  return {
    title: str(raw.title, 120) || 'Untitled Universe',
    sourceType,
    sourceText: typeof raw.sourceText === 'string' ? raw.sourceText.slice(0, 250_000) : '',
    assets,
    allowTrainingLog: false,
    visibility: 'private',
    status: 'draft',
  };
}

class UniverseLookupError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function universeForMcp(args: Record<string, unknown>, ctx: ToolContext): Promise<{ universe: UniverseData; source: 'owned' | 'inline' }> {
  if (args.universeId !== undefined && args.universeId !== null && args.universeId !== '') {
    if (typeof args.universeId !== 'string' || !/^[a-f0-9]{24}$/i.test(args.universeId.trim())) throw new UniverseLookupError('Universe not found', 404);
    try {
      const { default: dbConnect } = await import('@/lib/mongodb');
      await dbConnect();
    } catch {
      throw new UniverseLookupError('Universe lookup unavailable', 503);
    }
    const doc = await Universe.findOne({ _id: args.universeId.trim(), userId: ctx.user.userId });
    if (!doc) throw new UniverseLookupError('Universe not found', 404);
    return { universe: serializeUniverse(doc), source: 'owned' };
  }
  if (isRecord(args.universe)) return { universe: inlineUniverse(args.universe), source: 'inline' };
  throw new McpParamError('Provide universeId (owned) or an inline universe payload');
}

function createUniverseDryRun(args: Record<string, unknown>) {
  if (typeof args.sourceText !== 'string') throw new McpParamError('sourceText is required');
  const created = createUniverseFromInput({ title: args.title, sourceType: args.sourceType, sourceText: args.sourceText });
  if (!created.ok) throw new McpParamError(created.error);
  const u = created.universe;
  return {
    ok: true,
    readOnly: true,
    persisted: false,
    universe: u,
    counts: Object.fromEntries(INLINE_UNIVERSE_CATEGORIES.map((c) => [c, u.assets.filter((a) => a.category === c).length])),
    dispatched: false,
    dryRun: true,
    creditsCharged: 0,
    nativeStudioAvailable: true,
    outsideAiRequired: false,
  };
}

async function resolveUniverseRefsTool(args: Record<string, unknown>, ctx: ToolContext) {
  try {
    const { universe, source } = await universeForMcp(args, ctx);
    return { ok: true, readOnly: true, source, references: resolveUniverseReferences(universe), dispatched: false, dryRun: true, creditsCharged: 0 };
  } catch (err) {
    if (err instanceof UniverseLookupError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
}

async function generateUniversePackageTool(args: Record<string, unknown>, ctx: ToolContext) {
  let loaded: { universe: UniverseData; source: 'owned' | 'inline' };
  try {
    loaded = await universeForMcp(args, ctx);
  } catch (err) {
    if (err instanceof UniverseLookupError) return { ok: false, error: err.message, status: err.status };
    throw err;
  }
  const built = buildUniverseEpisodePackage(loaded.universe, {
    script: typeof args.script === 'string' ? args.script : undefined,
    title: typeof args.title === 'string' ? args.title : undefined,
    episodeTitle: typeof args.episodeTitle === 'string' ? args.episodeTitle : undefined,
  });
  if (!built.ok) throw new McpParamError(built.error);
  return { ok: true, readOnly: true, persisted: false, source: loaded.source, package: built.package, dispatched: false, dryRun: true, creditsCharged: 0 };
}

export async function callMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<{ content: Array<{ type: 'text'; text: string }>; structuredContent: unknown; isError?: boolean }> {
  let project: Record<string, unknown> | null = null;
  if (name !== 'list_engines') project = await ownedProject(ctx, args);

  let result: unknown;
  switch (name) {
    case 'list_engines':
      result = { ok: true, readOnly: true, engines: listEnginesForMcp() };
      break;
    case 'estimate_episode_budget':
      result = estimateEpisodeBudget(args);
      break;
    case 'scan_bridges':
      result = scanBridges(args, project);
      break;
    case 'critique_voice_script':
      result = critiqueVoiceScript(args);
      break;
    case 'queue_shot_dry_run':
      result = queueShotDryRun(args);
      break;
    case 'intake_script_dry_run':
      result = await intakeScriptDryRun(args, ctx, project);
      break;
    case 'plan_private_lab_seasons':
      result = await planLabSeasons(args, ctx);
      break;
    case 'audit_edit_quality':
      result = auditEditQuality(args);
      break;
    case 'create_universe_dry_run':
      result = createUniverseDryRun(args);
      break;
    case 'resolve_universe_refs':
      result = await resolveUniverseRefsTool(args, ctx);
      break;
    case 'generate_universe_package_dry_run':
      result = await generateUniversePackageTool(args, ctx);
      break;
    case 'plan_autopilot_pipeline': {
      let existingUniverse: UniverseData | null = null;
      if (args.universeId || isRecord(args.universe)) {
        try {
          existingUniverse = (await universeForMcp(args, ctx)).universe;
        } catch (err) {
          if (err instanceof UniverseLookupError) {
            result = { ok: false, error: err.message, status: err.status };
            break;
          }
          throw err;
        }
      }
      result = planAutopilotPipeline({
        sourceText: typeof args.sourceText === 'string' ? args.sourceText : '',
        title: str(args.title, 120),
        spendMode: args.spendMode,
        maxCredits: args.maxCredits,
        universe: existingUniverse,
        includeVoiceCritique: args.includeVoiceCritique !== false,
      });
      if (!isRecord(result) || result.ok !== true) throw new McpParamError(String((result as { error?: string })?.error || 'Invalid autopilot plan'));
      break;
    }
    case 'check_autopilot_budget_guard': {
      if (!Array.isArray(args.nextBatchShots)) throw new McpParamError('nextBatchShots must be an array');
      result = checkAutopilotBudgetGuard({
        spendMode: args.spendMode,
        maxCredits: args.maxCredits,
        spentCreditsSoFar: args.spentCreditsSoFar,
        nextBatchShots: args.nextBatchShots as Array<{
          durationSec?: number;
          requires1080p?: boolean;
          isHeroShot?: boolean;
          requiresMultiRef?: boolean;
          isRetake?: boolean;
        }>,
      });
      break;
    }
    case 'stage_autopilot_universe_draft': {
      let existingUniverse: UniverseData | null = null;
      if (args.universeId || isRecord(args.universe)) {
        try {
          existingUniverse = (await universeForMcp(args, ctx)).universe;
        } catch (err) {
          if (err instanceof UniverseLookupError) {
            result = { ok: false, error: err.message, status: err.status };
            break;
          }
          throw err;
        }
      }
      result = stageAutopilotUniverseDraft({
        sourceText: typeof args.sourceText === 'string' ? args.sourceText : '',
        title: str(args.title, 120),
        existingUniverse,
      });
      if (!isRecord(result) || result.ok !== true) throw new McpParamError(String((result as { error?: string })?.error || 'Invalid universe draft'));
      break;
    }
    default:
      throw new McpParamError('Unknown tool: ' + name);
  }
  const isError = isRecord(result) && result.ok === false;
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    structuredContent: result,
    ...(isError ? { isError: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// JSON-RPC dispatch
// ---------------------------------------------------------------------------

export type McpHandleResult = { status: number; body: JsonRpcResponse | null };

export async function handleMcpMessage(
  message: unknown,
  user: McpAuthUser,
  opts: { checkProject?: ProjectAccessChecker } = {}
): Promise<McpHandleResult> {
  if (!isRecord(message)) {
    return { status: 400, body: rpcError(null, JSON_RPC_INVALID_REQUEST, 'Invalid Request: expected a JSON-RPC object') };
  }
  const idRaw = message.id;
  const hasId = idRaw !== undefined && idRaw !== null;
  const id: JsonRpcId = typeof idRaw === 'string' || typeof idRaw === 'number' ? idRaw : null;

  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { status: 400, body: rpcError(id, JSON_RPC_INVALID_REQUEST, 'Invalid Request: jsonrpc must be "2.0" and method must be a string') };
  }
  const method = message.method;
  const params = message.params;
  if (params !== undefined && !isRecord(params)) {
    if (hasId) return { status: 200, body: rpcError(id, JSON_RPC_INVALID_PARAMS, 'Invalid params: params must be an object') };
  }

  // Notifications (no id) get no JSON-RPC response.
  if (!hasId) return { status: 202, body: null };

  switch (method) {
    case 'initialize': {
      const requested = isRecord(params) ? str(params.protocolVersion, 20) : undefined;
      const protocolVersion = requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSION;
      return {
        status: 200,
        body: rpcResult(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_SERVER_NAME, title: 'MovieDirector.ai — The Studio For Movie Directors', version: MCP_SERVER_VERSION },
          instructions:
            'MovieDirector.ai studio tools. All tools are read-only or dry-run: queue_shot_dry_run always returns dispatched: false and no tool charges credits.',
        }),
      };
    }
    case 'ping':
      return { status: 200, body: rpcResult(id, {}) };
    case 'tools/list':
      return { status: 200, body: rpcResult(id, { tools: MCP_TOOLS }) };
    case 'tools/call': {
      if (!isRecord(params) || typeof params.name !== 'string') {
        return { status: 200, body: rpcError(id, JSON_RPC_INVALID_PARAMS, 'Invalid params: name is required') };
      }
      if (params.arguments !== undefined && !isRecord(params.arguments)) {
        return { status: 200, body: rpcError(id, JSON_RPC_INVALID_PARAMS, 'Invalid params: arguments must be an object') };
      }
      if (!MCP_TOOLS.some((tool) => tool.name === params.name)) {
        return { status: 200, body: rpcError(id, JSON_RPC_INVALID_PARAMS, 'Unknown tool: ' + params.name) };
      }
      try {
        const result = await callMcpTool(params.name, (params.arguments as Record<string, unknown>) || {}, {
          user,
          checkProject: opts.checkProject || defaultProjectAccess,
        });
        return { status: 200, body: rpcResult(id, result) };
      } catch (err) {
        if (err instanceof McpParamError) {
          return { status: 200, body: rpcError(id, JSON_RPC_INVALID_PARAMS, 'Invalid params: ' + err.message) };
        }
        if (err instanceof McpAccessError) {
          return {
            status: 200,
            body: rpcResult(id, {
              content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err.message }) }],
              structuredContent: { ok: false, error: err.message, status: err.status },
              isError: true,
            }),
          };
        }
        return { status: 200, body: rpcError(id, JSON_RPC_INTERNAL_ERROR, 'Internal error') };
      }
    }
    default:
      return { status: 200, body: rpcError(id, JSON_RPC_METHOD_NOT_FOUND, 'Method not found: ' + method) };
  }
}

export function mcpParseError(): JsonRpcResponse {
  return rpcError(null, JSON_RPC_PARSE_ERROR, 'Parse error: invalid JSON');
}
