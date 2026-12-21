import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { isValidObjectId } from '@/lib/ids';
import { loadWatchAuthorshipManifest } from '@/lib/authorship-record';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: 'Film not found' }, { status: 404 });
  }

  try {
    await dbConnect();
    const manifest = await loadWatchAuthorshipManifest(id);
    if (!manifest) return NextResponse.json({ error: 'Published authorship trail not found' }, { status: 404 });
    return NextResponse.json(manifest);
  } catch (err) {
    console.error('GET /api/watch/[id]/authorship-trail', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json({ ...dbUnavailablePayload('open the authorship trail'), id }, { status: 200 });
    }
    return NextResponse.json({ error: 'Could not open the authorship trail' }, { status: 500 });
  }
}
