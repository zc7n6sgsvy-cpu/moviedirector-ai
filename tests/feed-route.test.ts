import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

describe('GET /api/feed', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('returns 200 with an empty catalog for unauthenticated callers', async () => {
    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(Array.isArray(body.items), true);
    assert.equal(body.items.length, 0);
    assert.equal(body.hasMore, false);
  });

  it('returns 200 for partial feed documents and authenticated callers', async () => {
    const db = mongoose.connection.db;
    assert.ok(db);
    await db.collection('feeditems').insertMany([
      {
        title: 'Legacy partial',
        creatorUsername: 'guest',
        publishedAt: new Date('2024-01-01T00:00:00.000Z'),
      },
      {
        projectId: new mongoose.Types.ObjectId(),
        creatorId: new mongoose.Types.ObjectId(),
        creatorUsername: 'director',
        title: 'Complete',
        logline: 'A film',
        likeCount: 2,
        publishedAt: new Date('2025-06-01T00:00:00.000Z'),
        lastWatchedAt: new Date('invalid'),
      },
    ]);

    const { GET } = await import('../app/api/feed/route');
    const unauth = await GET(new NextRequest('http://localhost/api/feed?limit=24'));
    assert.equal(unauth.status, 200);
    const unauthBody = await unauth.json();
    assert.ok(unauthBody.items.length >= 1);

    const auth = await GET(
      new NextRequest('http://localhost/api/feed?limit=24', {
        headers: { authorization: 'Bearer not-a-real-token' },
      })
    );
    assert.equal(auth.status, 200);
    const authBody = await auth.json();
    assert.equal(authBody.items.length, unauthBody.items.length);

    const chrono = await GET(new NextRequest('http://localhost/api/feed?mode=chrono&limit=10'));
    assert.equal(chrono.status, 200);
    const chronoBody = await chrono.json();
    assert.ok(Array.isArray(chronoBody.items));
  });

  it('returns 200 with an empty catalog when the database is unreachable', async () => {
    await mongoose.disconnect();
    const g = global as typeof globalThis & { mongoose?: { conn: unknown; promise: unknown } };
    if (g.mongoose) {
      g.mongoose.conn = null;
      g.mongoose.promise = null;
    }
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/moviedirector';

    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(Array.isArray(body.items), true);
    assert.equal(body.items.length, 0);
    assert.equal(body.degraded, true);
  });

  it('returns 200 when MONGODB_URI is quoted the way dashboards often store it', async () => {
    await mongoose.disconnect();
    const g = global as typeof globalThis & { mongoose?: { conn: unknown; promise: unknown } };
    if (g.mongoose) {
      g.mongoose.conn = null;
      g.mongoose.promise = null;
    }
    process.env.MONGODB_URI = `"${mongod.getUri('moviedirector')}"`;

    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(Array.isArray(body.items), true);
  });
});
