import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Commercial from '@/models/Commercial';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { clampInt } from '@/lib/input';
import { isValidObjectId } from '@/lib/ids';
import { readJsonObject } from '@/lib/request-json';

function serializeCommercial(doc: object) {
  return serializeDoc(doc);
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    await dbConnect();
    const items = await Commercial.find({ userId: auth.userId }).sort({ updatedAt: -1 }).limit(100);
    return NextResponse.json({ items: items.map((item) => serializeCommercial(item.toObject())) });
  } catch (err) {
    console.error('GET /api/commercials', err);
    if (isDbUnavailable(err)) return NextResponse.json({ items: [], ...dbUnavailablePayload('load commercials') }, { status: 200 });
    return NextResponse.json({ error: 'Failed to load commercials' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const sponsorName = typeof body.sponsorName === 'string' ? body.sponsorName.trim() : '';
  const videoUrl = sanitizeHttpsUrl(body.videoUrl, 2000);
  if (!title || !sponsorName || !videoUrl) {
    return NextResponse.json({ error: 'title, sponsorName, and an https videoUrl are required' }, { status: 400 });
  }

  const ctaUrl = body.ctaUrl ? sanitizeHttpsUrl(body.ctaUrl, 400) : undefined;
  if (body.ctaUrl && !ctaUrl) {
    return NextResponse.json({ error: 'ctaUrl must be a public https URL' }, { status: 400 });
  }
  const posterUrl = body.posterUrl ? sanitizeHttpsUrl(body.posterUrl, 2000) : undefined;
  if (body.posterUrl && !posterUrl) {
    return NextResponse.json({ error: 'posterUrl must be a public https URL' }, { status: 400 });
  }

  let projectId: string | undefined;
  if (typeof body.projectId === 'string' && body.projectId) {
    if (!isValidObjectId(body.projectId)) {
      return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
    }
    projectId = body.projectId;
  }

  try {
    await dbConnect();
    if (projectId) {
      const owned = await Project.findOne({ _id: projectId, userId: auth.userId }).select('_id');
      if (!owned) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
    const item = await Commercial.create({
      userId: auth.userId,
      title: title.slice(0, 120),
      sponsorName: sponsorName.slice(0, 80),
      tagline: typeof body.tagline === 'string' ? body.tagline.slice(0, 160) : undefined,
      ctaUrl,
      durationSec: clampInt(body.durationSec, 1, 180, 15),
      videoUrl,
      posterUrl,
      source: body.source === 'upload' || body.source === 'generated' ? body.source : 'url',
      projectId,
    });
    return NextResponse.json(serializeCommercial(item.toObject()));
  } catch (err) {
    console.error('POST /api/commercials', err);
    if (isDbUnavailable(err)) return NextResponse.json(dbUnavailablePayload('save commercial'), { status: 503 });
    return NextResponse.json({ error: 'Could not save commercial' }, { status: 500 });
  }
}
