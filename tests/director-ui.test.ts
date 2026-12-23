import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DirectorControlsBar from '../components/DirectorControlsBar';
import EpisodeReadinessChecklist from '../components/EpisodeReadinessChecklist';
import type { Project } from '../lib/types';

const project: Project = {
  id: 'p1',
  title: 'Harbor Lights',
  type: 'film',
  logline: 'A night crew keeps a failing pier open.',
  berserker: false,
  shots: [
    {
      id: 's1',
      number: 1,
      description: 'Wide pier',
      camera: 'wide',
      duration: 5,
      imageUrl: 'https://cdn.example/1.jpg',
    },
    {
      id: 's2',
      number: 2,
      description: 'Close lamp',
      camera: 'close',
      duration: 4,
      imageUrl: 'https://cdn.example/2.jpg',
      videoUrl: 'https://cdn.example/2.mp4',
    },
  ],
  createdAt: '2026-12-23T00:00:00.000Z',
  updatedAt: '2026-12-23T00:00:00.000Z',
};

describe('director controls and episode readiness UI', () => {
  it('renders a collapsed Auto Director Controls bar', () => {
    const html = renderToStaticMarkup(
      createElement(DirectorControlsBar, {
        value: undefined,
        onChange: () => undefined,
      })
    );
    assert.match(html, /Director Controls/);
    assert.match(html, /Auto/);
    assert.equal(html.includes('Wide 24mm'), false);
    assert.equal(html.includes('<select'), false);
  });

  it('shows override summary on the collapsed bar', () => {
    const html = renderToStaticMarkup(
      createElement(DirectorControlsBar, {
        value: {
          cameraMotion: 'handheld',
          lensFraming: 'auto',
          performanceEmotion: 'deadpan',
          visualLook: 'auto',
        },
        onChange: () => undefined,
      })
    );
    assert.match(html, /Handheld/);
    assert.match(html, /Deadpan/);
  });

  it('renders Episode Readiness counts and still-only hints', () => {
    const html = renderToStaticMarkup(
      createElement(EpisodeReadinessChecklist, {
        project,
        brandWatermark: { enabled: false },
        renderWatermarkOn: false,
      })
    );
    assert.match(html, /Episode Readiness/);
    assert.match(html, /1\/2 clips ready/);
    assert.match(html, /1 still-only/);
    assert.match(html, /Brand Watermark/);
  });
});
