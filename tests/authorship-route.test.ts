import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import { verifyAuthorshipManifest } from '../lib/authorship-trail';
import type { AuthorshipManifest } from '../lib/authorship-types';

describe('authorship trail export and starter template routes', () => {
  let mongod: MongoMemoryServer;
  let token: string;
  let userId: string;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const user = await User.create({
      username: 'mara',
      passwordHash: 'hash',
      studioName: 'Voss Pictures',
      crew: [{ name: 'Elias Quinn', role: 'Archive' }],
      plan: 'free',
    });
    userId = user._id.toString();
    token = jwt.sign({ userId, username: 'mara' }, 'test-secret');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('exports a verifiable manifest for the owning studio', async () => {
    const { POST } = await import('../app/api/projects/route');
    const created = await POST(
      new NextRequest('http://localhost/api/projects', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Night Ferry', type: 'film', logline: 'A crossing.', format: 'movie' }),
      })
    );
    assert.equal(created.status, 200);
    const project = await created.json();
    assert.ok(project.id);

    const { GET } = await import('../app/api/projects/[id]/authorship-trail/route');
    const exported = await GET(new NextRequest(`http://localhost/api/projects/${project.id}/authorship-trail`, {
      headers: { authorization: `Bearer ${token}` },
    }), { params: Promise.resolve({ id: project.id }) });
    assert.equal(exported.status, 200);
    const manifest = (await exported.json()) as AuthorshipManifest;
    assert.equal(manifest.studio.studioName, 'Voss Pictures');
    assert.equal(manifest.crew[0].name, 'Elias Quinn');
    assert.ok(manifest.events.some((event) => event.type === 'project_created'));
    assert.equal(manifest.fingerprint.algorithm, 'SHA-256');
    assert.equal(verifyAuthorshipManifest(manifest), true);

    const again = await GET(new NextRequest(`http://localhost/api/projects/${project.id}/authorship-trail`, {
      headers: { authorization: `Bearer ${token}` },
    }), { params: Promise.resolve({ id: project.id }) });
    const manifestAgain = (await again.json()) as AuthorshipManifest;
    assert.equal(manifestAgain.fingerprint.value, manifest.fingerprint.value);
  });

  it('creates the starter show with trail events, lock slots, and a mid-roll', async () => {
    const { POST } = await import('../app/api/onboarding/starter/route');
    const res = await POST(
      new NextRequest('http://localhost/api/onboarding/starter', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.project.format, 'show');
    assert.equal(body.project.scenes.length, 3);
    assert.equal(body.project.shots.length, 3);
    assert.equal(body.project.commercialBreaks[0].slot, 'midroll');
    assert.ok(body.project.assetRig.plates.length >= 5);
    assert.ok(body.commercialId);

    const { GET } = await import('../app/api/projects/[id]/authorship-trail/route');
    const exported = await GET(
      new NextRequest(`http://localhost/api/projects/${body.project.id}/authorship-trail`, {
        headers: { authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ id: body.project.id }) }
    );
    const manifest = (await exported.json()) as AuthorshipManifest;
    const types = manifest.events.map((event) => event.type);
    assert.ok(types.includes('starter_template_applied'));
    assert.ok(types.includes('plate_attached'));
    assert.ok(types.includes('commercial_break_attached'));
    assert.equal(verifyAuthorshipManifest(manifest), true);
  });

  it('serves a public trail for a published watch title', async () => {
    const Project = (await import('../models/Project')).default;
    const FeedItem = (await import('../models/FeedItem')).default;
    const project = await Project.findOne({ userId, title: 'Night Ferry' });
    assert.ok(project);
    project.isPublic = true;
    await project.save();
    const feed = await FeedItem.create({
      projectId: project._id,
      creatorId: userId,
      creatorUsername: 'mara',
      title: project.title,
      logline: project.logline,
      previewClip: 'https://cdn.example/ferry.jpg',
    });

    const { GET } = await import('../app/api/watch/[id]/authorship-trail/route');
    const res = await GET(new NextRequest(`http://localhost/api/watch/${feed._id}/authorship-trail`), {
      params: Promise.resolve({ id: feed._id.toString() }),
    });
    assert.equal(res.status, 200);
    const manifest = (await res.json()) as AuthorshipManifest;
    assert.equal(manifest.published, true);
    assert.equal(verifyAuthorshipManifest(manifest), true);
  });

  it('does not export another studio’s private trail or an unpublished public trail', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const FeedItem = (await import('../models/FeedItem')).default;
    const other = await User.create({ username: 'otherdir', passwordHash: 'hash', plan: 'free' });
    const otherToken = jwt.sign({ userId: other._id.toString(), username: 'otherdir' }, 'test-secret');
    const project = await Project.findOne({ userId, title: 'Night Ferry' });
    assert.ok(project);

    const { GET } = await import('../app/api/projects/[id]/authorship-trail/route');
    const stolen = await GET(
      new NextRequest(`http://localhost/api/projects/${project._id}/authorship-trail`, {
        headers: { authorization: `Bearer ${otherToken}` },
      }),
      { params: Promise.resolve({ id: project._id.toString() }) }
    );
    assert.equal(stolen.status, 404);

    const invalid = await GET(
      new NextRequest('http://localhost/api/projects/not-an-id/authorship-trail', {
        headers: { authorization: `Bearer ${token}` },
      }),
      { params: Promise.resolve({ id: 'not-an-id' }) }
    );
    assert.equal(invalid.status, 400);

    const hiddenProject = await Project.create({
      userId,
      title: 'Unpublished Cut',
      type: 'film',
      logline: 'Not for the public ledger.',
      isPublic: false,
    });
    const hiddenFeed = await FeedItem.create({
      projectId: hiddenProject._id,
      creatorId: userId,
      creatorUsername: 'mara',
      title: hiddenProject.title,
      logline: hiddenProject.logline,
      previewClip: 'https://cdn.example/hidden.jpg',
    });
    const { GET: watchTrail } = await import('../app/api/watch/[id]/authorship-trail/route');
    const hidden = await watchTrail(new NextRequest(`http://localhost/api/watch/${hiddenFeed._id}/authorship-trail`), {
      params: Promise.resolve({ id: hiddenFeed._id.toString() }),
    });
    assert.equal(hidden.status, 404);
  });
});
