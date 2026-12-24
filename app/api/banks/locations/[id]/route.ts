import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import LocationBank from '@/models/LocationBank';
import { sanitizeLocationBankInput } from '@/lib/identity-banks';
import { serializeDoc } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { readJsonObject } from '@/lib/request-json';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 });
  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const data = sanitizeLocationBankInput(parsed.data);
    await dbConnect();
    const updated = await LocationBank.findOneAndUpdate(
      { _id: id, userId: auth.userId },
      { $set: data },
      RETURN_AFTER
    );
    if (!updated) return NextResponse.json({ error: 'Location not found' }, { status: 404 });
    return NextResponse.json(serializeDoc(updated.toObject()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not update location' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Location not found' }, { status: 404 });
  await dbConnect();
  const result = await LocationBank.deleteOne({ _id: id, userId: auth.userId });
  if (!result.deletedCount) return NextResponse.json({ error: 'Location not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
