import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildProjectIndex, getPulseState } from '../lib/studio-pulse';

const ROOT = join(__dirname, '..');
const SCRIPT_MARKER = 'FULL_TELEPLAY_SHOULD_NEVER_ENTER_THE_INDEX_9f3a';

describe('studio pulse index', () => {
  it('sorts needs-you, drafts, and live without full-script bloat', () => {
    const index = buildProjectIndex(
      [
        {
          id: 'draft-1',
          title: 'Kitchen Draft',
          type: 'film',
          logline: 'Two sisters share a silent kitchen.',
          script: SCRIPT_MARKER,
          shots: [],
          updatedAt: '2026-12-20T00:00:00.000Z',
        },
        {
          id: 'review-1',
          title: 'Ward Review',
          type: 'film',
          logline: 'A nurse hears her name.',
          script: SCRIPT_MARKER,
          shots: [{ imageUrl: 'https://cdn.example/ward.jpg', description: 'Door light' }],
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
        {
          id: 'live-1',
          title: 'Rooftop Live',
          type: 'brand-fusion',
          logline: 'A trailer drops at midnight.',
          script: SCRIPT_MARKER,
          shots: [{ imageUrl: 'https://cdn.example/roof.jpg', videoUrl: 'https://cdn.example/roof.mp4' }],
          masterRenders: [{ url: 'https://cdn.example/master.mp4' }],
          updatedAt: '2026-12-22T00:00:00.000Z',
        },
      ],
      { liveProjectIds: [] }
    );

    assert.deepEqual(
      index.map((row) => row.bucket),
      ['needs-you', 'drafts', 'live']
    );
    assert.equal(index[0].id, 'review-1');
    assert.equal(index[0].nextAction, 'Review');
    assert.equal(index[1].id, 'draft-1');
    assert.equal(index[2].id, 'live-1');
    assert.equal(index[2].progressPct, 100);

    const packed = JSON.stringify(index);
    assert.equal(packed.includes(SCRIPT_MARKER), false);
    for (const row of index) {
      assert.equal('script' in row, false);
      assert.ok(row.id && row.title && row.type && row.stageLabel && row.updatedAt);
      assert.equal(typeof row.progressPct, 'number');
    }
  });

  it('getPulseState prefers rendering, then needs-you, then idle', () => {
    const index = buildProjectIndex(
      [
        {
          id: 'review-1',
          title: 'Ward Review',
          type: 'film',
          shots: [{ imageUrl: 'https://cdn.example/ward.jpg' }],
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
      ],
      {}
    );

    assert.deepEqual(getPulseState(index, { activeRenders: 2, unreadInbox: 4 }), {
      mode: 'rendering',
      count: 2,
      label: 'Rendering',
    });
    assert.deepEqual(getPulseState(index, { activeRenders: 0, unreadInbox: 0 }), {
      mode: 'needs-you',
      count: 1,
      label: '1 ready',
    });
    assert.deepEqual(getPulseState([], { activeRenders: 0, unreadInbox: 0 }), {
      mode: 'idle',
      count: 0,
      label: 'Studio',
    });
    assert.equal(getPulseState([], { activeRenders: 0, unreadInbox: 2 }).mode, 'needs-you');
  });

  it('new pulse files import nothing from billing and stay clean', () => {
    const files = [
      'lib/studio-pulse.ts',
      'components/StudioPulseNode.tsx',
      'components/FirstADBar.tsx',
      'tests/studio-pulse.test.ts',
    ];
    const banned = ['in', 'die'].join('');
    const bannedStudioA = ['mint', 'anime'].join('');
    const bannedStudioB = ['mint', 'stage'].join('');
    const billingImport = ['@/lib/', 'billing'].join('');
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(text.includes(billingImport), false, file);
      assert.equal(text.toLowerCase().includes(banned), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudioA), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudioB), false, file);
    }
  });
});
