import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/request-json';
import {
  FIRST_AD_PROMPT_VERSION,
  isDemoTrainingSession,
  logTrainingEvent,
} from '@/lib/training-data';
import { buildRuntimeApiPayload } from '@/lib/runtime-formats';

/**
 * POST /api/first-ad
 * Planning-only First AD / Studio Pulse interaction log. No generation spend.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`first-ad:${auth.userId}:${clientIp(req)}`, 80, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const parsed = await readJsonObject(req);
  const body: Record<string, unknown> = parsed.ok ? parsed.data : {};

  const projectId = typeof body.projectId === 'string' ? body.projectId : undefined;
  const started = Date.now();
  const mode = typeof body.mode === 'string' ? body.mode : 'focused';
  const action = typeof body.action === 'string' ? body.action : 'open';
  const context = body.context && typeof body.context === 'object' ? (body.context as Record<string, unknown>) : {};
  const runtimePayload = buildRuntimeApiPayload({
    runtimeMinutes: body.runtimeMinutes ?? context.runtimeMinutes,
    projectType: typeof context.projectType === 'string' ? context.projectType : undefined,
    productionFormat: typeof context.format === 'string' ? context.format : undefined,
    episodeFormat: typeof context.episodeFormat === 'string' ? context.episodeFormat : undefined,
  });
  const output = {
    action,
    suggestions: ['Build from 1 sentence', 'Tighten cliffhanger', 'Resume next shot'],
    runtimeMinutes: runtimePayload.runtimeMinutes,
    structure: runtimePayload.structure,
  };

  void logTrainingEvent({
    userId: auth.userId,
    isDemo: isDemoTrainingSession({ isDemo: body.isDemo, projectId }),
    projectId,
    surface: 'first_ad',
    eventType: 'generation',
    mode,
    model: 'studio-pulse',
    promptVersion: FIRST_AD_PROMPT_VERSION,
    input: {
      system: `You are the First AD for MovieDirector.ai. Suggest the next directing move.\n${runtimePayload.promptBlock}`,
      user: JSON.stringify({
        mode,
        action,
        runtimeMinutes: runtimePayload.runtimeMinutes,
        structure: runtimePayload.structure,
        context: body.context ?? null,
      }),
    },
    output,
    latencyMs: Date.now() - started,
  });

  return NextResponse.json({
    ok: true,
    mode,
    action,
    output,
    runtimeMinutes: runtimePayload.runtimeMinutes,
    structure: runtimePayload.structure,
  });
}
