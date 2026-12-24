import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { normalizeUniverseTier, type UniverseTier } from '@/lib/universe';

export const UNIVERSE_HEADERS = { 'Cache-Control': 'no-store' };
export const UNIVERSE_MAX_BODY_CHARS = 250_000 * 6 + 16_384;

export async function universeGuard(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: UNIVERSE_HEADERS }) };
  }
  const limited = await rateLimit('universe:' + auth.userId + ':' + clientIp(req), 120, 60 * 60 * 1000);
  if (!limited.ok) {
    return {
      response: NextResponse.json(
        { error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec },
        { status: 429, headers: { ...UNIVERSE_HEADERS, 'Retry-After': String(limited.retryAfterSec) } }
      ),
    };
  }
  return { user: { userId: auth.userId, username: auth.username } };
}

export async function universeDb() {
  const { default: dbConnect } = await import('@/lib/mongodb');
  await dbConnect();
}

/** Read-only lookup of the caller's stored tier. Never writes billing state. */
export async function universeCallerTier(userId: string): Promise<UniverseTier> {
  const User = (await import('@/models/User')).default;
  const user = await User.findById(userId).select('plan planStatus').lean<{ plan?: string; planStatus?: string } | null>();
  if (!user) return 'free';
  if (user.planStatus && !['active', 'trialing'].includes(user.planStatus)) return 'free';
  return normalizeUniverseTier(user.plan);
}

export async function readUniverseJson(req: NextRequest): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const raw = await req.text().catch(() => '');
  if (raw.length > UNIVERSE_MAX_BODY_CHARS) return { ok: false, response: NextResponse.json({ error: 'Request body too large' }, { status: 413, headers: UNIVERSE_HEADERS }) };
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: UNIVERSE_HEADERS }) };
  }
}

export function isOid(id: string): boolean {
  return mongoose.isValidObjectId(id);
}
