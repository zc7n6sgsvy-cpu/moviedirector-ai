import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import {
  FIRST_AD_KNOWLEDGE,
  FIRST_AD_STARTER_QUESTIONS,
  fallbackFirstAdAnswer,
  knowledgeCoversRequiredSurfaces,
  matchFirstAdKnowledge,
} from '../lib/first-ad-knowledge';

const ROOT = join(__dirname, '..');

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'dev-secret-change-in-prod', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

describe('First AD product knowledge and ask route', () => {
  const previousKey = process.env.XAI_API_KEY;

  before(() => {
    delete process.env.XAI_API_KEY;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-prod';
  });

  after(() => {
    if (previousKey) process.env.XAI_API_KEY = previousKey;
  });

  it('covers the real studio surfaces and starter questions', () => {
    assert.equal(FIRST_AD_KNOWLEDGE.length >= 8, true);
    assert.equal(knowledgeCoversRequiredSurfaces(), true);
    assert.deepEqual([...FIRST_AD_STARTER_QUESTIONS], [
      'What does 4-Shot Coverage do?',
      'Where are my videos?',
      'How does Brand Watermark work?',
    ]);
    const blob = JSON.stringify(FIRST_AD_KNOWLEDGE);
    assert.equal(/\bindie\b/i.test(blob), false);
    assert.match(matchFirstAdKnowledge('What does 4-Shot Coverage do?').answer, /wide, over-the-shoulder, close-up, and insert/);
    assert.match(matchFirstAdKnowledge('Where do my animated clips go?').answer, /Watch in Screening Room/);
    assert.match(matchFirstAdKnowledge('Where are my videos?').answer, /Watch Videos/);
    assert.match(matchFirstAdKnowledge('How do I see the whole episode / movie?').answer, /Full Episode/);
    assert.match(matchFirstAdKnowledge('How do I see the whole episode / movie?').answer, /Full Movie/);
    assert.match(matchFirstAdKnowledge('How does Brand Watermark work?').answer, /16:9 preview/);
    assert.match(matchFirstAdKnowledge('How do Director Controls work?').answer, /camera motion/);
    assert.match(matchFirstAdKnowledge('What does Episode Readiness check?').answer, /still-only/);
    assert.match(matchFirstAdKnowledge('Which video engines are available?').answer, /Seedance 2.6/);
    assert.match(matchFirstAdKnowledge('Which video engines are available?').answer, /Muse Video 2/);
    assert.match(matchFirstAdKnowledge('Which video engines are available?').answer, /Wan 3.0 Prime/);
    assert.match(fallbackFirstAdAnswer('runtime 7m quote', { projectTitle: 'Harbor' }), /7m Web Episode/);
    assert.match(matchFirstAdKnowledge('how do I edit a shot?').answer, /Native Editor/);
    assert.match(matchFirstAdKnowledge('where do I change one part of a video?').answer, /Shot Strip/);
    assert.match(matchFirstAdKnowledge('how do I compare before\/after?').answer, /Split Slider/);
  });

  it('ask route falls back without XAI_API_KEY and guards auth plus length', async () => {
    const { POST } = await import('../app/api/first-ad/ask/route');

    const unauth = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'What does 4-Shot Coverage do?' }),
      })
    );
    assert.equal(unauth.status, 401);

    const tooLong = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'x'.repeat(501),
          isDemo: true,
          projectId: 'demo-night-ferry',
        }),
      })
    );
    assert.equal(tooLong.status, 400);

    const demo = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: 'Where are my videos?',
          isDemo: true,
          projectId: 'demo-night-ferry',
          context: {
            projectTitle: 'THE LAST PITCH',
            projectType: 'sitcom',
            viewLabel: 'workspace',
            stationLabel: 'Generate',
            shotLabel: 'Shot 1',
          },
        }),
      })
    );
    assert.equal(demo.status, 200);
    const demoBody = await demo.json();
    assert.equal(demoBody.ok, true);
    assert.equal(demoBody.source, 'fallback');
    assert.match(demoBody.answer, /Watch Videos/);
    assert.match(demoBody.answer, /THE LAST PITCH/);

    const signed = await POST(
      new NextRequest('http://localhost/api/first-ad/ask', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeader('507f1f77bcf86cd799439011', 'directorone'),
        },
        body: JSON.stringify({
          question: 'How does Brand Watermark work?',
          context: { viewLabel: 'profile' },
        }),
      })
    );
    assert.equal(signed.status, 200);
    const signedBody = await signed.json();
    assert.equal(signedBody.source, 'fallback');
    assert.match(signedBody.answer, /Brand Watermark/);

    const routeSrc = readFileSync(join(ROOT, 'app/api/first-ad/ask/route.ts'), 'utf8');
    assert.match(routeSrc, /completeText/);
    assert.match(routeSrc, /logTrainingEvent/);
    assert.match(routeSrc, /fallbackFirstAdAnswer/);
  });
});
