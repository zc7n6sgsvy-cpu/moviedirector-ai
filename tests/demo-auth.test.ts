import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { DEMO_RATE_LIMIT, DEMO_USERNAME } from '../lib/demo-director';
import { DEMO_SEED_ID } from '../lib/demo-show';

function demoRequest(ip: string) {
  return new NextRequest('http://localhost/api/auth/demo', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
  });
}

describe('POST /api/auth/demo', () => {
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

  it('opens a 4h HS256 demo session and seeds a two-episode studio', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const res = await POST(demoRequest('203.0.113.10'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(typeof body.token, 'string');
    assert.equal(body.user.username, DEMO_USERNAME);
    assert.equal(body.user.isDemo, true);
    assert.equal(body.password, undefined);
    assert.equal(body.user.password, undefined);
    assert.equal(JSON.stringify(body).includes('password'), false);

    const header = JSON.parse(Buffer.from(body.token.split('.')[0], 'base64url').toString());
    assert.equal(header.alg, 'HS256');

    const payload = jwt.verify(body.token, 'test-secret', { algorithms: ['HS256'] }) as {
      userId: string;
      username: string;
      isDemo?: boolean;
      exp?: number;
      iat?: number;
    };
    assert.equal(payload.username, DEMO_USERNAME);
    assert.equal(payload.isDemo, true);
    assert.ok(payload.exp && payload.iat);
    assert.ok(payload.exp - payload.iat <= 4 * 60 * 60 + 5);
    assert.ok(payload.exp - payload.iat >= 4 * 60 * 60 - 5);

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const CharacterBank = (await import('../models/CharacterBank')).default;
    const LocationBank = (await import('../models/LocationBank')).default;
    const PropBank = (await import('../models/PropBank')).default;
    const Commercial = (await import('../models/Commercial')).default;
    await mongoose.connect(process.env.MONGODB_URI!);

    const user = await User.findOne({ username: DEMO_USERNAME });
    assert.ok(user);
    assert.equal(user.isDemo, true);
    assert.equal(user.creditBalance, 0);
    assert.equal(user.trialTokensRemaining, 0);
    assert.equal(await bcrypt.compare('password', user.passwordHash), false);
    assert.equal(await bcrypt.compare('demo_director', user.passwordHash), false);

    const project = await Project.findOne({ userId: user._id, demoSeedId: DEMO_SEED_ID });
    assert.ok(project);
    assert.equal(project.format, 'show');
    assert.equal((project.episodes || []).length, 2);
    assert.ok((project.scenes || []).length >= 6);
    assert.ok((project.shots || []).length >= 6);
    assert.equal(((project.commercialBreaks || [])[0] as { slot?: string } | undefined)?.slot, 'midroll');
    assert.ok((project.characters || []).length >= 2);
    assert.ok((project.environments || []).length >= 2);
    assert.ok((project.props || []).length >= 2);

    assert.equal(await CharacterBank.countDocuments({ userId: user._id }), 2);
    assert.equal(await LocationBank.countDocuments({ userId: user._id }), 3);
    assert.equal(await PropBank.countDocuments({ userId: user._id }), 2);
    assert.equal(await Commercial.countDocuments({ userId: user._id }), 1);
  });

  it('is idempotent and does not duplicate the demo account or sample show', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const first = await POST(demoRequest('203.0.113.11'));
    const second = await POST(demoRequest('203.0.113.12'));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const a = await first.json();
    const b = await second.json();
    assert.equal(a.user.id, b.user.id);

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    await mongoose.connect(process.env.MONGODB_URI!);
    assert.equal(await User.countDocuments({ username: DEMO_USERNAME }), 1);
    const user = await User.findOne({ username: DEMO_USERNAME });
    assert.equal(await Project.countDocuments({ userId: user!._id, demoSeedId: DEMO_SEED_ID }), 1);
  });

  it('rate-limits demo session creation', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const ip = '203.0.113.13';
    let lastStatus = 0;
    for (let i = 0; i < DEMO_RATE_LIMIT; i += 1) {
      const res = await POST(demoRequest(ip));
      lastStatus = res.status;
      assert.equal(res.status, 200);
    }
    const blocked = await POST(demoRequest(ip));
    assert.equal(lastStatus, 200);
    assert.equal(blocked.status, 429);
  });

  it('rejects password login and reserved signup for the demo account', async () => {
    const { POST: demoPost } = await import('../app/api/auth/demo/route');
    await demoPost(demoRequest('203.0.113.14'));

    const { POST: login } = await import('../app/api/auth/login/route');
    const loginRes = await login(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.15' },
        body: JSON.stringify({ username: DEMO_USERNAME, password: 'password' }),
      })
    );
    assert.equal(loginRes.status, 401);

    const { POST: signup } = await import('../app/api/auth/signup/route');
    const signupRes = await signup(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.16' },
        body: JSON.stringify({ username: DEMO_USERNAME, password: 'secret1' }),
      })
    );
    assert.equal(signupRes.status, 409);
  });

  it('blocks paid image and video generation for demo sessions', async () => {
    const { POST: demoPost } = await import('../app/api/auth/demo/route');
    const demoRes = await demoPost(demoRequest('203.0.113.17'));
    const demo = await demoRes.json();

    const { POST: imagePost } = await import('../app/api/generate/image/route');
    const imageRes = await imagePost(
      new NextRequest('http://localhost/api/generate/image', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${demo.token}`,
        },
        body: JSON.stringify({ prompt: 'A rain alley', projectId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      })
    );
    assert.equal(imageRes.status, 403);
    const imageBody = await imageRes.json();
    assert.equal(imageBody.code, 'DEMO_GENERATION_BLOCKED');
    assert.equal(imageBody.nextStep, 'signup');

    const { POST: videoPost } = await import('../app/api/generate/video/route');
    const videoRes = await videoPost(
      new NextRequest('http://localhost/api/generate/video', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${demo.token}`,
        },
        body: JSON.stringify({ prompt: 'A rain alley', projectId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }),
      })
    );
    assert.equal(videoRes.status, 403);
    const videoBody = await videoRes.json();
    assert.equal(videoBody.code, 'DEMO_GENERATION_BLOCKED');
  });

  it('lets the demo director load only the seeded studio slate', async () => {
    const { POST: demoPost } = await import('../app/api/auth/demo/route');
    const demoRes = await demoPost(demoRequest('203.0.113.18'));
    const demo = await demoRes.json();

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    await mongoose.connect(process.env.MONGODB_URI!);
    const other = await User.create({
      username: 'otherdirector',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    await Project.create({
      userId: other._id,
      title: 'Private Feature',
      type: 'film',
      logline: 'Should stay hidden from the demo studio.',
    });

    const { GET } = await import('../app/api/projects/route');
    const res = await GET(
      new NextRequest('http://localhost/api/projects', {
        headers: { authorization: `Bearer ${demo.token}` },
      })
    );
    assert.equal(res.status, 200);
    const rows = await res.json();
    assert.equal(Array.isArray(rows), true);
    assert.ok(rows.some((row: { title?: string }) => row.title === 'Night Circuit'));
    assert.equal(rows.some((row: { title?: string }) => row.title === 'Private Feature'), false);
  });
});
