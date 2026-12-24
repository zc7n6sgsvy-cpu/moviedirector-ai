import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import {
  Universe,
  UNIVERSE_LIMITS,
  UNIVERSE_LIMITS_STATUS,
  addUniverseAsset,
  buildUniverseEpisodePackage,
  exportUniverseBible,
  ingestIntoUniverse,
  lockUniverseAsset,
  maybeBuildTrainingEvent,
  promoteClipToAssetReference,
  resolveUniverseReferences,
  serializeUniverse,
  universePackageToLabPlan,
  updateUniverseAsset,
  type ProjectSnapshot,
  type UniverseData,
} from '@/lib/universe';
import { LabPlan, PRIVATE_LAB_MAX_PLANS_PER_USER, serializeLabPlan } from '@/lib/private-lab';
import { isOid, readUniverseJson, universeCallerTier, universeDb, universeGuard, UNIVERSE_HEADERS as HEADERS } from '@/lib/universe-api';

export const runtime = 'nodejs';
export const maxDuration = 30;

type Ctx = { params: Promise<{ id: string }> };

const ACTIONS = ['add_asset', 'update_asset', 'set_lock', 'promote_clip', 'ingest', 'set_consent', 'produce_package', 'save_to_lab'] as const;

async function ownedUniverse(userId: string, id: string) {
  if (!isOid(id)) return null;
  return Universe.findOne({ _id: id, userId });
}

/**
 * GET /api/universes/[id] — owner's universe.
 * ?export=bible&format=json|markdown returns the bible export.
 * ?resolve=refs returns the canonical locked reference bundle.
 */
export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await universeGuard(req);
  if (g.response || !g.user) return g.response;
  const { id } = await ctx.params;
  await universeDb();
  const doc = await ownedUniverse(g.user.userId, String(id || ''));
  if (!doc) return NextResponse.json({ error: 'Universe not found' }, { status: 404, headers: HEADERS });
  const u = serializeUniverse(doc);
  const params = req.nextUrl.searchParams;

  if (params.get('export') !== null) {
    if (params.get('export') !== 'bible') return NextResponse.json({ error: 'export must be bible' }, { status: 400, headers: HEADERS });
    const format = params.get('format') || ((req.headers.get('accept') || '').includes('text/markdown') ? 'markdown' : 'json');
    const out = exportUniverseBible(u, format as 'json' | 'markdown');
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status, headers: HEADERS });
    if (out.format === 'markdown') {
      return new NextResponse(out.content, {
        headers: { ...HEADERS, 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': 'attachment; filename="universe-bible.md"' },
      });
    }
    return NextResponse.json({ ok: true, universeId: u.id, format: 'json', bible: out.bible }, { headers: HEADERS });
  }
  if (params.get('resolve') !== null) {
    if (params.get('resolve') !== 'refs') return NextResponse.json({ error: 'resolve must be refs' }, { status: 400, headers: HEADERS });
    return NextResponse.json({ ok: true, universeId: u.id, references: resolveUniverseReferences(u), dispatched: false, creditsCharged: 0 }, { headers: HEADERS });
  }
  return NextResponse.json({ ok: true, universe: u, references: resolveUniverseReferences(u) }, { headers: HEADERS });
}

