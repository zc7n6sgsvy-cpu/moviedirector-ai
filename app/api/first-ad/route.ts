import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  FIRST_AD_PROMPT_VERSION,
  isDemoTrainingSession,
  logTrainingEvent,
} from '@/lib/training-data';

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

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId : undefined;
  const started = Date.now();
  const mode = typeof body.mode === 'string' ? body.mode : 'focused';
  const action = typeof body.action === 'string' ? body.action : 'open';
  const output = {
    action,
    suggestions: ['Build from 1 sentence', 'Tighten cliffhanger', 'Resume next shot'],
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
      system: 'You are the First AD for MovieDirector.ai. Suggest the next directing move.',
      user: JSON.stringify({
        mode,
        action,
        context: body.context ?? null,
      }),
    },
    output,
    latencyMs: Date.now() - started,
  });

  return NextResponse.json({ ok: true, mode, action, output });
}
