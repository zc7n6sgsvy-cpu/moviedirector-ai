import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import {
  DEFAULT_DIRECTOR_CONTROLS,
  appendDirectorDirective,
  compileDirectorDirective,
  directorControlsSummary,
  directorTrainingPayload,
  hasDirectorOverrides,
  normalizeDirectorControls,
} from '../lib/director-controls';
import { generateFramePrompt, generateVideoPrompt } from '../lib/prompts';
import type { Project, Shot } from '../lib/types';

const ROOT = join(__dirname, '..');

const shot: Shot = {
  id: 's1',
  number: 1,
  description: 'Mara waits under the pier lamp.',
  camera: 'medium',
  duration: 6,
};

const project: Project = {
  id: 'p1',
  title: 'Harbor Lights',
  type: 'film',
  logline: 'A night crew keeps a failing pier open.',
  berserker: false,
  shots: [shot],
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'dev-secret-change-in-prod', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

describe('director controls compiler and prompt wiring', () => {
  it('defaults to Auto and compiles an empty directive', () => {
    assert.deepEqual(normalizeDirectorControls(undefined), DEFAULT_DIRECTOR_CONTROLS);
    assert.equal(hasDirectorOverrides(DEFAULT_DIRECTOR_CONTROLS), false);
    assert.equal(compileDirectorDirective(DEFAULT_DIRECTOR_CONTROLS, 'frame'), '');
    assert.equal(compileDirectorDirective({ cameraMotion: 'nope' }, 'video'), '');
    assert.equal(directorControlsSummary(DEFAULT_DIRECTOR_CONTROLS), 'Auto');
    const autoFrame = generateFramePrompt(project, shot);
    const autoVideo = generateVideoPrompt(project, shot);
    assert.equal(autoFrame.includes('Cinematography directive:'), false);
    assert.equal(autoVideo.includes('Cinematography directive:'), false);
  });

  it('compiles non-auto overrides into concise frame and video directives', () => {
    const controls = {
      cameraMotion: 'dolly_in',
      lensFraming: 'anamorphic',
      performanceEmotion: 'tension',
      visualLook: 'noir_contrast',
    };
    const frame = compileDirectorDirective(controls, 'frame');
    const video = compileDirectorDirective(controls, 'video');
    assert.match(frame, /Cinematography directive:/);
    assert.match(frame, /dolly-in key pose/);
    assert.match(video, /slow dolly in/);
    assert.match(video, /anamorphic widescreen/);
    assert.match(video, /held tension/);
    assert.match(video, /noir contrast/);
    assert.equal(frame.length < 280, true);
    assert.equal(directorTrainingPayload({ controls: DEFAULT_DIRECTOR_CONTROLS }), null);
    const training = directorTrainingPayload({ shotId: 's1', shotNumber: 1, controls, target: 'video' });
    assert.ok(training);
    assert.equal(training?.directorControls.cameraMotion, 'dolly_in');

    const directedShot = { ...shot, directorControls: controls };
    const directedProject = { ...project, shots: [directedShot] };
    assert.match(generateFramePrompt(directedProject, directedShot), /Cinematography directive:/);
    assert.match(generateVideoPrompt(directedProject, directedShot), /slow dolly in/);
    const already = appendDirectorDirective(`Base. ${video}`, controls, 'video');
    assert.equal(already.split('Cinematography directive:').length, 2);
  });

  it('wires shot cards, prompt builders, and training surfaces', () => {
    const page = readFileSync(join(ROOT, 'app/page.tsx'), 'utf8');
    const bar = readFileSync(join(ROOT, 'components/DirectorControlsBar.tsx'), 'utf8');
    const imageRoute = readFileSync(join(ROOT, 'app/api/generate/image/route.ts'), 'utf8');
    const videoRoute = readFileSync(join(ROOT, 'app/api/generate/video/route.ts'), 'utf8');
    assert.match(page, /DirectorControlsBar/);
    assert.match(page, /directorControls/);
    assert.match(page, /director_controls/);
    assert.match(bar, /Director Controls/);
    assert.match(bar, /Auto/);
    assert.match(imageRoute, /applyShotDirectorControls/);
    assert.match(videoRoute, /applyShotDirectorControls/);
    assert.match(imageRoute, /logTrainingEvent/);
    const banned = ['in', 'die'].join('');
    for (const text of [page, bar, imageRoute, videoRoute]) {
      assert.equal(text.toLowerCase().includes(banned), false);
    }
  });
});

describe('director controls training feedback API', () => {
  it('accepts director_controls edits and rejects unknown surfaces', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-in-prod';
    const { POST } = await import('../app/api/training/feedback/route');
    const denied = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ surface: 'director_controls', action: 'edit' }),
      })
    );
    assert.equal(denied.status, 401);

    const unknown = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeader('507f1f77bcf86cd799439011', 'directorone'),
        },
        body: JSON.stringify({ surface: 'not_a_surface', action: 'edit' }),
      })
    );
    assert.equal(unknown.status, 400);

    const demo = await POST(
      new NextRequest('http://localhost/api/training/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...authHeader('507f1f77bcf86cd799439011', 'directorone'),
        },
        body: JSON.stringify({
          surface: 'director_controls',
          action: 'edit',
          projectId: 'demo-night-ferry',
          isDemo: true,
          afterText: 'Dolly in · Anamorphic',
        }),
      })
    );
    assert.equal(demo.status, 200);
    const demoBody = await demo.json();
    assert.equal(demoBody.ok, true);
    assert.equal(demoBody.recorded, false);
  });
});
