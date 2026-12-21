import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import CharacterBank from '@/models/CharacterBank';
import { sanitizeCharacterBankInput } from '@/lib/identity-banks';
import { serializeDoc } from '@/lib/serialize';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Character not found' }, { status: 404 });
  const body = await req.json();
  try {
    const data = sanitizeCharacterBankInput(body);
    await dbConnect();
    const updated = await CharacterBank.findOneAndUpdate(
      { _id: id, userId: auth.userId },
      { $set: data },
      RETURN_AFTER
    );
    if (!updated) return NextResponse.json({ error: 'Character not found' }, { status: 404 });
    return NextResponse.json(serializeDoc(updated.toObject()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not update character' }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Character not found' }, { status: 404 });
  await dbConnect();
  const result = await CharacterBank.deleteOne({ _id: id, userId: auth.userId });
  if (!result.deletedCount) return NextResponse.json({ error: 'Character not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
