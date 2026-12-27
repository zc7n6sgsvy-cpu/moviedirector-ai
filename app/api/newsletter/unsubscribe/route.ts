import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/request-json';
import { isDbUnavailable, dbUnavailablePayload } from '@/lib/db-errors';
import {
  normalizeNewsletterEmail,
  normalizeUnsubscribeToken,
  unsubscribeNewsletter,
} from '@/lib/newsletter';

const UNSUBSCRIBED_MESSAGE = 'If that address was on the list, it is now unsubscribed.';

export async function POST(req: NextRequest) {
  const limited = await rateLimit(`newsletter-unsubscribe:${clientIp(req)}`, 20, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many unsubscribe attempts from this network. Try again later.' },
      { status: 429 }
    );
  }

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const tokenRaw = parsed.data.token;
  const emailRaw = parsed.data.email;

  try {
    if (typeof tokenRaw === 'string' && tokenRaw.trim()) {
      const token = normalizeUnsubscribeToken(tokenRaw);
      if (!token.ok) return NextResponse.json({ error: token.error }, { status: 400 });
      const result = await unsubscribeNewsletter({ token: token.token });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true, message: UNSUBSCRIBED_MESSAGE });
    }

    const email = normalizeNewsletterEmail(emailRaw);
    if (!email.ok) return NextResponse.json({ error: email.error }, { status: 400 });

    const result = await unsubscribeNewsletter({ email: email.email });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, message: UNSUBSCRIBED_MESSAGE });
  } catch (err) {
    console.error('Newsletter unsubscribe error:', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json(dbUnavailablePayload('update this subscription'), { status: 503 });
    }
    return NextResponse.json({ error: 'Could not update this subscription. Try again in a moment.' }, { status: 500 });
  }
}
