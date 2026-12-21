import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { getJwtSecret } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';
import {
  DEMO_RATE_LIMIT,
  DEMO_RATE_WINDOW_MS,
  openDemoDirectorSession,
} from '@/lib/demo-director';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(`demo:${clientIp(request)}`, DEMO_RATE_LIMIT, DEMO_RATE_WINDOW_MS);
    if (!limited.ok) {
      return NextResponse.json(
        { error: 'Too many demo sessions from this network. Try again later.', retryAfterSec: limited.retryAfterSec },
        { status: 429 }
      );
    }

    try {
      getJwtSecret();
    } catch {
      return NextResponse.json(
        { error: 'Server auth is not configured (JWT_SECRET). Add it in Vercel and redeploy.', code: 'JWT_SECRET_MISSING' },
        { status: 503 }
      );
    }

    await dbConnect();
    const session = await openDemoDirectorSession();
    return NextResponse.json(session);
  } catch (err) {
    console.error('Demo auth error:', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json(dbUnavailablePayload('open the demo studio'), { status: 503 });
    }
    return NextResponse.json({ error: 'Could not open the demo studio. Try again in a moment.' }, { status: 500 });
  }
}
