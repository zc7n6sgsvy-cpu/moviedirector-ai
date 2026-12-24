import { NextRequest, NextResponse } from 'next/server';
import { getUserFromToken } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { completeText } from '@/lib/xai';
import { detectPromptInjection, hardenSystemPrompt, scrubSystemPromptLeak, wrapUserPromptData } from '@/lib/ai-guard';
import { logSecurityEvent } from '@/lib/security-log';
import {
  FIRST_AD_PROMPT_VERSION,
  isDemoTrainingSession,
  logTrainingEvent,
} from '@/lib/training-data';
import {
  buildFirstAdAskSystemPrompt,
  fallbackFirstAdAnswer,
  formatFirstAdContext,
  type FirstAdAskContext,
} from '@/lib/first-ad-knowledge';
import {
  analyzeProjectForCoach,
  parseCreativeIdeasFromModel,
  snapshotProjectForCoach,
  type FirstAdCoachProject,
} from '@/lib/first-ad-coach';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { isValidObjectId } from '@/lib/ids';

export const maxDuration = 60;

const QUESTION_MAX = 500;
const HISTORY_MAX = 8;

type HistoryTurn = { role: 'user' | 'assistant'; content: string };
type AskAction = 'ask' | 'coach' | 'ideas';

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max);
}

function readContext(value: unknown): FirstAdAskContext {
  if (!value || typeof value !== 'object') return {};
  const row = value as Record<string, unknown>;
  return {
    projectTitle: clip(row.projectTitle, 120) || undefined,
    projectType: clip(row.projectType, 40) || undefined,
    viewLabel: clip(row.viewLabel, 40) || undefined,
    stationLabel: clip(row.stationLabel, 40) || undefined,
    shotLabel: clip(row.shotLabel, 40) || undefined,
    runtimeMinutes: Number.isFinite(Number(row.runtimeMinutes)) ? Number(row.runtimeMinutes) : undefined,
    format: clip(row.format, 20) || undefined,
  };
}

function readHistory(value: unknown): HistoryTurn[] {
  if (!Array.isArray(value)) return [];
  const turns: HistoryTurn[] = [];
  for (const item of value.slice(-HISTORY_MAX)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = clip((item as { content?: unknown }).content, QUESTION_MAX);
    if ((role === 'user' || role === 'assistant') && content) {
      turns.push({ role, content });
    }
  }
  return turns;
}

function readAction(value: unknown): AskAction {
  if (value === 'coach' || value === 'ideas') return value;
  return 'ask';
}

function readProjectSnapshot(value: unknown): FirstAdCoachProject {
  if (!value || typeof value !== 'object') return {};
  return snapshotProjectForCoach(value as FirstAdCoachProject);
}

async function loadCoachProject(
  authUserId: string | undefined,
  projectId: string | undefined,
  snapshot: FirstAdCoachProject
): Promise<FirstAdCoachProject> {
  if (authUserId && projectId && isValidObjectId(projectId)) {
    try {
      await dbConnect();
      const doc = await Project.findOne({ _id: projectId, userId: authUserId })
        .select('title type logline concept format shots characters scenes generationSettings brandFusion')
        .lean();
      if (doc) {
        return snapshotProjectForCoach({
          ...(doc as unknown as FirstAdCoachProject),
          brandWatermarkEnabled: snapshot.brandWatermarkEnabled,
          brandWatermarkHasImage: snapshot.brandWatermarkHasImage,
        });
      }
    } catch {
      // Fall through to the client snapshot when the database is unavailable.
    }
  }
  return snapshot;
}

