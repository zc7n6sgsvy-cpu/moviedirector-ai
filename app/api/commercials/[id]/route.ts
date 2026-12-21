import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Commercial from '@/models/Commercial';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const body = await req.json();
  await dbConnect();
  const updates: Record<string, unknown> = {};
  for (const field of ['title', 'sponsorName', 'tagline', 'ctaUrl', 'durationSec', 'videoUrl', 'posterUrl'] as const) {
    if (field in body) updates[field] = body[field];
  }
  const item = await Commercial.findOneAndUpdate({ _id: id, userId: auth.userId }, { $set: updates }, { new: true });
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
