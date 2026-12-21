import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import {
  DEMO_DIRECTOR_USERNAME,
  DEMO_RATE_LIMIT,
  DEMO_TEMPLATE_ID,
  demoHttpsAsset,
  isReservedUsername,
} from '../lib/demo-director';

function demoRequest(ip: string) {
  return new NextRequest('http://localhost/api/auth/demo', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip },
  });
}

describe('demo director preview', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    await mongoose.connect(process.env.MONGODB_URI);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('reserves the demo_director handle and builds https preview assets', () => {
    assert.equal(isReservedUsername('Demo_Director'), true);
    assert.equal(isReservedUsername('night_director'), false);
    assert.match(demoHttpsAsset('/generated/1.jpg'), /^https:\/\//);
  });

  it('opens a 4h HS256 demo session and seeds a two-episode studio', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const res = await POST(demoRequest('203.0.113.10'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.user.username, DEMO_DIRECTOR_USERNAME);
    assert.equal(body.user.isDemo, true);
    assert.equal(body.redirectTo, '/studio');
    assert.equal(typeof body.token, 'string');
    assert.equal(body.password, undefined);
    assert.equal(body.passwordHash, undefined);
    assert.equal(JSON.stringify(body).includes('password'), false);

    const decoded = jwt.decode(body.token, { complete: true });
    assert.ok(decoded && typeof decoded === 'object');
    assert.equal(decoded.header.alg, 'HS256');
    const payload = jwt.verify(body.token, 'test-secret', { algorithms: ['HS256'] }) as {
      userId: string;
      username: string;
      isDemo?: boolean;
      iat: number;
      exp: number;
    };
    assert.equal(payload.isDemo, true);
    assert.equal(payload.username, DEMO_DIRECTOR_USERNAME);
    assert.ok(payload.exp - payload.iat <= 4 * 60 * 60 + 5);
    assert.ok(payload.exp - payload.iat >= 4 * 60 * 60 - 5);

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const CharacterBank = (await import('../models/CharacterBank')).default;
    const LocationBank = (await import('../models/LocationBank')).default;
    const PropBank = (await import('../models/PropBank')).default;
    const Commercial = (await import('../models/Commercial')).default;

    const user = await User.findOne({ username: DEMO_DIRECTOR_USERNAME });
    assert.ok(user?.isDemo);
    assert.equal(user?.creditBalance, 0);
    assert.equal(user?.trialTokensRemaining, 0);
    assert.equal(user?.trialStillsRemaining, 0);

    const project = await Project.findOne({ userId: user!._id, starterTemplateId: DEMO_TEMPLATE_ID });
    assert.ok(project);
    assert.equal(project?.format, 'show');
    assert.equal((project?.episodes as unknown[]).length, 2);
    assert.ok((project?.shots as unknown[]).length >= 5);
    assert.equal((project?.commercialBreaks as Array<{ slot: string }>)[0]?.slot, 'midroll');
    assert.equal(await CharacterBank.countDocuments({ userId: user!._id }), 2);
    assert.equal(await LocationBank.countDocuments({ userId: user!._id }), 3);
    assert.equal(await PropBank.countDocuments({ userId: user!._id }), 3);
    assert.equal(await Commercial.countDocuments({ userId: user!._id }), 1);
  });

  it('is idempotent across repeat preview taps', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const first = await POST(demoRequest('203.0.113.11'));
    const second = await POST(demoRequest('203.0.113.11'));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const a = await first.json();
    const b = await second.json();
    assert.equal(a.user.id, b.user.id);
    assert.equal(a.projectId, b.projectId);

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    assert.equal(await User.countDocuments({ username: DEMO_DIRECTOR_USERNAME }), 1);
    const user = await User.findOne({ username: DEMO_DIRECTOR_USERNAME });
    assert.equal(await Project.countDocuments({ userId: user!._id, starterTemplateId: DEMO_TEMPLATE_ID }), 1);
  });

  it('rate-limits demo session minting', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const ip = '203.0.113.12';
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

  it('keeps demo data scoped and blocks paid generations', async () => {
    const { POST } = await import('../app/api/auth/demo/route');
    const demoRes = await POST(demoRequest('203.0.113.13'));
    const demo = await demoRes.json();

    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const outsider = await User.create({
      username: 'outsiderdir',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const foreign = await Project.create({
      userId: outsider._id,
      title: 'Private Feature',
      type: 'film',
      logline: 'Should stay invisible to the demo director.',
      shots: [],
    });

    const { GET: listProjects } = await import('../app/api/projects/route');
    const listed = await listProjects(
      new NextRequest('http://localhost/api/projects', {
        headers: { authorization: `Bearer ${demo.token}` },
      })
    );
    assert.equal(listed.status, 200);
    const projects = await listed.json();
    assert.ok(Array.isArray(projects));
    assert.equal(projects.some((row: { id: string }) => row.id === foreign._id.toString()), false);
    assert.ok(projects.some((row: { title: string }) => row.title === 'The Last Frequency'));

    const { GET: getProject } = await import('../app/api/projects/[id]/route');
    const stolen = await getProject(
      new NextRequest(`http://localhost/api/projects/${foreign._id}`, {
        headers: { authorization: `Bearer ${demo.token}` },
      }),
      { params: Promise.resolve({ id: foreign._id.toString() }) }
    );
    assert.equal(stolen.status, 404);

    const { POST: generateImage } = await import('../app/api/generate/image/route');
    const image = await generateImage(
      new NextRequest('http://localhost/api/generate/image', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${demo.token}` },
        body: JSON.stringify({ prompt: 'A rain alley', projectId: demo.projectId }),
      })
    );
    assert.equal(image.status, 403);
    const imageBody = await image.json();
    assert.equal(imageBody.code, 'DEMO_PREVIEW_ONLY');
    assert.equal(imageBody.nextStep, 'signup');

    const { POST: generateVideo } = await import('../app/api/generate/video/route');
    const video = await generateVideo(
      new NextRequest('http://localhost/api/generate/video', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${demo.token}` },
        body: JSON.stringify({ prompt: 'A rain alley', projectId: demo.projectId }),
      })
    );
    assert.equal(video.status, 403);
    assert.equal((await video.json()).code, 'DEMO_PREVIEW_ONLY');
  });

  it('rejects password login and reserved signup for the demo account', async () => {
    const { POST: openDemo } = await import('../app/api/auth/demo/route');
    await openDemo(demoRequest('203.0.113.14'));

    const { POST: login } = await import('../app/api/auth/login/route');
    const loginRes = await login(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.14' },
        body: JSON.stringify({ username: DEMO_DIRECTOR_USERNAME, password: 'secret1' }),
      })
    );
    assert.equal(loginRes.status, 401);

    const { POST: signup } = await import('../app/api/auth/signup/route');
    const signupRes = await signup(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.15' },
        body: JSON.stringify({ username: DEMO_DIRECTOR_USERNAME, password: 'secret1' }),
      })
    );
    assert.equal(signupRes.status, 409);
  });
});
