import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { publicPartnerRoster, sanitizeOwnerPartners } from '../lib/studio-profile';

describe('studio partner roster', () => {
  const partners = [
    { id: 'p1', name: 'Northline', kind: 'sponsor', verification: 'verified' },
    { id: 'p2', name: 'Self House', kind: 'backer', verification: 'self_claimed' },
  ];

  it('hides the roster from the public by default', () => {
    const hidden = publicPartnerRoster({ partners, partnerRosterPublic: false, isOwnProfile: false });
    assert.equal(hidden.visible, false);
    assert.equal(hidden.partners.length, 0);
  });

  it('shows the roster to the studio owner even when private', () => {
    const own = publicPartnerRoster({ partners, partnerRosterPublic: false, isOwnProfile: true });
    assert.equal(own.visible, true);
    assert.equal(own.partners.length, 2);
  });

  it('does not let an owner self-verify a new partner', () => {
    const next = sanitizeOwnerPartners(
      [{ id: 'p3', name: 'New Brand', kind: 'sponsor', verification: 'verified' }],
      partners
    );
    assert.equal(next[0].verification, 'self_claimed');
  });

  it('drops javascript partner URLs', () => {
    const next = sanitizeOwnerPartners(
      [{ id: 'p3', name: 'Evil', kind: 'sponsor', url: 'javascript:alert(1)' }],
      partners
    );
    assert.equal(next[0].url, undefined);
  });
});
