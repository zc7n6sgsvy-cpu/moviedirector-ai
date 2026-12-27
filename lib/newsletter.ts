import crypto from 'crypto';
import dbConnect from '@/lib/mongodb';
import NewsletterSubscriber from '@/models/NewsletterSubscriber';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_RE = /^[a-f0-9]{64}$/i;

export function normalizeNewsletterEmail(
  raw: unknown
): { ok: true; email: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const email = raw.trim().toLowerCase();
  if (!email) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  return { ok: true, email };
}

export function normalizeUnsubscribeToken(
  raw: unknown
): { ok: true; token: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Unsubscribe token is invalid.' };
  }
  const token = raw.trim().toLowerCase();
  if (!TOKEN_RE.test(token)) {
    return { ok: false, error: 'Unsubscribe token is invalid.' };
  }
  return { ok: true, token };
}

export function createUnsubscribeToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashUnsubscribeToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export type SubscribeResult =
  | { ok: true; alreadySubscribed: boolean; unsubscribeToken?: string }
  | { ok: false; error: string; status: number };

export async function subscribeNewsletterEmail(email: string): Promise<SubscribeResult> {
  await dbConnect();

  const existing = await NewsletterSubscriber.findOne({ email });
  if (existing?.status === 'subscribed') {
    return { ok: true, alreadySubscribed: true };
  }

  const unsubscribeToken = createUnsubscribeToken();
  const unsubscribeTokenHash = hashUnsubscribeToken(unsubscribeToken);
  const now = new Date();

  if (existing) {
    existing.status = 'subscribed';
    existing.unsubscribeTokenHash = unsubscribeTokenHash;
    existing.subscribedAt = now;
    existing.unsubscribedAt = undefined;
    await existing.save();
    return { ok: true, alreadySubscribed: false, unsubscribeToken };
  }

  try {
    await NewsletterSubscriber.create({
      email,
      status: 'subscribed',
      unsubscribeTokenHash,
      subscribedAt: now,
    });
  } catch (err) {
    const code = typeof err === 'object' && err && 'code' in err ? (err as { code?: number }).code : undefined;
    if (code === 11000) {
      const raced = await NewsletterSubscriber.findOne({ email });
      if (raced?.status === 'subscribed') {
        return { ok: true, alreadySubscribed: true };
      }
    }
    throw err;
  }

  return { ok: true, alreadySubscribed: false, unsubscribeToken };
}

export type UnsubscribeResult =
  | { ok: true }
  | { ok: false; error: string; status: number };

export async function unsubscribeNewsletter(input: {
  email?: string;
  token?: string;
}): Promise<UnsubscribeResult> {
  await dbConnect();

  if (input.token) {
    const tokenHash = hashUnsubscribeToken(input.token);
    const row = await NewsletterSubscriber.findOne({ unsubscribeTokenHash: tokenHash });
    if (row && row.status === 'subscribed') {
      row.status = 'unsubscribed';
      row.unsubscribedAt = new Date();
      await row.save();
    }
    return { ok: true };
  }

  if (input.email) {
    const row = await NewsletterSubscriber.findOne({ email: input.email });
    if (row && row.status === 'subscribed') {
      row.status = 'unsubscribed';
      row.unsubscribedAt = new Date();
      await row.save();
    }
    return { ok: true };
  }

  return { ok: false, error: 'Enter the email you used to subscribe.', status: 400 };
}
