import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWatchPlaylist, sponsorCreditsFromBreaks } from '../lib/commercials';

const spots = [
  { id: 'ad1', title: 'Open', sponsorName: 'Northline', durationSec: 10, videoUrl: 'https://cdn.example/pre.mp4', ctaUrl: 'https://northline.example' },
  { id: 'ad2', title: 'Mid', sponsorName: 'Harbor Tea', durationSec: 12, videoUrl: 'https://cdn.example/mid.mp4' },
  { id: 'ad3', title: 'Close', sponsorName: 'Northline', durationSec: 8, videoUrl: 'https://cdn.example/post.mp4' },
];

describe('commercial insert playlist', () => {
  it('plays preroll, midroll after the chosen shot, then postroll', () => {
    const playlist = buildWatchPlaylist({
      title: 'Night Ferry',
      shots: [
        { id: 's1', number: 1, description: 'Dock', duration: 6, videoUrl: 'https://cdn.example/s1.mp4' },
        { id: 's2', number: 2, description: 'Cabin', duration: 6, videoUrl: 'https://cdn.example/s2.mp4' },
      ],
      breaks: [
        { id: 'b1', commercialId: 'ad1', slot: 'preroll', enabled: true, order: 0 },
        { id: 'b2', commercialId: 'ad2', slot: 'midroll', afterShotId: 's1', enabled: true, order: 1 },
        { id: 'b3', commercialId: 'ad3', slot: 'postroll', enabled: true, order: 2 },
        { id: 'b4', commercialId: 'ad2', slot: 'midroll', afterShotId: 's1', enabled: false, order: 3 },
      ],
      commercials: spots,
    });

    assert.deepEqual(
      playlist.map((clip) => clip.kind + ':' + (clip.slot || clip.shotId)),
      ['commercial:preroll', 'program:s1', 'commercial:midroll', 'program:s2', 'commercial:postroll']
    );
  });

  it('credits unique enabled sponsors', () => {
    const credits = sponsorCreditsFromBreaks(
      [
        { id: 'b1', commercialId: 'ad1', slot: 'preroll', enabled: true, order: 0 },
        { id: 'b3', commercialId: 'ad3', slot: 'postroll', enabled: true, order: 1 },
      ],
      spots
    );
    assert.equal(credits.length, 1);
    assert.equal(credits[0].name, 'Northline');
  });
});
