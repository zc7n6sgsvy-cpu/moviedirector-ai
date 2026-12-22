import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import {
  isDpoReady,
  isSftReady,
  logTrainingEvent,
  sanitizeForTraining,
  sessionHashForUser,
  shouldSkipTrainingLog,
  toDpoJsonlLine,
  toPublicTrainingEvent,
  toSftJsonlLine,
  type TrainingEventRecord,
} from '../lib/training-data';

function sampleGeneration(overrides: Partial<TrainingEventRecord> = {}): TrainingEventRecord {
  return {
    schemaVersion: '1.0',
    eventId: 'evt-1',
    createdAt: '2026-12-22T00:00:00.000Z',
    sessionHash: 'abc123',
    surface: 'script_presets',
    eventType: 'generation',
    mode: 'generate',
    presetId: 'micro-drama-cliffhanger',
    scope: 'episode',
    model: 'grok-4',
    promptVersion: 'script-presets-1.0',
    input: {
      system: 'You are the showrunner.',
      user: 'Sentence: a nurse hears her name.',
    },
    output: { title: 'Night Chart', logline: 'The chart already knows her.' },
    latencyMs: 42,
    ...overrides,
  };
}

describe('training data sanitization and formatters', () => {
  it('redacts emails, phone numbers, and URL query secrets', () => {
    const raw =
      'Mail mara@studio.test or call 415-555-0199. Asset https://cdn.example.com/clip.mp4?token=sekrit&sig=abcd&keep=1';
    const clean = sanitizeForTraining(raw);
    assert.equal(clean.includes('mara@studio.test'), false);
    assert.equal(clean.includes('415-555-0199'), false);
    assert.equal(clean.includes('sekrit'), false);
    assert.equal(clean.includes('abcd'), false);
    assert.match(clean, /\[redacted-email\]/);
    assert.match(clean, /\[redacted-phone\]/);
    assert.match(clean, /keep=1/);
  });

  it('builds a standard SFT chat JSONL line', () => {
    const line = toSftJsonlLine(sampleGeneration());
    assert.ok(line);
    const parsed = JSON.parse(line!);
    assert.equal(parsed.messages.length, 3);
    assert.equal(parsed.messages[0].role, 'system');
    assert.equal(parsed.messages[1].role, 'user');
    assert.equal(parsed.messages[2].role, 'assistant');
    assert.equal(parsed.metadata.surface, 'script_presets');
    assert.equal(parsed.metadata.sessionHash, 'abc123');
    assert.equal(isSftReady(sampleGeneration()), true);
  });

  it('builds a DPO pair from a director edit', () => {
    const event = sampleGeneration({
      eventType: 'feedback',
      feedback: {
        action: 'edit',
        beforeText: 'She waits in the hall.',
        afterText: 'She waits in the hall, chart already open.',
        rejectedOutput: 'She waits in the hall.',
        chosenOutput: 'She waits in the hall, chart already open.',
      },
    });
    const line = toDpoJsonlLine(event);
    assert.ok(line);
    const parsed = JSON.parse(line!);
    assert.equal(parsed.prompt.includes('nurse'), true);
    assert.equal(parsed.chosen.includes('chart already open'), true);
    assert.equal(parsed.rejected, 'She waits in the hall.');
    assert.equal(isDpoReady(event), true);
  });

  it('skips opted-out directors and demo sessions', () => {
    assert.equal(shouldSkipTrainingLog({ trainingDataOptOut: true }), true);
    assert.equal(shouldSkipTrainingLog({ isDemo: true }), true);
    assert.equal(shouldSkipTrainingLog({ projectId: 'demo-night-ferry' }), true);
    assert.equal(shouldSkipTrainingLog({ trainingDataOptOut: false, projectId: '507f1f77bcf86cd799439011' }), false);
  });

  it('hashes the user id without leaking the raw id', () => {
    process.env.JWT_SECRET = 'test-secret';
    const hash = sessionHashForUser('507f1f77bcf86cd799439011');
    assert.equal(hash.length, 64);
    assert.equal(hash.includes('507f1f77bcf86cd799439011'), false);
    assert.equal(hash, sessionHashForUser('507f1f77bcf86cd799439011'));
  });
});