/**
 * POST /api/first-ad/ask
 * Product Q&A plus proactive coach / idea pitches. No render credits.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId : undefined;
  const demo = isDemoTrainingSession({ isDemo: body.isDemo, projectId });
  const auth = getUserFromToken(req);
  if (!auth && !demo) {
    return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  }

  const action = readAction(body.action);
  const question = clip(body.question, QUESTION_MAX + 1);
  if (action === 'ask') {
    if (!question) {
      return NextResponse.json({ error: 'question is required' }, { status: 400 });
    }
    if (question.length > QUESTION_MAX) {
      return NextResponse.json({ error: `question must be ${QUESTION_MAX} characters or fewer` }, { status: 400 });
    }
  }

  const limited = await rateLimit(
    `first-ad-ask:${auth?.userId || 'demo'}:${clientIp(req)}`,
    auth ? 60 : 15,
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const context = readContext(body.context);
  const history = readHistory(body.history);
  const started = Date.now();

  if (action === 'coach' || action === 'ideas') {
    const snapshot = readProjectSnapshot(body.project);
    const project = await loadCoachProject(auth?.userId, projectId, snapshot);
    const report = analyzeProjectForCoach(project);
    let ideas = report.ideas;
    let source: 'model' | 'fallback' = 'fallback';
    const system = [
      'You are the First AD for MovieDirector.ai, The Studio For Movie Directors.',
      'Pitch exactly 3 concrete, shootable creative ideas for this production.',
      'Return 3 numbered lines only. No preamble. Planning spends no render credits.',
    ].join('\n');
    const userMsg = [
      `Title: ${project.title || 'Untitled'}`,
      `Type: ${project.type || 'film'}`,
      `Runtime: ${project.generationSettings?.runtimeMinutes || 'unspecified'}m`,
      `Logline: ${project.logline || project.concept || 'none'}`,
      `Readiness: ${report.readinessSummary}`,
      `Next step: ${report.nextStep.title} — ${report.nextStep.detail}`,
    ].join('\n');

    if (action === 'ideas' && auth && process.env.XAI_API_KEY) {
      if (detectPromptInjection(`${project.title || ''} ${project.logline || ''} ${project.concept || ''}`)) {
        logSecurityEvent('prompt_injection_flagged', { route: '/api/first-ad/ask', userId: auth.userId, reason: 'ideas_input' });
      }
      try {
        const raw = await completeText(hardenSystemPrompt(system), wrapUserPromptData('project', userMsg, 2000));
        ideas = parseCreativeIdeasFromModel(raw, report.ideas);
        source = 'model';
      } catch {
        source = 'fallback';
        ideas = report.ideas;
      }
    }

    if (auth) {
      void logTrainingEvent({
        userId: auth.userId,
        isDemo: demo,
        projectId,
        surface: 'first_ad',
        eventType: 'generation',
        mode: action,
        model: source === 'model' ? process.env.XAI_TEXT_MODEL || 'grok-4' : 'first-ad-coach',
        promptVersion: FIRST_AD_PROMPT_VERSION,
        input: { system, user: userMsg, action },
        output: { report: { ...report, ideas }, source },
        latencyMs: Date.now() - started,
      });
    }

    return NextResponse.json({
      ok: true,
      action,
      source,
      readinessSummary: report.readinessSummary,
      nextStep: report.nextStep,
      ideas,
      report: { ...report, ideas },
    });
  }

  const system = buildFirstAdAskSystemPrompt();
  const historyBlock = history
    .map((turn) => `${turn.role === 'user' ? 'Director' : 'First AD'}: ${turn.content}`)
    .join('\n');
  const userMsg = [
    `Screen: ${formatFirstAdContext(context)}`,
    historyBlock ? `Recent Q&A:\n${historyBlock}` : '',
    `Question: ${question}`,
    'Answer in 2–5 sentences using only the product knowledge.',
  ]
    .filter(Boolean)
    .join('\n\n');

  let answer = fallbackFirstAdAnswer(question, context);
  let source: 'model' | 'fallback' = 'fallback';
  const flaggedInjection = detectPromptInjection(question);
  if (flaggedInjection) {
    logSecurityEvent('prompt_injection_flagged', {
      route: '/api/first-ad/ask',
      userId: auth?.userId,
      ip: clientIp(req),
      reason: 'question_input',
    });
  }

  if (auth && process.env.XAI_API_KEY && !flaggedInjection) {
    try {
      const fencedUser = [
        `Screen: ${formatFirstAdContext(context)}`,
        historyBlock ? wrapUserPromptData('history', historyBlock, 2000) : '',
        wrapUserPromptData('question', question, QUESTION_MAX),
        'Answer in 2–5 sentences using only the product knowledge.',
      ]
        .filter(Boolean)
        .join('\n\n');
      const raw = await completeText(hardenSystemPrompt(system), fencedUser);
      if (raw.trim()) {
        const scrubbed = scrubSystemPromptLeak(raw.trim().slice(0, 2000));
        answer = scrubbed.text;
        source = scrubbed.scrubbed ? 'fallback' : 'model';
      }
    } catch {
      source = 'fallback';
    }
  }

  if (auth) {
    void logTrainingEvent({
      userId: auth.userId,
      isDemo: demo,
      projectId,
      surface: 'first_ad',
      eventType: 'generation',
      mode: 'ask',
      model: source === 'model' ? process.env.XAI_TEXT_MODEL || 'grok-4' : 'first-ad-knowledge',
      promptVersion: FIRST_AD_PROMPT_VERSION,
      input: { system, user: userMsg },
      output: { answer, source },
      latencyMs: Date.now() - started,
    });
  }

  return NextResponse.json({
    ok: true,
    answer,
    source,
    context,
  });
}
