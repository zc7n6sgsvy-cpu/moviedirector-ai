import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspectEpisodeReadiness } from '../lib/episode-readiness';

const ROOT = join(__dirname, '..');

describe('episode readiness report', () => {
  it('counts clips, still-only shots, missing refs, and watermark status', () => {
    const report = inspectEpisodeReadiness({
      type: 'sitcom',
      scenes: [
        { id: 'sc1', number: 1, title: 'Cold open', shotIds: ['s1', 's2'] },
        { id: 'sc2', number: 2, title: 'Tag', shotIds: ['s3'] },
      ],
      characters: [
        { id: 'c1', name: 'Alex', role: 'Lead', description: 'Lead', referenceImageUrl: 'https://cdn.example/alex.jpg' },
        { id: 'c2', name: 'Jordan', role: 'Friend', description: 'Friend' },
      ],
      environments: [{ id: 'e1', name: 'Pier', placeType: 'ext', description: 'Night pier' }],
      shots: [
        {
          id: 's1',
          number: 1,
          sceneId: 'sc1',
          imageUrl: 'https://cdn.example/1.jpg',
          videoUrl: 'https://cdn.example/1.mp4',
          characterIds: ['c1'],
          environmentId: 'e1',
        },
        {
          id: 's2',
          number: 2,
          sceneId: 'sc1',
          imageUrl: 'https://cdn.example/2.jpg',
          characterIds: ['c2'],
        },
        { id: 's3', number: 3, sceneId: 'sc2' },
      ],
      brandWatermark: { enabled: true },
      renderWatermarkOn: true,
    });

    assert.equal(report.shotCount, 3);
    assert.equal(report.readyCount, 1);
    assert.equal(report.stillOnlyCount, 1);
    assert.equal(report.missingFrameCount, 1);
    assert.equal(report.sceneCount, 2);
    assert.equal(report.watermark.status, 'missing');
    assert.equal(report.readyToRender, false);
    assert.ok(report.missingRefWarnings.some((row) => row.kind === 'still_only' && row.shotId === 's2'));
    assert.ok(report.missingRefWarnings.some((row) => row.kind === 'missing_frame' && row.shotId === 's3'));
    assert.ok(report.missingRefWarnings.some((row) => row.kind === 'missing_cast_ref'));
    assert.ok(report.missingRefWarnings.some((row) => row.kind === 'missing_location_ref'));
    assert.ok(report.hints.length >= 1);
    assert.equal(report.scenes[0].stillOnlyCount, 1);
  });

  it('marks a fully covered episode ready and reports watermark on', () => {
    const report = inspectEpisodeReadiness({
      type: 'film',
      shots: [
        {
          id: 's1',
          number: 1,
          imageUrl: 'https://cdn.example/1.jpg',
          videoUrl: 'https://cdn.example/1.mp4',
          characterIds: ['c1'],
          environmentId: 'e1',
        },
      ],
      characters: [
        { id: 'c1', name: 'Mara', role: 'Lead', description: 'Lead', referenceImageUrl: 'https://cdn.example/mara.jpg' },
      ],
      environments: [
        { id: 'e1', name: 'Hall', placeType: 'int', description: 'Hall', referenceImageUrl: 'https://cdn.example/hall.jpg' },
      ],
      brandWatermark: {
        enabled: true,
        imageUrl: 'https://cdn.example/logo.png',
        position: 'bottom-right',
        opacity: 0.75,
        scale: 0.15,
      },
      renderWatermarkOn: true,
    });
    assert.equal(report.readyCount, 1);
    assert.equal(report.stillOnlyCount, 0);
    assert.equal(report.watermark.status, 'on');
    assert.equal(report.readyToRender, true);
  });

  it('warns when Brand Fusion plates are missing', () => {
    const report = inspectEpisodeReadiness({
      type: 'brand-fusion',
      brandFusion: { brandA: { name: 'A', assets: [] }, brandB: { name: 'B', assets: [] } },
      shots: [{ id: 's1', number: 1, imageUrl: 'https://cdn.example/1.jpg', videoUrl: 'https://cdn.example/1.mp4' }],
    });
    assert.ok(report.missingRefWarnings.some((row) => row.kind === 'missing_fusion_plates'));
    assert.equal(report.readyToRender, false);
  });

  it('surfaces the checklist above full-episode render triggers', () => {
    const deck = readFileSync(join(ROOT, 'components/ProductionControlDeck.tsx'), 'utf8');
    const page = readFileSync(join(ROOT, 'app/page.tsx'), 'utf8');
    const ui = readFileSync(join(ROOT, 'components/EpisodeReadinessChecklist.tsx'), 'utf8');
    assert.match(deck, /EpisodeReadinessChecklist/);
    assert.match(deck, /Render Whole Episode/);
    assert.ok(deck.indexOf('EpisodeReadinessChecklist') < deck.indexOf('Render Whole Episode'));
    assert.match(page, /EpisodeReadinessChecklist/);
    assert.match(ui, /warning.kind !== 'watermark'/);
    const readiness = readFileSync(join(ROOT, 'lib/episode-readiness.ts'), 'utf8');
    assert.equal(readiness.includes("hints.push(watermark.label)"), false);
    assert.match(page, /Render Master Episode/);
    assert.match(ui, /Episode Readiness/);
    const banned = ['in', 'die'].join('');
    assert.equal(deck.toLowerCase().includes(banned), false);
    assert.equal(ui.toLowerCase().includes(banned), false);
  });
});
