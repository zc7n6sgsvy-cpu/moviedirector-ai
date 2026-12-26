import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import type { Project } from '../lib/types';

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'test-secret', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

function sampleProject(): Project {
  return {
    id: 'p1',
    title: 'Harbor',
    type: 'sitcom',
    logline: 'A night shift.',
    berserker: false,
    format: 'show',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generationSettings: { aspectRatio: '9:16' },
    episodes: [{ id: 'ep-1', number: 1, title: 'Pilot', sceneIds: ['sc-1'] }],
    scenes: [{ id: 'sc-1', number: 1, title: 'Open', shotIds: ['sh-1'], episodeId: 'ep-1' }],
    shots: [
      {
        id: 'sh-1',
        number: 1,
        description: 'Mara waits by the radio.',
        camera: 'Wide',
        duration: 5,
        sceneId: 'sc-1',
        episodeId: 'ep-1',
        imageUrl: 'https://cdn.example/still.jpg',
        characterIds: ['c1'],
      },
    ],
    characters: [{ id: 'c1', name: 'Mara', role: 'Lead', description: 'Night detective', referenceImageUrl: 'https://cdn.example/mara.jpg' }],
    environments: [{ id: 'e1', name: 'Alley', placeType: 'exterior', description: 'Wet brick', referenceImageUrl: 'https://cdn.example/alley.jpg' }],
    defaultEnvironmentId: 'e1',
    props: [{ id: 'pr1', name: 'Radio', plateUrl: 'https://cdn.example/radio.jpg' }],
  };
}

