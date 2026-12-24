import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import PropBank from '@/models/PropBank';
import { sanitizePropBankInput } from '@/lib/identity-banks';
import { serializeDoc } from '@/lib/serialize';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/request-json';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  await dbConnect();
  const rows = await PropBank.find({ userId: auth.userId }).sort({ updatedAt: -1 });
  return NextResponse.json({ items: rows.map((row) => serializeDoc(row.toObject())) });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const limited = await rateLimit(`banks-prop:${auth.userId}:${clientIp(req)}`, 60, 60 * 60 * 1000);
  if (!limited.ok) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  try {
    const data = sanitizePropBankInput(body);
    await dbConnect();
    const created = await PropBank.create({ ...data, userId: auth.userId });
    return NextResponse.json(serializeDoc(created.toObject()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not save prop' }, { status: 400 });
  }
}
