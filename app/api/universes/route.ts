import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import {
  Universe,
  UNIVERSE_LIMITS,
  UNIVERSE_LIMITS_STATUS,
  UNIVERSE_TIER_NOTE,
  createUniverseFromInput,
  maybeBuildTrainingEvent,
  serializeUniverse,
  universeSummary,
  type ProjectSnapshot,
} from '@/lib/universe';
import { isOid, readUniverseJson, universeCallerTier, universeDb, universeGuard, UNIVERSE_HEADERS as HEADERS } from '@/lib/universe-api';

export const runtime = 'nodejs';
export const maxDuration = 30;

function access(tier: keyof typeof UNIVERSE_LIMITS) {
  return {
    tier,
    limits: JSON.parse(JSON.stringify(UNIVERSE_LIMITS)),
    limitsStatus: UNIVERSE_LIMITS_STATUS,
    tierNote: UNIVERSE_TIER_NOTE,
    nativeStudioAvailable: true,
    outsideAiRequired: false,
  };
}

/** GET /api/universes — list the caller's private universes. */
export async function GET(req: NextRequest) {
  const g = await universeGuard(req);
  if (g.response || !g.user) return g.response;
  await universeDb();
  const tier = await universeCallerTier(g.user.userId);
  const docs = await Universe.find({ userId: g.user.userId }).sort({ updatedAt: -1 }).limit(200);
  return NextResponse.json(
    { ok: true, universes: docs.map((d) => universeSummary(serializeUniverse(d))), access: access(tier), visibility: 'private' },
    { headers: HEADERS }
  );
}

/**
 * POST /api/universes — create a private universe from a script, premise, freeform description,
 * or an existing project. Body: { title?, sourceType?, sourceText?, projectId? }
 * Enforces proposed UNIVERSE_LIMITS from the stored user plan (read-only). Dry run, zero spend.
 */
export async function POST(req: NextRequest) {
  const g = await universeGuard(req);
  if (g.response || !g.user) return g.response;
  const parsed = await readUniverseJson(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  await universeDb();
  let projectId: string | null = null;
  let snapshot: ProjectSnapshot | undefined;
  if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
    if (typeof body.projectId !== 'string' || !isOid(body.projectId.trim())) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404, headers: HEADERS });
    }
    const { verifyProjectAccess } = await import('@/lib/project-auth');
    const pa = await verifyProjectAccess(g.user.userId, body.projectId.trim());
    if (!pa.ok) return NextResponse.json({ error: pa.status === 400 ? 'Project not found' : pa.error }, { status: 404, headers: HEADERS });
    projectId = body.projectId.trim();
    const p = pa.project as unknown as Record<string, unknown>;
    snapshot = {
      title: typeof p.title === 'string' ? p.title : undefined,
      script: typeof p.script === 'string' ? p.script : undefined,
      logline: typeof p.logline === 'string' ? p.logline : undefined,
      concept: typeof p.concept === 'string' ? p.concept : undefined,
      synopsis: typeof p.synopsis === 'string' ? p.synopsis : undefined,
      characters: Array.isArray(p.characters) ? p.characters : [],
      environments: Array.isArray(p.environments) ? p.environments : [],
      props: Array.isArray(p.props) ? p.props : [],
    };
  }

  const tier = await universeCallerTier(g.user.userId);
  const limits = UNIVERSE_LIMITS[tier];
  const count = await Universe.countDocuments({ userId: g.user.userId });
  if (count >= limits.maxUniverses) {
    return NextResponse.json(
      { error: 'Universe limit reached (' + limits.maxUniverses + ') for the ' + tier + ' tier', access: access(tier) },
      { status: 403, headers: HEADERS }
    );
  }

  const sourceType = body.sourceType === undefined && projectId ? 'project' : body.sourceType;
  const created = createUniverseFromInput({
    title: body.title,
    sourceType,
    sourceText: body.sourceText ?? body.script ?? body.premise ?? body.description,
    projectSnapshot: snapshot,
    projectId,
    maxAssets: limits.maxAssets,
  });
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: created.status, headers: HEADERS });
  const u = created.universe;
  const doc = await Universe.create({
    userId: new mongoose.Types.ObjectId(g.user.userId),
    projectId: projectId ? new mongoose.Types.ObjectId(projectId) : null,
    title: u.title,
    sourceType: u.sourceType,
    sourceText: u.sourceText,
    assets: u.assets,
    allowTrainingLog: false,
    visibility: 'private',
    status: 'draft',
  });
  const saved = serializeUniverse(doc);
  return NextResponse.json(
    {
      ok: true,
      universe: saved,
      summary: universeSummary(saved),
      access: access(tier),
      trainingEvent: maybeBuildTrainingEvent(saved, 'create', { userId: g.user.userId }),
      dispatched: false,
      dryRun: true,
      creditsCharged: 0,
    },
    { status: 201, headers: HEADERS }
  );
}
