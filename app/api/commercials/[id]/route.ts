import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Commercial from '@/models/Commercial';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';
import { readJsonObject } from '@/lib/request-json';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { clampInt } from '@/lib/input';
import { RETURN_AFTER } from '@/lib/mongo-options';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  const updates: Record<string, unknown> = {};
  if ('title' in body) {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return NextResponse.json({ error: 'title must be a non-empty string' }, { status: 400 });
    }
    updates.title = body.title.trim().slice(0, 120);
  }
  if ('sponsorName' in body) {
    if (typeof body.sponsorName !== 'string' || !body.sponsorName.trim()) {
      return NextResponse.json({ error: 'sponsorName must be a non-empty string' }, { status: 400 });
    }
    updates.sponsorName = body.sponsorName.trim().slice(0, 80);
  }
  if ('tagline' in body) {
    updates.tagline = typeof body.tagline === 'string' ? body.tagline.trim().slice(0, 160) : '';
  }
  if ('ctaUrl' in body) {
    if (body.ctaUrl == null || body.ctaUrl === '') {
      updates.ctaUrl = '';
    } else {
      const ctaUrl = sanitizeHttpsUrl(body.ctaUrl, 400);
      if (!ctaUrl) return NextResponse.json({ error: 'ctaUrl must be a public https URL' }, { status: 400 });
      updates.ctaUrl = ctaUrl;
    }
  }
  if ('durationSec' in body) {
    updates.durationSec = clampInt(body.durationSec, 1, 180, 15);
  }
  if ('videoUrl' in body) {
    const videoUrl = sanitizeHttpsUrl(body.videoUrl, 2000);
    if (!videoUrl) return NextResponse.json({ error: 'videoUrl must be a public https URL' }, { status: 400 });
    updates.videoUrl = videoUrl;
  }
  if ('posterUrl' in body) {
    if (body.posterUrl == null || body.posterUrl === '') {
      updates.posterUrl = '';
    } else {
      const posterUrl = sanitizeHttpsUrl(body.posterUrl, 2000);
      if (!posterUrl) return NextResponse.json({ error: 'posterUrl must be a public https URL' }, { status: 400 });
      updates.posterUrl = posterUrl;
    }
  }

  await dbConnect();
  const item = await Commercial.findOneAndUpdate(
    { _id: id, userId: auth.userId },
    { $set: updates },
    RETURN_AFTER
  );
  if (!item) return NextResponse.json({ error: 'Commercial not found' }, { status: 404 });
  return NextResponse.json(serializeDoc(item.toObject()));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  await dbConnect();
  const result = await Commercial.deleteOne({ _id: id, userId: auth.userId });
  if (!result.deletedCount) return NextResponse.json({ error: 'Commercial not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
