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
  it('POST /api/channels/subscribe rejects malformed JSON and invalid channelId with 400', async () => {
    const { POST } = await import('../app/api/channels/subscribe/route');
    const authHeader = { Authorization: `Bearer ${token}` };

    const resBad = await POST(badJsonRequest('http://localhost/api/channels/subscribe', 'POST', authHeader));
    assert.equal(resBad.status, 400);

    const resArray = await POST(arrayJsonRequest('http://localhost/api/channels/subscribe', 'POST', authHeader));
    assert.equal(resArray.status, 400);

    const resBadId = await POST(
      new NextRequest('http://localhost/api/channels/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: JSON.stringify({ channelId: 'not-an-object-id' }),
      })
    );
    assert.equal(resBadId.status, 400);
  });

  it('POST /api/feed/like rejects malformed JSON and non-object JSON with 400', async () => {
    const { POST } = await import('../app/api/feed/like/route');
    const authHeader = { Authorization: `Bearer ${token}` };

    const resBad = await POST(badJsonRequest('http://localhost/api/feed/like', 'POST', authHeader));
    assert.equal(resBad.status, 400);

    const resArray = await POST(arrayJsonRequest('http://localhost/api/feed/like', 'POST', authHeader));
    assert.equal(resArray.status, 400);
  });

  it('PATCH /api/banks/{characters,locations,props}/[id] and POST /api/banks/import reject malformed/non-object JSON with 400', async () => {
    const authHeader = { Authorization: `Bearer ${token}` };
    const validId = '507f1f77bcf86cd799439011';

    const { PATCH: patchChar } = await import('../app/api/banks/characters/[id]/route');
    const rChar = await patchChar(
      badJsonRequest(`http://localhost/api/banks/characters/${validId}`, 'PATCH', authHeader),
      { params: Promise.resolve({ id: validId }) }
    );
    assert.equal(rChar.status, 400);

    const { PATCH: patchLoc } = await import('../app/api/banks/locations/[id]/route');
    const rLoc = await patchLoc(
      arrayJsonRequest(`http://localhost/api/banks/locations/${validId}`, 'PATCH', authHeader),
      { params: Promise.resolve({ id: validId }) }
    );
    assert.equal(rLoc.status, 400);

    const { PATCH: patchProp } = await import('../app/api/banks/props/[id]/route');
    const rProp = await patchProp(
      badJsonRequest(`http://localhost/api/banks/props/${validId}`, 'PATCH', authHeader),
      { params: Promise.resolve({ id: validId }) }
    );
    assert.equal(rProp.status, 400);

    const { POST: postImport } = await import('../app/api/banks/import/route');
    const rImport = await postImport(
      arrayJsonRequest('http://localhost/api/banks/import', 'POST', authHeader)
    );
    assert.equal(rImport.status, 400);
  });

  it('POST /api/render, /api/publish, /api/feed/comments, and /api/messages reject malformed and non-object JSON with 400', async () => {
    const authHeader = { Authorization: `Bearer ${token}` };
    const nullJson = (url: string) =>
      new NextRequest(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: 'null',
      });

    const { POST: postRender } = await import('../app/api/render/route');
    assert.equal((await postRender(badJsonRequest('http://localhost/api/render', 'POST', authHeader))).status, 400);
    assert.equal((await postRender(nullJson('http://localhost/api/render'))).status, 400);

    const { POST: postPublish } = await import('../app/api/publish/route');
    assert.equal((await postPublish(badJsonRequest('http://localhost/api/publish', 'POST', authHeader))).status, 400);
    assert.equal((await postPublish(nullJson('http://localhost/api/publish'))).status, 400);

    const { POST: postComment } = await import('../app/api/feed/comments/route');
    assert.equal((await postComment(nullJson('http://localhost/api/feed/comments'))).status, 400);
    assert.equal((await postComment(arrayJsonRequest('http://localhost/api/feed/comments', 'POST', authHeader))).status, 400);

    const { POST: postMessage } = await import('../app/api/messages/route');
    assert.equal((await postMessage(nullJson('http://localhost/api/messages'))).status, 400);
    assert.equal((await postMessage(arrayJsonRequest('http://localhost/api/messages', 'POST', authHeader))).status, 400);
  });

  it('POST /api/commercials, PATCH /api/commercials/[id], POST /api/banks/*, and POST /api/training/feedback reject non-object JSON with 400', async () => {
    const authHeader = { Authorization: `Bearer ${token}` };
    const validId = '507f1f77bcf86cd799439011';
    const nullJson = (url: string, method = 'POST') =>
      new NextRequest(url, {
        method,
        headers: { 'content-type': 'application/json', ...authHeader },
        body: 'null',
      });

    const { POST: postCommercial } = await import('../app/api/commercials/route');
    assert.equal((await postCommercial(nullJson('http://localhost/api/commercials'))).status, 400);

    const { PATCH: patchCommercial } = await import('../app/api/commercials/[id]/route');
    assert.equal(
      (
        await patchCommercial(nullJson(`http://localhost/api/commercials/${validId}`, 'PATCH'), {
          params: Promise.resolve({ id: validId }),
        })
      ).status,
      400
    );

    const { POST: postChar } = await import('../app/api/banks/characters/route');
    assert.equal((await postChar(arrayJsonRequest('http://localhost/api/banks/characters', 'POST', authHeader))).status, 400);

    const { POST: postLoc } = await import('../app/api/banks/locations/route');
    assert.equal((await postLoc(nullJson('http://localhost/api/banks/locations'))).status, 400);

    const { POST: postProp } = await import('../app/api/banks/props/route');
    assert.equal((await postProp(arrayJsonRequest('http://localhost/api/banks/props', 'POST', authHeader))).status, 400);

    const { POST: postFeedback } = await import('../app/api/training/feedback/route');
    assert.equal((await postFeedback(nullJson('http://localhost/api/training/feedback'))).status, 400);
  });

  it('POST /api/first-ad handles null/non-object JSON gracefully without crashing', async () => {
    const authHeader = { Authorization: `Bearer ${token}` };
    const { POST: postFirstAd } = await import('../app/api/first-ad/route');
    const res = await postFirstAd(
      new NextRequest('http://localhost/api/first-ad', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: 'null',
      })
    );
    assert.equal(res.status, 200);
  });

  it('POST /api/generate/{batch,character-plate,discover} reject malformed/non-object JSON and invalid projectId with 400', async () => {
    const authHeader = { Authorization: `Bearer ${token}` };
    const nullJson = (url: string) =>
      new NextRequest(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: 'null',
      });
    const jsonPost = (url: string, body: unknown) =>
      new NextRequest(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader },
        body: JSON.stringify(body),
      });

    const { POST: postBatch } = await import('../app/api/generate/batch/route');
    assert.equal((await postBatch(badJsonRequest('http://localhost/api/generate/batch', 'POST', authHeader))).status, 400);
    assert.equal((await postBatch(nullJson('http://localhost/api/generate/batch'))).status, 400);
    assert.equal(
      (await postBatch(jsonPost('http://localhost/api/generate/batch', { projectId: 'not-an-oid', shotIds: ['s1'] }))).status,
      400
    );
    assert.equal(
      (await postBatch(jsonPost('http://localhost/api/generate/batch', { projectId: '507f1f77bcf86cd799439011', shotIds: ['  ', 123] }))).status,
      400
    );

    const { POST: postPlate } = await import('../app/api/generate/character-plate/route');
    assert.equal((await postPlate(badJsonRequest('http://localhost/api/generate/character-plate', 'POST', authHeader))).status, 400);
    assert.equal((await postPlate(arrayJsonRequest('http://localhost/api/generate/character-plate', 'POST', authHeader))).status, 400);
    assert.equal(
      (
        await postPlate(
          jsonPost('http://localhost/api/generate/character-plate', {
            projectId: 'bad-id',
            sourceImageUrl: 'https://example.com/still.jpg',
            name: 'Elena',
          })
        )
      ).status,
      400
    );

    const { POST: postDiscover } = await import('../app/api/generate/discover/route');
    assert.equal((await postDiscover(badJsonRequest('http://localhost/api/generate/discover', 'POST', authHeader))).status, 400);
    assert.equal((await postDiscover(nullJson('http://localhost/api/generate/discover'))).status, 400);
    assert.equal(
      (
        await postDiscover(
          jsonPost('http://localhost/api/generate/discover', {
            projectId: 'bad-id',
            imageUrl: 'https://example.com/still.jpg',
          })
        )
      ).status,
      400
    );
  });

  it('POST /api/auth/forgot-password rejects malformed and non-object JSON with 400 (never 200 or 500)', async () => {
    const { POST: postForgot } = await import('../app/api/auth/forgot-password/route');
    const url = 'http://localhost/api/auth/forgot-password';
    const ipHeader = (ip: string) => ({ 'x-forwarded-for': ip });

    assert.equal(
      (await postForgot(badJsonRequest(url, 'POST', ipHeader('198.51.100.11')))).status,
      400
    );
    assert.equal(
      (await postForgot(arrayJsonRequest(url, 'POST', ipHeader('198.51.100.12')))).status,
      400
    );
    assert.equal(
      (
        await postForgot(
          new NextRequest(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...ipHeader('198.51.100.13') },
            body: 'null',
          })
        )
      ).status,
      400
    );
  });
});
