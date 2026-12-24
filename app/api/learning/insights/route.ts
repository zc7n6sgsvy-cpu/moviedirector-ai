import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import User from '@/models/User';
import AgentTrainingEvent from '@/models/AgentTrainingEvent';
import { sessionHashForUser } from '@/lib/training-data';
import { computeScriptInsights, LEARNING_STUDIO, type LearningEvent } from '@/lib/script-learning';

export const dynamic = 'force-dynamic';

const SCRIPT_SURFACES = ['script_presets', 'pro_beats', 'narrative_engine'] as const;

async function excludedSessionHashes(): Promise<string[]> {
  const optedOut = await User.find({ trainingDataOptOut: true }).select('_id').lean();
  const hashes: string[] = [];
  for (const row of optedOut as Array<{ _id: unknown }>) {
    try {
      hashes.push(sessionHashForUser(String(row._id)));
    } catch {
      // Missing secret: skip; opted-out users' events were never logged anyway.
    }
  }
  return hashes;
}

/**
 * GET /api/learning/insights — ranked, anonymized "what's performing well" insights.
 * Never returns raw scripts, prompts, outputs, session hashes, or emails.
 */
export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let events: LearningEvent[] = [];
  let excluded: string[] = [];
  let trainingDataOptOut = false;
  let source: 'live' | 'snapshot' = 'live';
  try {
    await dbConnect();
    const [docs, hashes, me] = await Promise.all([
      AgentTrainingEvent.find({
        surface: { $in: SCRIPT_SURFACES },
        $or: [{ studio: LEARNING_STUDIO }, { studio: { $exists: false } }, { studio: null }],
      })
        .select('sessionHash studio surface eventType presetId scope mode feedback.action output.endingShape output.studio createdAt -_id')
        .sort({ createdAt: -1 })
        .limit(20000)
        .lean(),
      excludedSessionHashes(),
      User.findById(auth.userId).select('trainingDataOptOut').lean(),
    ]);
    events = docs as unknown as LearningEvent[];
    excluded = hashes;
    trainingDataOptOut = Boolean((me as { trainingDataOptOut?: boolean } | null)?.trainingDataOptOut);
  } catch {
    source = 'snapshot';
  }
  const insights = computeScriptInsights(events, { excludedSessionHashes: excluded });
  if (insights.every((row) => row.source === 'baseline')) source = 'snapshot';
  return NextResponse.json({
    studio: LEARNING_STUDIO,
    source,
    insights,
    topRecommendation: insights[0]
      ? {
          presetId: insights[0].presetId,
          soundtrackPresetId: insights[0].soundtrackPresetId,
          soundtrackLabel: insights[0].soundtrackLabel,
          bpm: insights[0].bpm,
          pacingHint: insights[0].pacingHint,
          endingShape: insights[0].endingShape,
        }
      : null,
    trainingDataOptOut,
    privacy: 'Insights use anonymized structure signals only, from creators who have not opted out.',
  });
}

/** PATCH /api/learning/insights — toggle the signed-in user's trainingDataOptOut. */
export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof body.trainingDataOptOut !== 'boolean') {
    return NextResponse.json({ error: 'trainingDataOptOut must be a boolean' }, { status: 400 });
  }
  await dbConnect();
  const user = await User.findByIdAndUpdate(
    auth.userId,
    { $set: { trainingDataOptOut: body.trainingDataOptOut } },
    { returnDocument: 'after' }
  )
    .select('trainingDataOptOut')
    .lean();
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  return NextResponse.json({ ok: true, trainingDataOptOut: Boolean((user as { trainingDataOptOut?: boolean }).trainingDataOptOut) });
}
