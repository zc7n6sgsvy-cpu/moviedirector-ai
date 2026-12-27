import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/request-json';
import { isDbUnavailable, dbUnavailablePayload } from '@/lib/db-errors';
import { normalizeNewsletterEmail, subscribeNewsletterEmail } from '@/lib/newsletter';

export async function POST(req: NextRequest) {
  const limited = await rateLimit(`newsletter-subscribe:${clientIp(req)}`, 12, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many subscribe attempts from this network. Try again later.' },
      { status: 429 }
    );
  }

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const email = normalizeNewsletterEmail(parsed.data.email);
  if (!email.ok) return NextResponse.json({ error: email.error }, { status: 400 });

  try {
    const result = await subscribeNewsletterEmail(email.email);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    if (result.alreadySubscribed) {
      return NextResponse.json({
        ok: true,
        alreadySubscribed: true,
        message: 'This email is already subscribed.',
      });
    }

    return NextResponse.json({
      ok: true,
      alreadySubscribed: false,
      message: 'You are subscribed. Issues are published on this page.',
      unsubscribePath: result.unsubscribeToken
        ? `/newsletter/unsubscribe?token=${result.unsubscribeToken}`
        : '/newsletter/unsubscribe',
    });
  } catch (err) {
    console.error('Newsletter subscribe error:', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json(dbUnavailablePayload('save this subscription'), { status: 503 });
    }
    return NextResponse.json({ error: 'Could not save this subscription. Try again in a moment.' }, { status: 500 });
  }
}
