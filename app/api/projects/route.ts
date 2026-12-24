import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { assertCanCreateProject, ProjectLimitError } from '@/lib/billing';
import { recordAuthorshipEvents } from '@/lib/authorship-record';

const ALLOWED_CREATE_FIELDS = [
  'title',
  'type',
  'logline',
  'concept',
  'synopsis',
  'style',
  'berserker',
  'shots',
  'characters',
  'script',
  'worldBible',
  'continuity',
  'generationSettings',
  'brandKit',
  'brandFusion',
  'adFormatId',
  'environments',
  'defaultEnvironmentId',
  'isFirstCut',
  'firstCutPath',
  'format',
  'episodes',
  'scenes',
  'seasons',
  'assetRig',
  'commercialBreaks',
  'props',
  'masterRenders',
] as const;

const PROJECT_LIST_MAX = 500;
const PROJECT_SUMMARY_FIELDS = 'title type logline concept style format shots updatedAt createdAt authorshipFingerprint isFirstCut';

export async function GET(request: NextRequest) {
  try {
    const auth = requireAuth(request);
    if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

    await dbConnect();
    // Bound the read: default and hard cap of 500 (the largest plan allows 500 projects).
    // ?limit=N lowers it. ?summary=1 returns lightweight list rows (no nested shots,
    // characters, or scenes) plus shotCount; the default stays the full document
    // because / and /studio read nested shots from this list.
    const params = request.nextUrl.searchParams;
    const rawLimit = Number(params.get('limit'));
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(Math.floor(rawLimit), PROJECT_LIST_MAX) : PROJECT_LIST_MAX;
    const summary = params.get('summary') === '1';
    const query = Project.find({ userId: auth.userId }).sort({ updatedAt: -1 }).limit(limit);
    if (summary) query.select(PROJECT_SUMMARY_FIELDS);
    const projects = await query.lean();
    if (summary) {
      return NextResponse.json(
        projects.map((p) => {
          const doc = serializeDoc(p as unknown as Record<string, unknown>) as Record<string, unknown>;
          const shots = Array.isArray((p as unknown as { shots?: unknown[] }).shots) ? (p as unknown as { shots: unknown[] }).shots : [];
          const { shots: _omitShots, ...light } = doc;
          void _omitShots;
          return { ...light, shotCount: shots.length };
        })
      );
    }
    return NextResponse.json(projects.map((p) => serializeDoc(p as unknown as Record<string, unknown>)));
  } catch (err) {
    console.error('GET /api/projects', err);
    return NextResponse.json({ error: 'Failed to load projects' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = requireAuth(request);
    if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const limited = await rateLimit(
      `project-create:${auth.userId}:${clientIp(request)}`,
      30,
      60 * 60 * 1000
    );
    if (!limited.ok) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    if (!body.title || !body.logline || !body.type) {
      return NextResponse.json(
        { error: 'title, type, and logline are required' },
        { status: 400 }
      );
    }

    await dbConnect();

    const currentCount = await Project.countDocuments({ userId: auth.userId });
    try {
      await assertCanCreateProject(auth.userId, currentCount);
    } catch (err) {
      if (err instanceof ProjectLimitError) {
        return NextResponse.json(
          {
            error: err.message,
            code: err.code,
            max: err.max,
            upgradeHint: 'Upgrade your plan in Billing to create more projects.',
          },
          { status: 403 }
        );
      }
      throw err;
    }

    const data: Record<string, unknown> = {
      userId: new mongoose.Types.ObjectId(auth.userId),
    };
    for (const field of ALLOWED_CREATE_FIELDS) {
      if (field in body && body[field] !== undefined) {
        data[field] = body[field];
      }
    }

    const project = await Project.create(data);
    await recordAuthorshipEvents(project._id.toString(), { userId: auth.userId, username: auth.username }, [
      {
        type: 'project_created',
        summary: `Production opened: ${project.title}`,
        payload: { format: project.format || 'movie', type: project.type },
      },
    ]);
    const refreshed = await Project.findById(project._id);
    const plain = (refreshed || project).toObject();
    return NextResponse.json(serializeDoc(plain));
  } catch (err) {
    console.error('POST /api/projects', err);
    const message = err instanceof Error ? err.message : 'Create project failed';
    if (/JWT_SECRET/i.test(message)) {
      return NextResponse.json(
        { error: 'JWT_SECRET missing. Add it in Vercel and redeploy.', code: 'JWT_SECRET_MISSING' },
        { status: 503 }
      );
    }
    if (/MONGODB|mongo|ServerSelection|whitelist/i.test(message)) {
      return NextResponse.json(
        { error: 'Database unavailable. Check MONGODB_URI and Atlas Network Access.', code: 'DB_ERROR' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: 'Could not save project. Try again.', code: 'CREATE_FAILED' },
      { status: 500 }
    );
  }
}
