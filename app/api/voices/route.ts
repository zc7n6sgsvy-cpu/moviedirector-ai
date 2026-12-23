import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { isValidObjectId } from '@/lib/ids';
import VoiceProfile from '@/models/VoiceProfile';
import {
  MAX_LIBRARY_VOICES_PER_USER,
  VoiceValidationError,
  providerStatuses,
  serializeVoice,
  validateVoiceInput,
  xaiPresetLibrary,
} from '@/lib/voice-library';

export const dynamic = 'force-dynamic';

async function guard(req: NextRequest, write: boolean) {
  const auth = requireAuth(req);
  if ('error' in auth) return { error: NextResponse.json({ error: auth.error }, { status: auth.status }) };
  const limited = await rateLimit(
    `voices:${write ? 'w' : 'r'}:${auth.userId}:${clientIp(req)}`,
    write ? 60 : 240,
    60 * 60 * 1000
  );
  if (!limited.ok) {
    return {
      error: NextResponse.json(
        { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
        { status: 429 }
      ),
    };
  }
  await dbConnect();
  return { userId: auth.userId };
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** GET — the user's saved library + built-in xAI presets + provider readiness. */
export async function GET(req: NextRequest) {
  const g = await guard(req, false);
  if ('error' in g) return g.error;
  const docs = await VoiceProfile.find({ userId: g.userId }).sort({ updatedAt: -1 }).limit(MAX_LIBRARY_VOICES_PER_USER).lean();
  return NextResponse.json({
    voices: docs.map((d) => serializeVoice(d as unknown as Record<string, unknown>)),
    presets: xaiPresetLibrary(),
    providers: providerStatuses(),
  });
}

/** POST — save a custom voice into the caller's library. */
export async function POST(req: NextRequest) {
  const g = await guard(req, true);
  if ('error' in g) return g.error;
  const body = await readBody(req);
  let input;
  try {
    input = validateVoiceInput(body);
  } catch (err) {
    if (err instanceof VoiceValidationError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const count = await VoiceProfile.countDocuments({ userId: g.userId });
  if (count >= MAX_LIBRARY_VOICES_PER_USER) {
    return NextResponse.json({ error: `Voice library limit reached (${MAX_LIBRARY_VOICES_PER_USER})` }, { status: 400 });
  }
  if (input.isDefault && (input.characterId || input.characterName)) {
    await clearOtherDefaults(g.userId, input.characterId, input.characterName);
  }
  const doc = await VoiceProfile.create({ ...input, userId: g.userId });
  return NextResponse.json({ voice: serializeVoice(doc.toObject() as unknown as Record<string, unknown>) }, { status: 201 });
}

/** PATCH — update one saved voice owned by the caller. Body: { id, ...fields } */
export async function PATCH(req: NextRequest) {
  const g = await guard(req, true);
  if ('error' in g) return g.error;
  const body = await readBody(req);
  const id = typeof body.id === 'string' ? body.id : '';
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Valid voice id required' }, { status: 400 });
  let input;
  try {
    input = validateVoiceInput(body, { partial: true });
  } catch (err) {
    if (err instanceof VoiceValidationError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const existing = await VoiceProfile.findOne({ _id: id, userId: g.userId });
  if (!existing) return NextResponse.json({ error: 'Voice not found' }, { status: 404 });
  if (input.isDefault) {
    await clearOtherDefaults(
      g.userId,
      input.characterId ?? existing.characterId,
      input.characterName ?? existing.characterName,
      id
    );
  }
  Object.assign(existing, input);
  await existing.save();
  return NextResponse.json({ voice: serializeVoice(existing.toObject() as unknown as Record<string, unknown>) });
}

/** DELETE — remove one saved voice owned by the caller. ?id= or body { id } */
export async function DELETE(req: NextRequest) {
  const g = await guard(req, true);
  if ('error' in g) return g.error;
  let id = req.nextUrl.searchParams.get('id') || '';
  if (!id) {
    const body = await readBody(req);
    id = typeof body.id === 'string' ? body.id : '';
  }
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Valid voice id required' }, { status: 400 });
  const res = await VoiceProfile.deleteOne({ _id: id, userId: g.userId });
  if (!res.deletedCount) return NextResponse.json({ error: 'Voice not found' }, { status: 404 });
  return NextResponse.json({ deleted: true, id });
}

async function clearOtherDefaults(userId: string, characterId?: string, characterName?: string, exceptId?: string) {
  const or: Record<string, unknown>[] = [];
  if (characterId) or.push({ characterId });
  if (characterName) or.push({ characterName });
  if (!or.length) return;
  const filter: Record<string, unknown> = { userId, isDefault: true, $or: or };
  if (exceptId) filter._id = { $ne: exceptId };
  await VoiceProfile.updateMany(filter, { $set: { isDefault: false } });
}
