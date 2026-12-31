import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildStarterShowTemplate, starterTrialSeconds } from '../lib/starter-template';

describe('starter show template', () => {
  it('wires a 3-scene pilot with three 5-second draft shot prompts', () => {
    const draft = buildStarterShowTemplate({ commercialId: 'ad-harbor', baseUrl: '' });
    assert.equal(draft.format, 'show');
    assert.equal(draft.scenes.length, 3);
    assert.equal(draft.shots.length, 3);
    assert.equal(starterTrialSeconds(draft), 15);
    assert.equal(draft.generationSettings.videoResolution, '480p');
    assert.equal(draft.generationSettings.defaultQuality, 'draft');
    assert.ok(draft.shots.every((shot) => (shot.videoPromptOverride || '').includes('1.5 Lite') || (shot.videoPromptOverride || '').includes('480p')));
  });

  it('pre-wires Continuity Lock slots and a mid-roll sponsor', () => {
    const draft = buildStarterShowTemplate({ commercialId: 'ad-harbor', baseUrl: '' });
    const kinds = draft.assetRig.plates.map((plate) => plate.kind);
    assert.ok(kinds.includes('cast'));
    assert.ok(kinds.includes('wardrobe'));
    assert.ok(kinds.includes('set'));
    assert.ok(kinds.includes('detail'));
    assert.ok(kinds.includes('hand-drawn'));
    assert.equal(draft.commercialBreaks[0].slot, 'midroll');
    assert.equal(draft.commercialBreaks[0].commercialId, 'ad-harbor');
    assert.equal(draft.commercialBreaks[0].afterShotId, 'shot-2');
  });
});
