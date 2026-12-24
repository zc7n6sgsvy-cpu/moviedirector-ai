import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { parseVideoAnalysisIR } from '@/lib/editor/types';
import { buildEditQualityReport, type BridgeGapInput, type VoiceCritiqueInput } from '@/lib/editor/quality-report';

const HEADERS = { 'Cache-Control': 'no-store' };

async function guard(req: NextRequest, scope: string) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: HEADERS }) };
  }
  const limited = await rateLimit(scope + ':' + auth.userId + ':' + clientIp(req), 120, 60 * 60 * 1000);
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

async function readJson(req: NextRequest, maxChars: number): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const raw = await req.text().catch(() => '');
  if (raw.length > maxChars) {
    return { ok: false, response: NextResponse.json({ error: 'Request body too large' }, { status: 413, headers: HEADERS }) };
  }
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: HEADERS }) };
  }
}

async function checkProject(userId: string, projectId: unknown): Promise<NextResponse | null> {
  if (projectId === undefined || projectId === null || projectId === '') return null;
  if (typeof projectId !== 'string') return NextResponse.json({ error: 'projectId must be a string' }, { status: 400, headers: HEADERS });
  const { default: dbConnect } = await import('@/lib/mongodb');
  const { verifyProjectAccess } = await import('@/lib/project-auth');
  await dbConnect();
  const access = await verifyProjectAccess(userId, projectId.trim());
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: HEADERS });
  return null;
}

export const runtime = 'nodejs';
export const maxDuration = 30;

const MAX_BODY_CHARS = 2 * 1024 * 1024;

/**
 * POST /api/editor/quality-report — deterministic edit QA report from a JSON analysis.
 * Body: { analysis, bridgeGaps?, voiceCritiques?, targetPacingSec?, projectId? }. No ffmpeg, no paid calls.
 */
export async function POST(req: NextRequest) {
  const g = await guard(req, 'edit-quality-report');
  if (g.response || !g.user) return g.response;

  const parsedBody = await readJson(req, MAX_BODY_CHARS);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;

  const denied = await checkProject(g.user.userId, body.projectId);
  if (denied) return denied;

  const analysis = parseVideoAnalysisIR(body.analysis);
  if (!analysis.ok) return NextResponse.json({ error: analysis.error }, { status: 400, headers: HEADERS });
  if (analysis.value.shots.length > 2000) return NextResponse.json({ error: 'Too many shots (max 2000)' }, { status: 400, headers: HEADERS });

  if (body.bridgeGaps !== undefined && !Array.isArray(body.bridgeGaps)) {
    return NextResponse.json({ error: 'bridgeGaps must be an array' }, { status: 400, headers: HEADERS });
  }
  if (body.voiceCritiques !== undefined && !Array.isArray(body.voiceCritiques)) {
    return NextResponse.json({ error: 'voiceCritiques must be an array' }, { status: 400, headers: HEADERS });
  }
  let targetPacingSec: number | undefined;
  if (body.targetPacingSec !== undefined && body.targetPacingSec !== null) {
    const n = Number(body.targetPacingSec);
    if (!Number.isFinite(n) || n <= 0 || n > 60) return NextResponse.json({ error: 'targetPacingSec must be between 0 and 60' }, { status: 400, headers: HEADERS });
    targetPacingSec = n;
  }

  const report = buildEditQualityReport({
    analysis: analysis.value,
    bridgeGaps: Array.isArray(body.bridgeGaps) ? (body.bridgeGaps.filter((x) => x && typeof x === 'object').slice(0, 500) as BridgeGapInput[]) : undefined,
    voiceCritiques: Array.isArray(body.voiceCritiques) ? (body.voiceCritiques.filter((x) => x && typeof x === 'object').slice(0, 500) as VoiceCritiqueInput[]) : undefined,
    targetPacingSec,
  });
  return NextResponse.json(report, { headers: HEADERS });
}
