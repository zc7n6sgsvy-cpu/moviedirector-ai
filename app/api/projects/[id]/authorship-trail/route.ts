import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { verifyProjectAccess } from '@/lib/project-auth';
import { loadProjectAuthorshipManifest } from '@/lib/authorship-record';
import { isDbUnavailable, dbUnavailablePayload } from '@/lib/db-errors';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  try {
    await dbConnect();
    const access = await verifyProjectAccess(auth.userId, id);
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

    const manifest = await loadProjectAuthorshipManifest(id);
    if (!manifest) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    return NextResponse.json(manifest);
  } catch (err) {
    console.error('GET /api/projects/[id]/authorship-trail', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json(dbUnavailablePayload('export the authorship trail'), { status: 503 });
    }
    return NextResponse.json({ error: 'Could not export the authorship trail' }, { status: 500 });
  }
}
