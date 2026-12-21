import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'test-secret', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

describe('security hardening', () => {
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

  it('rejects NoSQL-style login payloads instead of querying with objects', async () => {
    const { POST } = await import('../app/api/auth/login/route');
    const res = await POST(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: { $gt: '' }, password: 'secret1' }),
      })
    );
    assert.equal(res.status, 400);
  });

  it('hides a private partner roster on the public studio API', async () => {
    const User = (await import('../models/User')).default;
    await mongoose.connect(process.env.MONGODB_URI!);
    const owner = await User.create({
      username: 'hiddenstudio',
      passwordHash: await bcrypt.hash('secret1', 4),
      partnerRosterPublic: false,
      partners: [{ id: 'p1', name: 'Secret Sponsor', kind: 'sponsor', verification: 'self_claimed' }],
    });

    const { GET } = await import('../app/api/users/[username]/route');
    const res = await GET(new NextRequest('http://localhost/api/users/hiddenstudio'), {
      params: Promise.resolve({ username: 'hiddenstudio' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.partnerRosterVisible, false);
    assert.deepEqual(body.partners, []);
    assert.equal(body.email, undefined);
    assert.equal(body.passwordHash, undefined);
    assert.equal(String(owner._id).length, 24);
  });

  it('rejects javascript commercial CTA URLs', async () => {
    const User = (await import('../models/User')).default;
    await mongoose.connect(process.env.MONGODB_URI!);
    const user = await User.create({
      username: 'admaker',
      passwordHash: await bcrypt.hash('secret1', 4),
    });

    const { POST } = await import('../app/api/commercials/route');
    const res = await POST(
      new NextRequest('http://localhost/api/commercials', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader(user._id.toString(), user.username) },
        body: JSON.stringify({
          title: 'Spot',
          sponsorName: 'Brand',
          videoUrl: 'https://cdn.example/ad.mp4',
          ctaUrl: 'javascript:alert(1)',
        }),
      })
    );
    assert.equal(res.status, 400);
  });

  it('does not play another director’s commercial on a public screening', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const FeedItem = (await import('../models/FeedItem')).default;
    const Commercial = (await import('../models/Commercial')).default;
    await mongoose.connect(process.env.MONGODB_URI!);

    const victim = await User.create({
      username: 'victimdir',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const attacker = await User.create({
      username: 'attackerdir',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const stolen = await Commercial.create({
      userId: victim._id,
      title: 'Private spot',
      sponsorName: 'Victim Brand',
      videoUrl: 'https://cdn.example/stolen.mp4',
      ctaUrl: 'https://victim.example',
    });
    const project = await Project.create({
      userId: attacker._id,
      title: 'Stolen Break',
      type: 'film',
      logline: 'A cut that tries to borrow someone else’s ad.',
      shots: [{ id: 's1', number: 1, description: 'Open', duration: 5, videoUrl: 'https://cdn.example/s1.mp4' }],
      commercialBreaks: [{ id: 'b1', commercialId: stolen._id.toString(), slot: 'preroll', enabled: true, order: 0 }],
    });
    const feed = await FeedItem.create({
      projectId: project._id,
      creatorId: attacker._id,
      creatorUsername: attacker.username,
      title: project.title,
      logline: project.logline,
      previewClip: 'https://cdn.example/s1.mp4',
    });

    const { GET } = await import('../app/api/watch/[id]/route');
    const res = await GET(new NextRequest(`http://localhost/api/watch/${feed._id}`), {
      params: Promise.resolve({ id: feed._id.toString() }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const ads = (body.playlist || []).filter((clip: { kind: string }) => clip.kind === 'commercial');
    assert.equal(ads.length, 0);
    assert.equal((body.sponsors || []).length, 0);
  });

  it('atomically refuses to overspend trial tokens', async () => {
    const User = (await import('../models/User')).default;
    const { chargeTrialTokens, TrialCapError } = await import('../lib/trial-ledger');
    await mongoose.connect(process.env.MONGODB_URI!);
    const user = await User.create({
      username: 'trialuser',
      passwordHash: await bcrypt.hash('secret1', 4),
      trialTokensRemaining: 5,
      trialTokensGranted: 15,
      trialTokensUsed: 10,
    });

    await chargeTrialTokens(user._id.toString(), 5, { usd: 0.2 });
    await assert.rejects(
      () => chargeTrialTokens(user._id.toString(), 1, { usd: 0.04 }),
      (err: unknown) => err instanceof TrialCapError
    );
    const refreshed = await User.findById(user._id);
    assert.equal(refreshed?.trialTokensRemaining, 0);
  });

  it('returns 404 for a non-object project id instead of throwing', async () => {
    const User = (await import('../models/User')).default;
    await mongoose.connect(process.env.MONGODB_URI!);
    const user = await User.create({
      username: 'idcheck',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const { GET } = await import('../app/api/projects/[id]/route');
    const res = await GET(
      new NextRequest('http://localhost/api/projects/not-an-id', {
        headers: authHeader(user._id.toString(), user.username),
      }),
      { params: Promise.resolve({ id: 'not-an-id' }) }
    );
    assert.equal(res.status, 404);
  });
});
