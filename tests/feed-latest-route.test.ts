import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import { parseFeedQuery } from '../lib/feed';

describe('parseFeedQuery sort=latest', () => {
  it('clamps latest limit into 1..24 and keeps repertoire defaults otherwise', () => {
    const latest = parseFeedQuery(new URLSearchParams('sort=latest&limit=5'));
    assert.equal(latest.sort, 'latest');
    assert.equal(latest.limit, 5);

    const tooHigh = parseFeedQuery(new URLSearchParams('sort=latest&limit=99'));
    assert.equal(tooHigh.limit, 24);

    const tooLow = parseFeedQuery(new URLSearchParams('sort=latest&limit=0'));
    assert.equal(tooLow.limit, 1);

    const invalid = parseFeedQuery(new URLSearchParams('sort=latest&limit=nope'));
    assert.equal(invalid.limit, 24);

    const repertoire = parseFeedQuery(new URLSearchParams('limit=40'));
    assert.equal(repertoire.sort, '');
    assert.equal(repertoire.limit, 40);
    assert.equal(repertoire.mode, 'repertoire');
  });
});

describe('GET /api/feed?sort=latest', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-latest');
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

  it('returns newest-first items, respects limit, and sets Cache-Control: no-store', async () => {
    const { default: dbConnect } = await import('../lib/mongodb');
    await dbConnect();
    const db = mongoose.connection.db;
    assert.ok(db);
    await db.collection('feeditems').deleteMany({});
    await db.collection('feeditems').insertMany([
      {
        title: 'Oldest cut',
        creatorUsername: 'director',
        logline: 'First published',
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
        publishedAt: new Date('2024-01-01T00:00:00.000Z'),
      },
      {
        title: 'Middle cut',
        creatorUsername: 'director',
        logline: 'Second published',
        createdAt: new Date('2025-06-01T00:00:00.000Z'),
        publishedAt: new Date('2025-06-01T00:00:00.000Z'),
      },
      {
        title: 'Newest cut',
        creatorUsername: 'director',
        logline: 'Third published',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        publishedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        title: 'Also new',
        creatorUsername: 'director',
        logline: 'Fourth published',
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
        publishedAt: new Date('2026-11-01T00:00:00.000Z'),
      },
      {
        title: 'Late summer',
        creatorUsername: 'director',
        logline: 'Fifth published',
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        publishedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
      {
        title: 'Should be clipped',
        creatorUsername: 'director',
        logline: 'Sixth published',
        createdAt: new Date('2026-07-01T00:00:00.000Z'),
        publishedAt: new Date('2026-07-01T00:00:00.000Z'),
      },
    ]);

    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed?sort=latest&limit=5'));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('Cache-Control') || '', /no-store/i);
    const body = await res.json();
    assert.equal(Array.isArray(body.items), true);
    assert.equal(body.items.length, 5);
    assert.deepEqual(
      body.items.map((item: { title: string }) => item.title),
      ['Newest cut', 'Also new', 'Late summer', 'Should be clipped', 'Middle cut']
    );
    assert.equal(body.algorithm?.mode, 'latest');
    assert.equal(body.hasMore, true);
  });

  it('clamps an oversized latest limit to 24', async () => {
    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed?sort=latest&limit=80'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.items.length <= 24);
    assert.equal(body.items.length, 6);
  });

  it('keeps default repertoire mode intact when sort is omitted', async () => {
    const { GET } = await import('../app/api/feed/route');
    const res = await GET(new NextRequest('http://localhost/api/feed?limit=24'));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), null);
    const body = await res.json();
    assert.equal(body.algorithm?.mode, 'repertoire');
    assert.ok(body.items.length >= 1);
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
    const res = await GET(new NextRequest('http://localhost/api/feed?sort=latest&limit=5'));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('Cache-Control') || '', /no-store/i);
    const body = await res.json();
    assert.equal(Array.isArray(body.items), true);
    assert.equal(body.items.length, 0);
    assert.equal(body.degraded, true);
  });
});
