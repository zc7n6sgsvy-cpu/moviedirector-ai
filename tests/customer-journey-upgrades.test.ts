import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SPEND_MODE, SPEND_MODES, normalizeSpendMode, resolveSpendRoute } from '../lib/spend-modes';
import { compileDirectorDirective, directorControlsSummary, normalizeDirectorControls } from '../lib/director-controls';

describe('spend modes lowest-cost router', () => {
  it('defaults to reserve spend and routes routine shots to lowest cost', () => {
    assert.equal(DEFAULT_SPEND_MODE, 'reserve');
    assert.equal(SPEND_MODES.length, 3);
    assert.equal(normalizeSpendMode(undefined), 'reserve');
    const route = resolveSpendRoute({ mode: 'reserve' });
    assert.equal(route.recommendedTier, 'lowest_cost');
    assert.equal(route.resolution, '480p');
    assert.equal(route.escalated, false);
  });

  it('escalates reserve only on explicit higher-spend demand and full_throttle always uses 1080p', () => {
    const escalated = resolveSpendRoute({ mode: 'reserve', requires1080p: true });
    assert.equal(escalated.resolution, '1080p');
    assert.equal(escalated.escalated, true);

    const unhingedHero = resolveSpendRoute({ mode: 'unhinged', isHeroShot: true });
    assert.equal(unhingedHero.resolution, '720p');
    assert.equal(unhingedHero.escalated, true);

    const full = resolveSpendRoute({ mode: 'full_throttle' });
    assert.equal(full.resolution, '1080p');
    assert.equal(full.recommendedTier, 'hero_1080p');
  });
});

describe('emotion intensity in director controls', () => {
  it('clamps intensity 1-10 and compiles it into summary and prompt directives', () => {
    const c = normalizeDirectorControls({ performanceEmotion: 'tension', emotionIntensity: 9 });
    assert.equal(c.emotionIntensity, 9);
    assert.match(directorControlsSummary(c), /Tension \(9\/10\)/);
    const prompt = compileDirectorDirective(c, 'video');
    assert.match(prompt, /high-intensity, heightened intensity, 9\/10/);

    const clamped = normalizeDirectorControls({ performanceEmotion: 'deadpan', emotionIntensity: 99 });
    assert.equal(clamped.emotionIntensity, 10);
  });
});
