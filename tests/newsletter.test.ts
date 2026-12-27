import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import NewsletterSubscriber from '../models/NewsletterSubscriber';
import { hashUnsubscribeToken } from '../lib/newsletter';

function jsonReq(url: string, body: unknown, method = 'POST') {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('first-party newsletter', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-newsletter');
    process.env.JWT_SECRET = 'test-secret';
    await mongoose.disconnect();
    const g = global as typeof globalThis & { mongoose?: { conn: unknown; promise: unknown } };
    if (g.mongoose) {
      g.mongoose.conn = null;
      g.mongoose.promise = null;
    }
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('subscribes a valid email and persists it', async () => {
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const res = await POST(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'Director@Studio.COM' }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.alreadySubscribed, false);
    assert.match(String(body.message), /subscribed/i);
    assert.equal(typeof body.unsubscribePath, 'string');
    assert.match(body.unsubscribePath, /^\/newsletter\/unsubscribe\?token=[a-f0-9]{64}$/);

    const stored = await NewsletterSubscriber.findOne({ email: 'director@studio.com' });
    assert.ok(stored);
    assert.equal(stored?.status, 'subscribed');
    assert.equal(stored?.email, 'director@studio.com');
    const token = String(body.unsubscribePath).split('token=')[1];
    assert.equal(stored?.unsubscribeTokenHash, hashUnsubscribeToken(token));
  });

  it('treats a second subscribe of the same email as a duplicate', async () => {
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const first = await POST(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'dup@studio.com' }));
    assert.equal(first.status, 200);
    const second = await POST(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'DUP@studio.com' }));
    assert.equal(second.status, 200);
    const body = await second.json();
    assert.equal(body.ok, true);
    assert.equal(body.alreadySubscribed, true);
    assert.match(String(body.message), /already subscribed/i);
    assert.equal(body.unsubscribePath, undefined);
    assert.equal(await NewsletterSubscriber.countDocuments({ email: 'dup@studio.com' }), 1);
  });

  it('rejects an invalid email and does not persist it', async () => {
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const res = await POST(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'not-an-email' }));
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(String(body.error), /valid email/i);
    assert.equal(await NewsletterSubscriber.countDocuments({ email: 'not-an-email' }), 0);

    const blank = await POST(jsonReq('http://localhost/api/newsletter/subscribe', { email: '   ' }));
    assert.equal(blank.status, 400);
  });

  it('unsubscribes with the same email and with a token link', async () => {
    const { POST: subscribe } = await import('../app/api/newsletter/subscribe/route');
    const { POST: unsubscribe } = await import('../app/api/newsletter/unsubscribe/route');

    const emailRes = await subscribe(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'leave@studio.com' }));
    assert.equal(emailRes.status, 200);
    const left = await unsubscribe(jsonReq('http://localhost/api/newsletter/unsubscribe', { email: 'Leave@studio.com' }));
    assert.equal(left.status, 200);
    const leftBody = await left.json();
    assert.equal(leftBody.ok, true);
    const afterEmail = await NewsletterSubscriber.findOne({ email: 'leave@studio.com' });
    assert.equal(afterEmail?.status, 'unsubscribed');

    const tokenRes = await subscribe(jsonReq('http://localhost/api/newsletter/subscribe', { email: 'token@studio.com' }));
    const tokenBody = await tokenRes.json();
    const token = String(tokenBody.unsubscribePath).split('token=')[1];
    const tokenLeft = await unsubscribe(jsonReq('http://localhost/api/newsletter/unsubscribe', { token }));
    assert.equal(tokenLeft.status, 200);
    const afterToken = await NewsletterSubscriber.findOne({ email: 'token@studio.com' });
    assert.equal(afterToken?.status, 'unsubscribed');
  });

  it('lists published issues without subscriber emails', async () => {
    const { GET } = await import('../app/api/newsletter/route');
    const res = await GET();
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(Array.isArray(body.issues), true);
    assert.ok(body.issues.length >= 1);
    const blob = JSON.stringify(body);
    assert.equal(blob.includes('director@studio.com'), false);
    assert.equal(blob.includes('dup@studio.com'), false);
    assert.equal('subscribers' in body, false);
    assert.equal('emails' in body, false);
  });

  it('does not ship a public subscriber list route or vendor signup', () => {
    const files = [
      'app/api/newsletter/route.ts',
      'app/api/newsletter/subscribe/route.ts',
      'app/api/newsletter/unsubscribe/route.ts',
      'lib/newsletter.ts',
      'app/newsletter/page.tsx',
      'components/NewsletterSignupForm.tsx',
    ];
    for (const file of files) {
      const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
      assert.equal(/beehiiv|sendgrid|resend/i.test(src), false, file);
    }
    const catalog = readFileSync(new URL('../app/api/newsletter/route.ts', import.meta.url), 'utf8');
    assert.equal(catalog.includes('NewsletterSubscriber'), false);
  });
});
