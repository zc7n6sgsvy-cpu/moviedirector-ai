import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/request-json';
import {
  isDemoTrainingSession,
  isTrainingFeedbackAction,
  isTrainingSurface,
  logTrainingEvent,
} from '@/lib/training-data';

/**
 * POST /api/training/feedback
 * Record director accepts, edits, beat locks, regenerations, and publish accepts.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`training-feedback:${auth.userId}:${clientIp(req)}`, 120, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  if (!isTrainingSurface(body.surface)) {
    return NextResponse.json({ error: 'surface required' }, { status: 400 });
  }
  if (!isTrainingFeedbackAction(body.action)) {
    return NextResponse.json({ error: 'action required' }, { status: 400 });
  }

  const projectId = typeof body.projectId === 'string' ? body.projectId : undefined;
  const isDemo = isDemoTrainingSession({ isDemo: body.isDemo, projectId });

  const written = await logTrainingEvent({
    userId: auth.userId,
    isDemo,
    projectId,
    surface: body.surface,
    eventType: 'feedback',
    mode: typeof body.mode === 'string' ? body.mode : undefined,
    presetId: typeof body.presetId === 'string' ? body.presetId : undefined,
    scope: typeof body.scope === 'string' ? body.scope : undefined,
    model: typeof body.model === 'string' ? body.model : undefined,
    promptVersion: typeof body.promptVersion === 'string' ? body.promptVersion : undefined,
    input: body.input,
    output: body.output,
    feedback: {
      action: body.action,
      beforeText: typeof body.beforeText === 'string' ? body.beforeText : undefined,
      afterText: typeof body.afterText === 'string' ? body.afterText : undefined,
      lockedBeatIds: Array.isArray(body.lockedBeatIds)
        ? body.lockedBeatIds.map((id) => String(id)).slice(0, 40)
        : undefined,
      chosenOutput: typeof body.chosenOutput === 'string' ? body.chosenOutput : undefined,
      rejectedOutput: typeof body.rejectedOutput === 'string' ? body.rejectedOutput : undefined,
    },
  });

  return NextResponse.json({ ok: true, recorded: written });
}