describe('phase 5 studio flow, hierarchy, planner, trial stills, banks, master render', () => {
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

  it('grants no unbacked stills by default, grants sponsored stills when vendor credits fund them, and deducts atomically', async () => {
    const { trialStillsGrant, trialStillUsd } = await import('../lib/trial-tokens');
    const { grantSignupTrialTokens, chargeTrialStills, TrialStillsCapError, reserveDailyTrialBudget } = await import('../lib/trial-ledger');
    const User = (await import('../models/User')).default;
    assert.equal(trialStillsGrant(), 0);
    delete process.env.VENDOR_FREE_SAMPLE_BUDGET_USD;
    const user = await User.create({
      username: 'stilluser',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    await grantSignupTrialTokens(user._id.toString());
    const unfunded = await User.findById(user._id);
    assert.equal(unfunded?.trialStillsRemaining ?? 0, 0);
    process.env.VENDOR_FREE_SAMPLE_BUDGET_USD = '5';
    await grantSignupTrialTokens(user._id.toString());
    delete process.env.VENDOR_FREE_SAMPLE_BUDGET_USD;
    const granted = await User.findById(user._id);
    assert.equal(granted?.trialStillsRemaining, 6);
    await reserveDailyTrialBudget(trialStillUsd());
    await chargeTrialStills(user._id.toString(), { usd: trialStillUsd() });
    const after = await User.findById(user._id);
    assert.equal(after?.trialStillsRemaining, 5);
    await User.findByIdAndUpdate(user._id, { $set: { trialStillsRemaining: 0 } });
    await assert.rejects(() => chargeTrialStills(user._id.toString(), { usd: trialStillUsd() }), (err: unknown) => err instanceof TrialStillsCapError);
  });

  it('keeps episode 2 on a clean shot list instead of mirroring episode 1', async () => {
    const { addEpisodeWithCleanSlate, shotsForEpisode } = await import('../lib/episode-hierarchy');
    const next = addEpisodeWithCleanSlate(sampleProject());
    const ep2 = next.episodes?.find((ep) => ep.number === 2);
    assert.ok(ep2);
    const ep1Shots = shotsForEpisode(next, 'ep-1');
    const ep2Shots = shotsForEpisode(next, ep2!.id);
    assert.equal(ep1Shots.length, 1);
    assert.ok(ep2Shots.length >= 1);
    assert.equal(ep2Shots.some((shot) => shot.id === 'sh-1'), false);
    assert.equal(ep2Shots.every((shot) => shot.episodeId === ep2!.id), true);
  });

  it('expands a locked still into wide, OTS, close-up, and insert coverage', async () => {
    const { expandFourShotCoverage } = await import('../lib/coverage');
    const next = expandFourShotCoverage(sampleProject(), 'sh-1');
    const coverage = next.shots.filter((shot) => shot.coverageOfShotId === 'sh-1');
    assert.deepEqual(
      coverage.map((shot) => shot.coverageKind),
      ['wide', 'ots', 'closeup', 'insert']
    );
    assert.equal(coverage.every((shot) => shot.sceneId === 'sc-1' && shot.imageUrl === 'https://cdn.example/still.jpg'), true);
  });

  it('plans 14 Grok 1.5 slots by role and resolves @mentions with first-frame index shift', async () => {
    const { planGrok15References } = await import('../lib/reference-planner');
    const { buildXaiVideoBody, imageTagOffset } = await import('../lib/video/xai-payload');
    const project = sampleProject();
    project.assetRig = {
      enabled: true,
      plates: Array.from({ length: 16 }, (_, i) => ({
        id: `p${i}`,
        kind: 'detail' as const,
        label: `Plate ${i}`,
        imageUrl: `https://cdn.example/plate-${i}.jpg`,
      })),
    };
    const plan = planGrok15References({
      project,
      shot: { ...project.shots[0], environmentId: 'e1', propIds: ['pr1'], description: '@Mara lifts @Radio in @Alley' },
      prompt: '@Character:Mara lifts @Prop:Radio in @Location:Alley',
    });
    assert.ok(plan.refs.length <= 14);
    assert.equal(plan.refs[0].role.startsWith('character_'), true);
    assert.match(plan.prompt, /Mara lifts Radio in Alley/);
    assert.equal(imageTagOffset(true), 1);
    assert.match(plan.lockBlock, /<IMAGE_1>/);

    const body = buildXaiVideoBody({
      prompt: plan.prompt,
      quality: 'final',
      imageUrl: 'https://cdn.example/still.jpg',
      referenceImages: [
        { fileId: 'file_abc12345', url: 'https://cdn.example/mara.jpg' },
        { url: 'https://cdn.example/alley.jpg' },
      ],
      aspectRatio: '9:16',
    });
    assert.equal(body.aspect_ratio, '9:16');
    assert.deepEqual((body.reference_images as Array<Record<string, string>>)[0], { file_id: 'file_abc12345' });
    assert.deepEqual((body.reference_images as Array<Record<string, string>>)[1], { url: 'https://cdn.example/alley.jpg' });
  });

  it('assembles a master episode plan with opener, commercials, and 9:16 canvas', async () => {
    const { buildMasterEpisodePlan } = await import('../lib/master-render');
    const project = sampleProject();
    project.commercialBreaks = [{ id: 'b1', commercialId: 'ad1', slot: 'preroll', enabled: true, order: 0 }];
    const plan = buildMasterEpisodePlan({
      project,
      episodeId: 'ep-1',
      commercials: [{ id: 'ad1', title: 'Harbor Tea', sponsorName: 'Harbor Tea', durationSec: 8, videoUrl: 'https://cdn.example/ad.mp4' }],
      includeOpener: true,
      includeCredits: true,
      crew: [{ name: 'A. Director', role: 'Director' }],
    });
    assert.equal(plan.aspectRatio, '9:16');
    assert.equal(plan.width, 1080);
    assert.equal(plan.height, 1920);
    assert.equal(plan.segments[0].kind, 'opener');
    assert.equal(plan.segments.some((segment) => segment.kind === 'commercial'), true);
    assert.equal(plan.segments.at(-1)?.kind, 'credits');
    assert.equal(plan.loudness.i, -16);
  });

  it('stores account banks in Mongo and imports local packs once', async () => {
    const User = (await import('../models/User')).default;
    const user = await User.create({
      username: 'bankuser',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const headers = { 'content-type': 'application/json', ...authHeader(user._id.toString(), user.username) };

    const { POST: createChar } = await import('../app/api/banks/characters/route');
    const created = await createChar(
      new NextRequest('http://localhost/api/banks/characters', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Mara Voss',
          plates: [{ role: 'front_neutral', imageUrl: 'https://cdn.example/mara.jpg' }],
          doNotChange: ['scar', 'trench'],
          voicePreset: 'eve',
        }),
      })
    );
    assert.equal(created.status, 200);

    const { POST: importBanks } = await import('../app/api/banks/import/route');
    const first = await importBanks(
      new NextRequest('http://localhost/api/banks/import', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          characters: [{ id: 'cp-1', name: 'Elias', lock: { referenceUrls: ['https://cdn.example/elias.jpg'], doNotChange: 'glasses' } }],
          environments: [{ id: 'ep-1', name: 'Archive', placeType: 'interior', lock: { referenceUrls: ['https://cdn.example/archive.jpg'] } }],
        }),
      })
    );
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.imported, true);

    const second = await importBanks(
      new NextRequest('http://localhost/api/banks/import', {
        method: 'POST',
        headers,
        body: JSON.stringify({ characters: [{ id: 'cp-2', name: 'ShouldNotImport', lock: { referenceUrls: ['https://cdn.example/x.jpg'] } }] }),
      })
    );
    const secondBody = await second.json();
    assert.equal(secondBody.alreadyImported, true);
    assert.equal(secondBody.characters.some((row: { name: string }) => row.name === 'ShouldNotImport'), false);
  });

  it('does not let publish overwrite the saved project cut with client shots', async () => {
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const user = await User.create({
      username: 'publisher',
      passwordHash: await bcrypt.hash('secret1', 4),
    });
    const project = await Project.create({
      userId: user._id,
      title: 'Saved Cut',
      type: 'film',
      logline: 'Keep the saved shots.',
      shots: [{ id: 'keep', number: 1, description: 'Saved', duration: 5, imageUrl: 'https://cdn.example/keep.jpg' }],
    });
    const { POST } = await import('../app/api/publish/route');
    const res = await POST(
      new NextRequest('http://localhost/api/publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeader(user._id.toString(), user.username) },
        body: JSON.stringify({
          projectId: project._id.toString(),
          shots: [{ id: 'hijack', number: 1, description: 'Hijack', duration: 5, imageUrl: 'https://cdn.example/hijack.jpg' }],
        }),
      })
    );
    assert.equal(res.status, 200);
    const refreshed = await Project.findById(project._id);
    assert.equal((refreshed?.shots as Array<{ id: string }>)[0].id, 'keep');
  });

  it('maps the five studio steps onto existing workspace tabs', async () => {
    const { STUDIO_STEPS, stepForTab } = await import('../lib/studio-flow');
    assert.equal(STUDIO_STEPS.length, 5);
    assert.equal(STUDIO_STEPS[0].label, 'Concept & Script');
    assert.equal(STUDIO_STEPS[4].label, 'Render & Publish');
    assert.equal(stepForTab('chars').id, 2);
    assert.equal(stepForTab('ads').id, 4);
  });
});
