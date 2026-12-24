import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  LabPlan,
  PRIVATE_LAB_LIMITS_STATUS,
  PRIVATE_LAB_MAX_PLANS_PER_USER,
  PRIVATE_LAB_SEASON_LIMITS,
  PRIVATE_LAB_TIER_NOTE,
  applyLabSeasonEdit,
  exportSeasonTeleplay,
  normalizeLabTier,
  planPrivateLabSeasons,
  serializeLabPlan,
  type LabSeason,
  type LabTier,
} from '@/lib/private-lab';

export const runtime = 'nodejs';
export const maxDuration = 30;

const HEADERS = { 'Cache-Control': 'no-store' };
const MAX_BODY_CHARS = 250_000 * 6 + 4096;

async function guard(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: HEADERS }) };
  }
  const limited = await rateLimit('private-lab:' + auth.userId + ':' + clientIp(req), 120, 60 * 60 * 1000);
  if (!limited.ok) {
    return {
      response: NextResponse.json(
        { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
        { status: 429, headers: { ...HEADERS, 'Retry-After': String(limited.retryAfterSec) } }
      ),
    };
  }
  return { user: { userId: auth.userId, username: auth.username } };
}

async function db() {
  const { default: dbConnect } = await import('@/lib/mongodb');
  await dbConnect();
}

/** Read-only lookup of the caller's stored tier. Never writes billing state. */
async function callerTier(userId: string): Promise<LabTier> {
  const User = (await import('@/models/User')).default;
  const user = await User.findById(userId).select('plan planStatus').lean<{ plan?: string; planStatus?: string } | null>();
  if (!user) return 'free';
  if (user.planStatus && !['active', 'trialing'].includes(user.planStatus)) return 'free';
  return normalizeLabTier(user.plan);
}

async function readJson(req: NextRequest): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const raw = await req.text().catch(() => '');
  if (raw.length > MAX_BODY_CHARS) return { ok: false, response: NextResponse.json({ error: 'Request body too large' }, { status: 413, headers: HEADERS }) };
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: HEADERS }) };
  }
}

function applyLocksForTier(seasons: LabSeason[], tier: LabTier): LabSeason[] {
  const unlocked = PRIVATE_LAB_SEASON_LIMITS[tier];
  return (seasons || []).map((s) => ({
    ...s,
    locked: s.seasonNumber > unlocked,
    previewOnly: s.seasonNumber > unlocked && tier === 'free' && s.seasonNumber === 1,
  }));
}

/**
 * GET /api/lab/seasons — list the caller's saved private lab plans (read-only).
 * With ?planId=...&export=teleplay&season=N returns the owner's season as a teleplay
 * (text/plain, or JSON { teleplay } with ?format=json or Accept: application/json).
 */
export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response || !g.user) return g.response;
  await db();
  const tier = await callerTier(g.user.userId);

  const params = req.nextUrl.searchParams;
  if (params.get('export') !== null || params.get('planId') !== null) {
    if (params.get('export') !== 'teleplay') return NextResponse.json({ error: 'export must be teleplay' }, { status: 400, headers: HEADERS });
    const planId = (params.get('planId') || '').trim();
    if (!mongoose.isValidObjectId(planId)) return NextResponse.json({ error: 'Lab plan not found' }, { status: 404, headers: HEADERS });
    const seasonNumber = Number(params.get('season') ?? '1');
    if (!Number.isInteger(seasonNumber) || seasonNumber < 1) return NextResponse.json({ error: 'season must be a positive integer' }, { status: 400, headers: HEADERS });
    const doc = await LabPlan.findOne({ _id: planId, userId: g.user.userId });
    if (!doc) return NextResponse.json({ error: 'Lab plan not found' }, { status: 404, headers: HEADERS });
    const exported = exportSeasonTeleplay({ title: doc.title, seasons: doc.seasons || [] }, seasonNumber);
    if (!exported.ok) return NextResponse.json({ error: exported.error }, { status: exported.status, headers: HEADERS });
    const wantsJson = params.get('format') === 'json' || (req.headers.get('accept') || '').includes('application/json');
    if (wantsJson) {
      return NextResponse.json({ ok: true, planId, seasonNumber, format: 'teleplay', teleplay: exported.teleplay }, { headers: HEADERS });
    }
    return new NextResponse(exported.teleplay, {
      headers: {
        ...HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="private-lab-season-' + seasonNumber + '.txt"',
      },
    });
  }
  const docs = await LabPlan.find({ userId: g.user.userId }).sort({ updatedAt: -1 }).limit(PRIVATE_LAB_MAX_PLANS_PER_USER);
  return NextResponse.json(
    {
      ok: true,
      plans: docs.map((d) => {
        const s = serializeLabPlan(d);
        return { ...s, seasons: applyLocksForTier(s.seasons, tier) };
      }),
      access: { tier, unlockedSeasonCount: PRIVATE_LAB_SEASON_LIMITS[tier], limits: { ...PRIVATE_LAB_SEASON_LIMITS }, limitsStatus: PRIVATE_LAB_LIMITS_STATUS, tierNote: PRIVATE_LAB_TIER_NOTE },
      visibility: 'private',
    },
    { headers: HEADERS }
  );
}