/**
 * PATCH /api/universes/[id] — owner actions:
 * { action: add_asset | update_asset | set_lock | promote_clip | ingest | set_consent | produce_package | save_to_lab, ... }
 * All actions are zero live spend and make no billing changes.
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = await universeGuard(req);
  if (g.response || !g.user) return g.response;
  const { id } = await ctx.params;
  const parsed = await readUniverseJson(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const action = typeof body.action === 'string' ? body.action : '';
  if (!(ACTIONS as readonly string[]).includes(action)) {
    return NextResponse.json({ error: 'action must be one of: ' + ACTIONS.join(', ') }, { status: 400, headers: HEADERS });
  }

  await universeDb();
  const doc = await ownedUniverse(g.user.userId, String(id || ''));
  if (!doc) return NextResponse.json({ error: 'Universe not found' }, { status: 404, headers: HEADERS });
  const current: UniverseData = serializeUniverse(doc);
  const tier = await universeCallerTier(g.user.userId);
  const maxAssets = UNIVERSE_LIMITS[tier].maxAssets;

  let next: UniverseData = current;
  let extra: Record<string, unknown> = {};
  let persist = true;

  switch (action) {
    case 'add_asset': {
      const input = body.asset && typeof body.asset === 'object' && !Array.isArray(body.asset) ? (body.asset as Record<string, unknown>) : body;
      const r = addUniverseAsset(current, input, { maxAssets });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      next = r.universe;
      extra = { asset: r.asset };
      break;
    }
    case 'update_asset': {
      const patch = body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch) ? (body.patch as Record<string, unknown>) : body;
      const r = updateUniverseAsset(current, body.assetId, patch, { intentionalOverride: body.intentionalOverride === true });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      next = r.universe;
      extra = { asset: r.asset };
      break;
    }
    case 'set_lock': {
      const r = lockUniverseAsset(current, body.assetId, body.locked === undefined ? true : body.locked);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      next = r.universe;
      extra = { asset: r.asset };
      break;
    }
    case 'promote_clip': {
      const r = promoteClipToAssetReference(current, { assetId: body.assetId, url: body.url, clipId: body.clipId, note: body.note });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      next = r.universe;
      extra = { asset: r.asset, clip: r.clip };
      break;
    }
    case 'ingest': {
      let snapshot: ProjectSnapshot | undefined;
      if (typeof body.projectId === 'string' && body.projectId.trim()) {
        if (!isOid(body.projectId.trim())) return NextResponse.json({ error: 'Project not found' }, { status: 404, headers: HEADERS });
        const { verifyProjectAccess } = await import('@/lib/project-auth');
        const pa = await verifyProjectAccess(g.user.userId, body.projectId.trim());
        if (!pa.ok) return NextResponse.json({ error: 'Project not found' }, { status: 404, headers: HEADERS });
        const p = pa.project as unknown as Record<string, unknown>;
        snapshot = {
          characters: Array.isArray(p.characters) ? p.characters : [],
          environments: Array.isArray(p.environments) ? p.environments : [],
          props: Array.isArray(p.props) ? p.props : [],
        };
      }
      const r = ingestIntoUniverse(current, { sourceText: body.sourceText ?? body.script, sourceType: body.sourceType, projectSnapshot: snapshot, maxAssets });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      next = r.universe;
      extra = { diff: r.diff };
      break;
    }
    case 'set_consent': {
      if (typeof body.allowTrainingLog !== 'boolean') return NextResponse.json({ error: 'allowTrainingLog must be a boolean' }, { status: 400, headers: HEADERS });
      next = { ...current, allowTrainingLog: body.allowTrainingLog };
      break;
    }
    case 'produce_package': {
      const r = buildUniverseEpisodePackage(current, { script: body.script, title: body.title, episodeTitle: body.episodeTitle });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: HEADERS });
      persist = false;
      extra = { package: r.package };
      break;
    }
    case 'save_to_lab': {
      const built = buildUniverseEpisodePackage(current, { script: body.script, title: body.title, episodeTitle: body.episodeTitle });
      if (!built.ok) return NextResponse.json({ error: built.error }, { status: built.status, headers: HEADERS });
      const lab = universePackageToLabPlan(built.package, tier);
      if (!lab.ok) return NextResponse.json({ error: lab.error }, { status: lab.status, headers: HEADERS });
      const count = await LabPlan.countDocuments({ userId: g.user.userId });
      if (count >= PRIVATE_LAB_MAX_PLANS_PER_USER) {
        return NextResponse.json({ error: 'Private Lab plan limit reached (' + PRIVATE_LAB_MAX_PLANS_PER_USER + ')' }, { status: 409, headers: HEADERS });
      }
      const plan = lab.plan;
      const labDoc = await LabPlan.create({
        userId: new mongoose.Types.ObjectId(g.user.userId),
        projectId: current.projectId && isOid(current.projectId) ? new mongoose.Types.ObjectId(current.projectId) : null,
        title: plan.title,
        requestedSeasons: plan.requestedSeasons,
        episodesPerSeason: plan.episodesPerSeason,
        sourceKind: plan.sourceKind,
        seasons: plan.seasons,
        visibility: 'private',
        status: 'draft',
      });
      persist = false;
      extra = { package: built.package, labPlan: serializeLabPlan(labDoc), labLimitsStatus: UNIVERSE_LIMITS_STATUS };
      break;
    }
  }

  if (persist) {
    doc.assets = next.assets;
    doc.sourceText = next.sourceText;
    doc.allowTrainingLog = next.allowTrainingLog === true;
    doc.markModified('assets');
    await doc.save();
  }
  const saved = serializeUniverse(doc);
  return NextResponse.json(
    {
      ok: true,
      action,
      universe: saved,
      ...extra,
      references: resolveUniverseReferences(saved),
      trainingEvent: maybeBuildTrainingEvent(saved, action, { userId: g.user.userId, input: { action }, output: extra.diff ?? extra.asset ?? null }),
      dispatched: false,
      dryRun: true,
      creditsCharged: 0,
    },
    { headers: HEADERS }
  );
}
