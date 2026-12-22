import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import {
  analyzeProjectForCoach,
  buildReadinessSummary,
  parseCreativeIdeasFromModel,
  recommendNextStep,
} from '../lib/first-ad-coach';

const ROOT = join(__dirname, '..');

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'dev-secret-change-in-prod', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

const SAMPLE = {
  title: 'Harbor Lights',
  type: 'sitcom',
  logline: 'A night crew keeps a failing pier open with one working lamp.',
  format: 'show',
  generationSettings: { runtimeMinutes: 12, beatsLocked: false },
  characters: [{ id: 'c1' }, { id: 'c2' }],
  scenes: [
    { id: 'sc1', shotIds: ['s1', 's2', 's3'] },
    { id: 'sc2', shotIds: ['s4', 's5', 's6'] },
  ],
  shots: [
    { id: 's1', number: 1, sceneId: 'sc1', imageUrl: 'https://cdn.example/1.jpg', videoUrl: 'https://cdn.example/1.mp4' },
    { id: 's2', number: 2, sceneId: 'sc1', imageUrl: 'https://cdn.example/2.jpg' },
    { id: 's3', number: 3, sceneId: 'sc1', imageUrl: 'https://cdn.example/3.jpg' },
    { id: 's4', number: 4, sceneId: 'sc2', imageUrl: 'https://cdn.example/4.jpg' },
    { id: 's5', number: 5, sceneId: 'sc2' },
    { id: 's6', number: 6, sceneId: 'sc2' },
  ],
};

describe('First AD v2 project coach', () => {
  const previousKey = process.env.XAI_API_KEY;

  before(() => {
    delete process.env.XAI_API_KEY;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-prod';
  });

  after(() => {
    if (previousKey) process.env.XAI_API_KEY = previousKey;
  });

  it('computes readiness, next step, and 3 deterministic ideas from project state', () => {
    const readiness = buildReadinessSummary(SAMPLE);
    assert.equal(readiness.summary, '4/6 frames ready · 1/6 clips animated · 1 scene un-animated');
    const next = recommendNextStep(SAMPLE);
    assert.equal(next.action, 'open-storyboard');
    assert.equal(next.shotId, 's5');
    const report = analyzeProjectForCoach(SAMPLE);
    assert.equal(report.ideas.length, 3);
    assert.match(report.ideas[0], /Harbor Lights|pier|logline|visual runner/i);
    assert.equal(report.castCount, 2);

    const fusionNext = recommendNextStep({
      title: 'Steel Amber',
      type: 'brand-fusion',
      shots: [{ id: 's1', number: 1 }],
      brandFusion: { brandA: { name: 'A', assets: [] }, brandB: { name: 'B', assets: [] } },
    });
    assert.equal(fusionNext.action, 'open-fusion');

    const animate = recommendNextStep({
      ...SAMPLE,
      shots: SAMPLE.shots.map((shot) => ({ ...shot, imageUrl: shot.imageUrl || 'https://cdn.example/x.jpg' })),
    });
    assert.equal(animate.action, 'animate-next-shot');

    const parsed = parseCreativeIdeasFromModel('1. Open on the lamp.\n2. Pay off the pier runner.\n3. Hold the last stare.', [
      'a',
      'b',
      'c',
    ]);
    assert.equal(parsed[0], 'Open on the lamp.');
  });

  it('coach and ideas actions fall back without XAI_API_KEY and keep Q&A intact', async () => {
    const { POST } = await import('../app/api/first-ad/ask/route');

    const coach = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'coach',
          isDemo: true,
          projectId: 'demo-night-ferry',
          project: SAMPLE,
        }),
      })
    );
    assert.equal(coach.status, 200);
    const coachBody = await coach.json();
    assert.equal(coachBody.ok, true);
    assert.equal(coachBody.source, 'fallback');
    assert.equal(coachBody.readinessSummary, '4/6 frames ready · 1/6 clips animated · 1 scene un-animated');
    assert.equal(coachBody.nextStep.action, 'open-storyboard');

    const ideas = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeader('507f1f77bcf86cd799439011', 'directorone'),
        },
        body: JSON.stringify({
          action: 'ideas',
          projectId: 'demo-night-ferry',
          isDemo: true,
          project: SAMPLE,
        }),
      })
    );
    assert.equal(ideas.status, 200);
    const ideasBody = await ideas.json();
    assert.equal(ideasBody.ideas.length, 3);
    assert.equal(ideasBody.source, 'fallback');

    const ask = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'How does Brand Watermark work?',
          isDemo: true,
          projectId: 'demo-night-ferry',
        }),
      })
    );
    assert.equal(ask.status, 200);
    const askBody = await ask.json();
    assert.match(askBody.answer, /Brand Watermark/);
  });

  it('wires coach pills, Jump there, training logs, and banned-copy guards', () => {
    const bar = readFileSync(join(ROOT, 'components/FirstADBar.tsx'), 'utf8');
    assert.match(bar, /Coach Next Step/);
    assert.match(bar, /Pitch 3 Ideas/);
    assert.match(bar, /Jump there/);
    const route = readFileSync(join(ROOT, 'app/api/first-ad/ask/route.ts'), 'utf8');
    assert.match(route, /analyzeProjectForCoach/);
    assert.match(route, /completeText/);
    assert.match(route, /logTrainingEvent/);
    const files = [
      'lib/first-ad-coach.ts',
      'components/FirstADBar.tsx',
      'app/api/first-ad/ask/route.ts',
    ];
    const banned = ['in', 'die'].join('');
    const bannedStudio = ['mint', 'anime'].join('');
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(text.toLowerCase().includes(banned), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudio), false, file);
    }
  });
});
