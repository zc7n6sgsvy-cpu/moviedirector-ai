import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendAuthorshipEvents,
  buildAuthorshipManifest,
  canonicalJson,
  diffProjectAuthorship,
  fingerprintManifestBody,
  sha256Hex,
  verifyAuthorshipManifest,
} from '../lib/authorship-trail';

describe('authorship trail ledger', () => {
  it('canonical JSON is key-order independent', () => {
    assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  });

  it('appends timestamped events onto a hash chain', () => {
    const trail = appendAuthorshipEvents(
      [],
      [
        { type: 'project_created', summary: 'Opened', at: '2026-01-01T00:00:00.000Z' },
        { type: 'scene_added', summary: 'Scene added: Alley', at: '2026-01-01T00:01:00.000Z', payload: { id: 'scene-1' } },
      ],
      { username: 'mara' }
    );
    assert.equal(trail.length, 2);
    assert.equal(trail[0].actor?.username, 'mara');
    assert.ok(trail[0].eventHash);
    assert.equal(trail[1].prevHash, trail[0].eventHash);
  });

  it('builds a deterministic SHA-256 fingerprint', () => {
    const events = appendAuthorshipEvents(
      [],
      [{ type: 'project_created', summary: 'Opened', at: '2026-01-01T00:00:00.000Z' }],
      { username: 'mara' }
    );
    const input = {
      projectId: 'abc123',
      title: 'The Last Frequency',
      format: 'show',
      type: 'film',
      logline: 'A radio from tomorrow.',
      published: true,
      studio: { username: 'mara', studioName: 'Voss Pictures' },
      crew: [{ name: 'Elias Quinn', role: 'Archive' }],
      events,
    };
    const first = buildAuthorshipManifest(input);
    const second = buildAuthorshipManifest(input);
    assert.equal(first.fingerprint.algorithm, 'SHA-256');
    assert.equal(first.fingerprint.value, second.fingerprint.value);
    assert.equal(first.fingerprint.value.length, 64);
    assert.equal(verifyAuthorshipManifest(first), true);

    const tampered = {
      ...first,
      title: 'Forged Title',
    };
    assert.equal(verifyAuthorshipManifest(tampered), false);
    assert.notEqual(
      fingerprintManifestBody({
        schema: first.schema,
        projectId: first.projectId,
        title: first.title,
        format: first.format,
        type: first.type,
        logline: first.logline,
        published: first.published,
        studio: first.studio,
        crew: first.crew,
        events: first.events,
      }),
      sha256Hex('nope')
    );
  });

  it('diffs scene, plate, sponsor, and surgical patch edits', () => {
    const drafts = diffProjectAuthorship(
      {
        scenes: [{ id: 's1', title: 'Alley' }],
        shots: [{ id: 'sh1', number: 1, description: 'Rain' }],
        assetRig: { plates: [] },
        commercialBreaks: [],
      },
      {
        scenes: [
          { id: 's1', title: 'Rain alley' },
          { id: 's2', title: 'Archive' },
        ],
        shots: [
          {
            id: 'sh1',
            number: 1,
            description: 'Rain',
            rangeEdit: { startSec: 1, endSec: 2, status: 'replaced' },
          },
        ],
        assetRig: { plates: [{ id: 'p1', kind: 'cast', label: 'Mara', imageUrl: 'https://cdn.example/mara.jpg' }] },
        commercialBreaks: [{ id: 'b1', commercialId: 'ad1', slot: 'midroll', enabled: true, order: 0 }],
      }
    );
    const types = drafts.map((d) => d.type);
    assert.ok(types.includes('scene_edited'));
    assert.ok(types.includes('scene_added'));
    assert.ok(types.includes('plate_attached'));
    assert.ok(types.includes('commercial_break_attached'));
    assert.ok(types.includes('shot_reinsert'));
  });
});
