import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipCount,
  firstPlayableIndex,
  nextPlayableIndex,
  playSequenceLabel,
  playableSequenceShots,
  shotHasMedia,
  stillPlaybackMs,
} from '../lib/sequence-playback';

const shots = [
  { id: 'a', episodeId: 'ep1' },
  { id: 'b', episodeId: 'ep1', imageUrl: '/still.jpg' },
  { id: 'c', episodeId: 'ep1', imageUrl: '/still2.jpg', videoUrl: '/clip.mp4' },
  { id: 'd', episodeId: 'ep2', videoUrl: '/other.mp4' },
];

describe('sequence playback helpers', () => {
  it('selects only shots with a frame or clip and respects episode scope', () => {
    assert.equal(shotHasMedia(shots[0]), false);
    assert.equal(shotHasMedia(shots[1]), true);
    assert.deepEqual(
      playableSequenceShots(shots, 'ep1').map((shot) => shot.id),
      ['b', 'c']
    );
    assert.equal(firstPlayableIndex(shots, 'ep1'), 1);
    assert.equal(nextPlayableIndex(shots, 2, 'ep1'), 2);
    assert.equal(nextPlayableIndex(shots, 3, 'ep1'), -1);
    assert.equal(clipCount(shots, 'ep1'), 1);
    assert.equal(clipCount(shots), 2);
  });

  it('labels PLAY SEQUENCE with clip counts and uses a still-only fallback timer', () => {
    assert.equal(playSequenceLabel(false, 0), 'PLAY SEQUENCE');
    assert.equal(playSequenceLabel(false, 2), 'PLAY SEQUENCE · 2 clips');
    assert.equal(playSequenceLabel(true, 2), 'STOP SEQUENCE');
    assert.equal(stillPlaybackMs(1), 700);
    assert.equal(stillPlaybackMs(4), 2600);
  });
});
