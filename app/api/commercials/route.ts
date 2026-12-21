import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Commercial from '@/models/Commercial';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';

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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = String(body.title || '').trim();
  const sponsorName = String(body.sponsorName || '').trim();
  const videoUrl = String(body.videoUrl || '').trim();
  if (!title || !sponsorName || !videoUrl) {
    return NextResponse.json({ error: 'title, sponsorName, and videoUrl are required' }, { status: 400 });
  }
  if (!/^https?:\/\//i.test(videoUrl)) {
    return NextResponse.json({ error: 'videoUrl must be a public http(s) URL' }, { status: 400 });
  }

  try {
    await dbConnect();
    const item = await Commercial.create({
      userId: auth.userId,
      title: title.slice(0, 120),
      sponsorName: sponsorName.slice(0, 80),
      tagline: body.tagline ? String(body.tagline).slice(0, 160) : undefined,
      ctaUrl: body.ctaUrl ? String(body.ctaUrl).slice(0, 400) : undefined,
      durationSec: Math.min(180, Math.max(1, Number(body.durationSec) || 15)),
      videoUrl,
      posterUrl: body.posterUrl ? String(body.posterUrl) : undefined,
      source: body.source === 'upload' || body.source === 'generated' ? body.source : 'url',
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
    });
    return NextResponse.json(serializeCommercial(item.toObject()));
  } catch (err) {
    console.error('POST /api/commercials', err);
    if (isDbUnavailable(err)) return NextResponse.json(dbUnavailablePayload('save commercial'), { status: 503 });
    return NextResponse.json({ error: 'Could not save commercial' }, { status: 500 });
  }
}
