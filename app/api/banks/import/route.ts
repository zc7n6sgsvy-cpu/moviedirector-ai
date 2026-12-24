import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import User from '@/models/User';
import CharacterBank from '@/models/CharacterBank';
import LocationBank from '@/models/LocationBank';
import PropBank from '@/models/PropBank';
import { characterPackToBank, environmentPackToBank, sanitizePropBankInput } from '@/lib/identity-banks';
import { serializeDoc } from '@/lib/serialize';
import { RETURN_AFTER } from '@/lib/mongo-options';
import { readJsonObject } from '@/lib/request-json';

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data as { characters?: unknown[]; environments?: unknown[]; props?: unknown[] };

  await dbConnect();
  const user = await User.findById(auth.userId);
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  if (user.banksImportedAt) {
    const [characters, locations, props] = await Promise.all([
      CharacterBank.find({ userId: auth.userId }),
      LocationBank.find({ userId: auth.userId }),
      PropBank.find({ userId: auth.userId }),
    ]);
    return NextResponse.json({
      imported: false,
      alreadyImported: true,
      characters: characters.map((row) => serializeDoc(row.toObject())),
      locations: locations.map((row) => serializeDoc(row.toObject())),
      props: props.map((row) => serializeDoc(row.toObject())),
    });
  }

  const characterPacks = Array.isArray(body.characters) ? body.characters.slice(0, 100) : [];
  const environmentPacks = Array.isArray(body.environments) ? body.environments.slice(0, 100) : [];
  const propPacks = Array.isArray(body.props) ? body.props.slice(0, 100) : [];

  for (const pack of characterPacks) {
    if (!pack || typeof pack !== 'object') continue;
    const data = characterPackToBank(pack as never);
    if (data.plates.some((plate) => !plate.imageUrl.startsWith('https://'))) continue;
    const exists = data.sourcePackId
      ? await CharacterBank.findOne({ userId: auth.userId, sourcePackId: data.sourcePackId })
      : null;
    if (!exists) await CharacterBank.create({ ...data, userId: auth.userId });
  }

  for (const pack of environmentPacks) {
    if (!pack || typeof pack !== 'object') continue;
    const data = environmentPackToBank(pack as never);
    if (data.establishingUrl && !data.establishingUrl.startsWith('https://')) continue;
    const exists = data.sourcePackId
      ? await LocationBank.findOne({ userId: auth.userId, sourcePackId: data.sourcePackId })
      : null;
    if (!exists) await LocationBank.create({ ...data, userId: auth.userId });
  }

  for (const pack of propPacks) {
    if (!pack || typeof pack !== 'object') continue;
    try {
      const data = sanitizePropBankInput(pack as Record<string, unknown>);
      await PropBank.create({ ...data, userId: auth.userId });
    } catch {
      /* skip invalid local rows */
    }
  }

  await User.findByIdAndUpdate(auth.userId, { $set: { banksImportedAt: new Date() } }, RETURN_AFTER);

  const [characters, locations, props] = await Promise.all([
    CharacterBank.find({ userId: auth.userId }),
    LocationBank.find({ userId: auth.userId }),
    PropBank.find({ userId: auth.userId }),
  ]);

  return NextResponse.json({
    imported: true,
    characters: characters.map((row) => serializeDoc(row.toObject())),
    locations: locations.map((row) => serializeDoc(row.toObject())),
    props: props.map((row) => serializeDoc(row.toObject())),
  });
}
