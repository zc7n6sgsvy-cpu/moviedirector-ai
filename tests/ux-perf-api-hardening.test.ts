import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import {
  ACCOUNT_MIN_GAP_MS,
  ACCOUNT_REFRESH_INTERVAL_MS,
  sessionFingerprint,
  shouldRefreshAccountSnapshot,
} from '../lib/app-shell-sync';
import { parseChannelPrice, readJsonObject } from '../lib/request-json';
import { getJwtSecret } from '../lib/auth';

function badJsonRequest(url: string, method: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: '{not-valid-json',
  });
}

function arrayJsonRequest(url: string, method: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: '["not","an","object"]',
  });
}

describe('AppShell polling & session sync hardening', () => {
  it('uses a gentle 60s refresh interval instead of sub-second polling', () => {
    assert.ok(ACCOUNT_REFRESH_INTERVAL_MS >= 60_000);
    assert.ok(ACCOUNT_MIN_GAP_MS >= 5_000);
  });

  it('skips fetches when signed out or tab is hidden (unless forced)', () => {
    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: false,
        hidden: false,
        lastFetchedAt: 0,
        now: 10_000,
      }),
      false
    );

    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: true,
        hidden: true,
        lastFetchedAt: 0,
        now: 100_000,
      }),
      false
    );

    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: true,
        hidden: true,
        lastFetchedAt: 99_500,
        now: 100_000,
        force: true,
      }),
      true
    );
  });

  it('throttles repeated automatic refreshes within the minimum gap', () => {
    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: true,
        hidden: false,
        lastFetchedAt: 0,
        now: 1000,
      }),
      true
    );

    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: true,
        hidden: false,
        lastFetchedAt: 1000,
        now: 1800,
      }),
      false
    );

    assert.equal(
      shouldRefreshAccountSnapshot({
        hasToken: true,
        hidden: false,
        lastFetchedAt: 1000,
        now: 1000 + ACCOUNT_MIN_GAP_MS,
      }),
      true
    );
  });

  it('produces a stable sessionFingerprint to avoid redundant re-renders', () => {
    const a = sessionFingerprint({ id: 'u1', username: 'director' }, 'tok');
    const b = sessionFingerprint({ id: 'u1', username: 'director' }, 'tok');
    const c = sessionFingerprint(null, null);
    assert.equal(a, b);
    assert.equal(c, '');
    assert.notEqual(a, c);
  });
});

describe('Request JSON & Channel price helpers', () => {
  it('rejects malformed JSON and non-object JSON bodies', async () => {
    const r1 = await readJsonObject(badJsonRequest('http://localhost/api/test', 'POST'));
    assert.equal(r1.ok, false);

    const r2 = await readJsonObject(arrayJsonRequest('http://localhost/api/test', 'POST'));
    assert.equal(r2.ok, false);

    const r3 = await readJsonObject(
      new NextRequest('http://localhost/api/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hello: 'world' }),
      })
    );
    assert.deepEqual(r3, { ok: true, data: { hello: 'world' } });
  });

  it('allows $0 free channels and rejects negative, NaN, or oversized prices', () => {
    assert.deepEqual(parseChannelPrice(0, 9), { ok: true, value: 0 });
    assert.deepEqual(parseChannelPrice('0', 9), { ok: true, value: 0 });
    assert.deepEqual(parseChannelPrice(undefined, 9), { ok: true, value: 9 });
    assert.deepEqual(parseChannelPrice(14.999, 9), { ok: true, value: 15 });
    assert.equal(parseChannelPrice(-5, 9).ok, false);
    assert.equal(parseChannelPrice('abc', 9).ok, false);
    assert.equal(parseChannelPrice(Number.POSITIVE_INFINITY, 9).ok, false);
    assert.equal(parseChannelPrice(50_000, 9).ok, false);
  });
});

describe('Hardened API routes return 400 on malformed JSON or invalid IDs (never 500)', () => {
  let token: string;

  beforeEach(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-hardening-secret-key-123456';
    process.env.RENDER_WORKER_SECRET = 'test-render-worker-secret';
    token = jwt.sign(
      { userId: '507f1f77bcf86cd799439011', username: 'director' },
      getJwtSecret(),
      { algorithm: 'HS256' }
    );
  });

  it('POST and PUT /api/channels reject invalid JSON, invalid price, and invalid channelId with 400', async () => {
    const { POST, PUT } = await import('../app/api/channels/route');
    const authHeader = { Authorization: `Bearer ${token}` };

    const resBadPost = await POST(badJsonRequest('http://localhost/api/channels', 'POST', authHeader));
    assert.equal(resBadPost.status, 400);

    const resBadPrice = await POST(
      new NextRequest('http://localhost/api/channels', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: JSON.stringify({ name: 'Noir Nights', price: 'not-a-number' }),
      })
    );
    assert.equal(resBadPrice.status, 400);

    const resBadPut = await PUT(badJsonRequest('http://localhost/api/channels', 'PUT', authHeader));
    assert.equal(resBadPut.status, 400);

    const resBadId = await PUT(
      new NextRequest('http://localhost/api/channels', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: JSON.stringify({ channelId: 'not-an-object-id', action: 'update', name: 'X' }),
      })
    );
    assert.equal(resBadId.status, 400);
  });

  it('POST /api/feed/rate rejects malformed JSON with 400', async () => {
    const { POST } = await import('../app/api/feed/rate/route');
    const res = await POST(
      badJsonRequest('http://localhost/api/feed/rate', 'POST', { Authorization: `Bearer ${token}` })
    );
    assert.equal(res.status, 400);
  });

  it('POST /api/generate/calibrate rejects malformed JSON and invalid projectId with 400', async () => {
    const { POST } = await import('../app/api/generate/calibrate/route');
    const authHeader = { Authorization: `Bearer ${token}` };

    const resBad = await POST(badJsonRequest('http://localhost/api/generate/calibrate', 'POST', authHeader));
    assert.equal(resBad.status, 400);

    const resBadId = await POST(
      new NextRequest('http://localhost/api/generate/calibrate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: JSON.stringify({ projectId: 'bad-id' }),
      })
    );
    assert.equal(resBadId.status, 400);
  });

  it('PATCH /api/render/[id] rejects malformed JSON with 400', async () => {
    const { PATCH } = await import('../app/api/render/[id]/route');
    const res = await PATCH(
      badJsonRequest('http://localhost/api/render/507f1f77bcf86cd799439011', 'PATCH', {
        Authorization: 'Bearer test-render-worker-secret',
      }),
      { params: Promise.resolve({ id: '507f1f77bcf86cd799439011' }) }
    );
    assert.equal(res.status, 400);
  });

  it('PATCH /api/users/me rejects malformed JSON with 400', async () => {
    const { PATCH } = await import('../app/api/users/me/route');
    const res = await PATCH(
      badJsonRequest('http://localhost/api/users/me', 'PATCH', { Authorization: `Bearer ${token}` })
    );
    assert.equal(res.status, 400);
  });
});
