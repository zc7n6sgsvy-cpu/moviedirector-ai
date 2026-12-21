import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoShowTemplate, DEMO_SHOW_TITLE } from '../lib/demo-show';

describe('demo director sample show', () => {
  it('wires Episode 1 and Episode 2 with banks-ready cast, sets, props, and a mid-roll', () => {
    const draft = buildDemoShowTemplate({ commercialId: 'ad-harbor', baseUrl: '' });
    assert.equal(draft.title, DEMO_SHOW_TITLE);
    assert.equal(draft.format, 'show');
    assert.equal(draft.episodes.length, 2);
    assert.equal(draft.episodes[0].id, 'ep-1');
    assert.equal(draft.episodes[1].id, 'ep-2');
    assert.ok(draft.scenes.some((scene) => scene.episodeId === 'ep-1'));
    assert.ok(draft.scenes.some((scene) => scene.episodeId === 'ep-2'));
    assert.ok(draft.shots.every((shot) => shot.imageUrl && shot.videoUrl));
    assert.ok(draft.characters.length >= 2);
    assert.ok(draft.environments.length >= 2);
    assert.ok(draft.props.length >= 2);
    assert.equal(draft.commercialBreaks[0].slot, 'midroll');
    assert.equal(draft.commercialBreaks[0].commercialId, 'ad-harbor');
    assert.equal(/indie/i.test(JSON.stringify(draft)), false);
  });
});