/**
 * POST /api/lab/seasons — deterministic 1–5 season private lab plan.
 * Body: { script? | premise? | showBible?, title?, requestedSeasons?, episodesPerSeason?, save?, projectId? }
 */
export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response || !g.user) return g.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  let projectId: string | null = null;
  if (body.projectId !== undefined && body.projectId !== null && body.projectId !== '') {
    if (typeof body.projectId !== 'string') return NextResponse.json({ error: 'projectId must be a string' }, { status: 400, headers: HEADERS });
    await db();
    const { verifyProjectAccess } = await import('@/lib/project-auth');
    const access = await verifyProjectAccess(g.user.userId, body.projectId.trim());
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: HEADERS });
    projectId = body.projectId.trim();
  }

  await db();
  const tier = await callerTier(g.user.userId);
  const save = body.save === true;
  const plan = planPrivateLabSeasons({
    script: typeof body.script === 'string' ? body.script : undefined,
    premise: typeof body.premise === 'string' ? body.premise : undefined,
    showBible: typeof body.showBible === 'string' ? body.showBible : undefined,
    title: typeof body.title === 'string' ? body.title : undefined,
    requestedSeasons: body.requestedSeasons,
    episodesPerSeason: body.episodesPerSeason,
    tier,
    savedToLab: save,
  });
  if ('error' in plan) return NextResponse.json({ error: plan.error }, { status: plan.status, headers: HEADERS });

  let saved: ReturnType<typeof serializeLabPlan> | null = null;
  if (save) {
    const count = await LabPlan.countDocuments({ userId: g.user.userId });
    if (count >= PRIVATE_LAB_MAX_PLANS_PER_USER) {
      return NextResponse.json({ error: 'Private Lab plan limit reached (' + PRIVATE_LAB_MAX_PLANS_PER_USER + ')' }, { status: 409, headers: HEADERS });
    }
    const doc = await LabPlan.create({
      userId: g.user.userId,
      projectId: projectId ? new mongoose.Types.ObjectId(projectId) : null,
      title: plan.title,
      requestedSeasons: plan.requestedSeasons,
      episodesPerSeason: plan.episodesPerSeason,
      sourceKind: plan.sourceKind,
      seasons: plan.seasons,
      visibility: 'private',
      status: 'draft',
    });
    saved = serializeLabPlan(doc);
  }

  return NextResponse.json({ ok: true, plan, saved, projectId }, { status: save ? 201 : 200, headers: HEADERS });
}

/**
 * PATCH /api/lab/seasons — owner edits a saved season.
 * Body: { id, seasonNumber, title?, seasonArc?, episodeNumber?, episodeNote?, episodeTitle?, dialogueNote?,
 *         seasonCast?, castNotes?, reorderEpisodes? (permutation of episode numbers) }
 */
export async function PATCH(req: NextRequest) {
  const g = await guard(req);
  if (g.response || !g.user) return g.response;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ error: 'Lab plan not found' }, { status: 404, headers: HEADERS });

  await db();
  const doc = await LabPlan.findOne({ _id: id, userId: g.user.userId });
  if (!doc) return NextResponse.json({ error: 'Lab plan not found' }, { status: 404, headers: HEADERS });

  const edited = applyLabSeasonEdit(doc.seasons || [], body);
  if (!edited.ok) return NextResponse.json({ error: edited.error }, { status: edited.status, headers: HEADERS });
  doc.seasons = edited.seasons;
  doc.markModified('seasons');
  await doc.save();

  const tier = await callerTier(g.user.userId);
  const s = serializeLabPlan(doc);
  return NextResponse.json({ ok: true, plan: { ...s, seasons: applyLocksForTier(s.seasons, tier) } }, { headers: HEADERS });
}
