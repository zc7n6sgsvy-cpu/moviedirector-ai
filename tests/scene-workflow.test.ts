import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addSceneToEpisode, insertBridgeSceneBetween, insertSceneAfter } from '../lib/episode-hierarchy';
import type { Project } from '../lib/types';

function makeProject(): Project {
  return {
    id: 'p1',
    title: 'Test Show',
    logline: 'Test',
    type: 'sitcom',
    format: 'show',
    shots: [],
    characters: [],
    episodes: [{ id: 'ep1', number: 1, title: 'Episode 1', sceneIds: ['sc1', 'sc2'] }],
    scenes: [
      { id: 'sc1', number: 1, title: 'Opening', shotIds: [], episodeId: 'ep1' },
      { id: 'sc2', number: 2, title: 'Ending', shotIds: [], episodeId: 'ep1' },
    ],
  } as unknown as Project;
}

describe('scene insertion and bridge split', () => {
  it('insertSceneAfter places a new scene directly between Scene 1 and Scene 2', () => {
    const next = insertSceneAfter(makeProject(), 'sc1', 'Middle Confrontation');
    assert.equal(next.scenes?.length, 3);
    assert.deepEqual(
      next.scenes?.map((s) => [s.number, s.title]),
      [
        [1, 'Opening'],
        [2, 'Middle Confrontation'],
        [3, 'Ending'],
      ]
    );
    assert.equal(next.episodes?.[0].sceneIds?.length, 3);
    assert.equal(next.episodes?.[0].sceneIds?.[1], next.scenes?.[1].id);
  });

  it('insertBridgeSceneBetween inserts a transition bridge scene with a 4s bridge shot', () => {
    const next = insertBridgeSceneBetween(makeProject(), 'sc1', 'sc2');
    assert.equal(next.scenes?.length, 3);
    assert.match(next.scenes?.[1].title || '', /^Bridge:/);
    assert.equal(next.shots.length, 1);
    assert.equal(next.shots[0].shotKind, 'transition');
    assert.equal(next.shots[0].duration, 4);
    assert.equal(next.shots[0].sceneId, next.scenes?.[1].id);
  });

  it('addSceneToEpisode still appends cleanly', () => {
    const next = addSceneToEpisode(makeProject(), 'ep1', 'Tag');
    assert.equal(next.scenes?.length, 3);
    assert.equal(next.scenes?.[2].title, 'Tag');
  });
});
