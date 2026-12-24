import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  readUploadedScriptFile,
  runScriptIntake,
  SCRIPT_INTAKE_MAX_CHARS,
  SCRIPT_UPLOAD_MAX_BYTES,
} from '@/lib/script-intake';
import { normalizeLabTier, type LabTier } from '@/lib/private-lab';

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

/** Read-only lookup of the caller's stored tier (same rule as /api/lab/seasons and MCP). Never writes billing state. */
export async function storedLabTier(userId: string): Promise<LabTier> {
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

export const runtime = 'nodejs';
export const maxDuration = 30;

/**
 * POST /api/script/intake — deterministic Script Intake Agent
 * (enhance | finish | produce_package | expand_to_seasons). Dry run only.
 * Accepts a JSON body, text/plain, or multipart/form-data with a .txt/.md/.fountain/.pdf file.
 */
export async function POST(req: NextRequest) {
  const g = await guard(req, 'script-intake');
  if (g.response || !g.user) return g.response;

  const contentType = req.headers.get('content-type') || '';
  let body: Record<string, unknown>;
  let upload: { fileName: string; kind: string } | null = null;
  if (contentType.includes('multipart/form-data')) {
    const declared = Number(req.headers.get('content-length') || 0);
    if (declared > SCRIPT_UPLOAD_MAX_BYTES + 64 * 1024) {
      return NextResponse.json({ error: 'Uploaded script is too large (max 5 MB).' }, { status: 413, headers: HEADERS });
    }
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: 'Invalid form body' }, { status: 400, headers: HEADERS });
    const file = form.get('file');
    let script = typeof form.get('script') === 'string' ? String(form.get('script')) : '';
    if (file && typeof file === 'object' && 'arrayBuffer' in file) {
      const read = await readUploadedScriptFile(file as File);
      if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status, headers: HEADERS });
      script = read.text;
      upload = { fileName: read.fileName, kind: read.kind };
    }
    body = {
      script,
      mode: form.get('mode') ?? undefined,
      projectId: form.get('projectId') ?? undefined,
      seasonCount: form.get('seasonCount') ?? undefined,
      episodesPerSeason: form.get('episodesPerSeason') ?? undefined,
    };
  } else if (contentType.startsWith('text/')) {
    body = {
      script: await req.text().catch(() => ''),
      mode: req.nextUrl.searchParams.get('mode') ?? undefined,
      seasonCount: req.nextUrl.searchParams.get('seasonCount') ?? undefined,
    };
  } else {
    const parsed = await readJson(req, SCRIPT_INTAKE_MAX_CHARS * 6 + 4096);
    if (!parsed.ok) return parsed.response;
    body = parsed.body;
  }

  const denied = await checkProject(g.user.userId, body.projectId);
  if (denied) return denied;

  const tier = body.mode === 'expand_to_seasons' ? await storedLabTier(g.user.userId) : undefined;
  const result = runScriptIntake({
    script: body.script,
    mode: body.mode,
    seasonCount: body.seasonCount,
    episodesPerSeason: body.episodesPerSeason,
    tier,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: HEADERS });
  return NextResponse.json(
    { ...result, projectId: typeof body.projectId === 'string' && body.projectId ? body.projectId : null, ...(upload ? { upload } : {}) },
    { headers: HEADERS }
  );
}