describe('training data logging, opt-out, and admin export', () => {
  let mongod: MongoMemoryServer;
  let userId: string;
  let token: string;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    process.env.ADMIN_OPS_TOKEN = 'ops-test-key';
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const user = await User.create({
      username: 'directorone',
      passwordHash: 'hash',
      email: 'directorone@studio.test',
    });
    userId = user._id.toString();
    token = jwt.sign({ userId, username: 'directorone' }, 'test-secret');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('does not throw and skips opted-out or demo logging', async () => {
    const skippedOptOut = await logTrainingEvent({
      userId,
      trainingDataOptOut: true,
      surface: 'script_presets',
      eventType: 'generation',
      input: { user: 'hello' },
      output: { text: 'world' },
    });
    const skippedDemo = await logTrainingEvent({
      userId,
      isDemo: true,
      surface: 'first_ad',
      eventType: 'generation',
      input: { user: 'hello' },
      output: { text: 'world' },
    });
    assert.equal(skippedOptOut, false);
    assert.equal(skippedDemo, false);

    const AgentTrainingEvent = (await import('../models/AgentTrainingEvent')).default;
    assert.equal(await AgentTrainingEvent.countDocuments({}), 0);
  });

  it('stores a sanitized generation and never writes raw identity fields', async () => {
    const written = await logTrainingEvent({
      userId,
      surface: 'narrative_engine',
      eventType: 'generation',
      mode: 'amplify',
      input: {
        system: 'Elevate the story.',
        user: 'Contact mara@studio.test about 415-555-0100',
      },
      output: { title: 'Night Chart' },
    });
    assert.equal(written, true);
    const AgentTrainingEvent = (await import('../models/AgentTrainingEvent')).default;
    const doc = await AgentTrainingEvent.findOne({ surface: 'narrative_engine' }).lean();
    assert.ok(doc);
    const publicEvent = toPublicTrainingEvent(doc!);
    const dumped = JSON.stringify(publicEvent);
    assert.equal(dumped.includes(userId), false);
    assert.equal(dumped.includes('directorone'), false);
    assert.equal(dumped.includes('mara@studio.test'), false);
    assert.equal(dumped.includes('415-555-0100'), false);
    assert.equal(publicEvent.sessionHash, sessionHashForUser(userId));
  });

  it('records authenticated feedback and skips demo sessions', async () => {
    const { POST } = await import('../app/api/training/feedback/route');
    const unauth = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ surface: 'pro_beats', action: 'lock_beat' }),
      })
    );
    assert.equal(unauth.status, 401);

    const demo = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          surface: 'pro_beats',
          action: 'lock_beat',
          projectId: 'demo-night-ferry',
          lockedBeatIds: ['cold-open'],
        }),
      })
    );
    assert.equal(demo.status, 200);
    const demoBody = await demo.json();
    assert.equal(demoBody.recorded, false);

    const ok = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          surface: 'pro_beats',
          action: 'edit',
          beforeText: 'Old beat',
          afterText: 'New beat with a harder turn',
          chosenOutput: 'New beat with a harder turn',
          rejectedOutput: 'Old beat',
          input: { user: 'Tighten the cold open' },
        }),
      })
    );
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.equal(okBody.recorded, true);
  });

  it('gates admin export and stats behind the ops bearer key', async () => {
    const { GET: exportGet } = await import('../app/api/admin/training-data/export/route');
    const { GET: statsGet } = await import('../app/api/admin/training-data/stats/route');

    const deniedExport = await exportGet(new NextRequest('http://localhost/api/admin/training-data/export'));
    const deniedStats = await statsGet(new NextRequest('http://localhost/api/admin/training-data/stats'));
    assert.equal(deniedExport.status, 401);
    assert.equal(deniedStats.status, 401);

    const userDenied = await exportGet(
      new NextRequest('http://localhost/api/admin/training-data/export', {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    assert.equal(userDenied.status, 401);

    const exported = await exportGet(
      new NextRequest('http://localhost/api/admin/training-data/export?format=raw&limit=20', {
        headers: { authorization: 'Bearer ops-test-key' },
      })
    );
    assert.equal(exported.status, 200);
    assert.match(exported.headers.get('content-type') || '', /application\/x-ndjson/);
    assert.match(exported.headers.get('content-disposition') || '', /attachment/);
    const raw = await exported.text();
    assert.equal(raw.includes(userId), false);
    assert.equal(raw.includes('directorone@studio.test'), false);
    assert.equal(raw.includes('mara@studio.test'), false);
    assert.ok(raw.trim().length > 0);

    const sft = await exportGet(
      new NextRequest('http://localhost/api/admin/training-data/export?format=sft', {
        headers: { authorization: 'Bearer ops-test-key' },
      })
    );
    const sftText = await sft.text();
    const sftLine = JSON.parse(sftText.trim().split('\n')[0]);
    assert.equal(sftLine.messages[0].role, 'system');

    const dpo = await exportGet(
      new NextRequest('http://localhost/api/admin/training-data/export?format=dpo', {
        headers: { authorization: 'Bearer ops-test-key' },
      })
    );
    const dpoText = await dpo.text();
    const dpoLine = JSON.parse(dpoText.trim().split('\n')[0]);
    assert.ok(dpoLine.chosen);
    assert.ok(dpoLine.rejected);

    const stats = await statsGet(
      new NextRequest('http://localhost/api/admin/training-data/stats', {
        headers: { authorization: 'Bearer ops-test-key' },
      })
    );
    assert.equal(stats.status, 200);
    const body = await stats.json();
    assert.ok(body.totalEvents >= 2);
    assert.ok(body.bySurface.narrative_engine >= 1);
    assert.ok(body.byEventType.generation >= 1);
    assert.ok(body.byEventType.feedback >= 1);
    assert.ok(body.sftReadyCount >= 1);
    assert.ok(body.dpoReadyPairCount >= 1);
  });

  it('honors trainingDataOptOut on the profile update route', async () => {
    const { PATCH, GET } = await import('../app/api/users/me/route');
    const patched = await PATCH(
      new NextRequest('http://localhost/api/users/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ trainingDataOptOut: true }),
      })
    );
    assert.equal(patched.status, 200);
    const patchedBody = await patched.json();
    assert.equal(patchedBody.trainingDataOptOut, true);

    const me = await GET(
      new NextRequest('http://localhost/api/users/me', {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    const meBody = await me.json();
    assert.equal(meBody.trainingDataOptOut, true);

    const skipped = await logTrainingEvent({
      userId,
      surface: 'script_presets',
      eventType: 'generation',
      input: { user: 'after opt out' },
      output: { text: 'should not store' },
    });
    assert.equal(skipped, false);
  });
});
