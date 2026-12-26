import test from 'node:test';
import assert from 'node:assert/strict';
import { CREDIT_PACKS } from '../lib/plans';

test('includes $1k, $2k, $5k, and $10k high-ticket packages with prerequisites and disclaimers', () => {
  const highTicket = CREDIT_PACKS.filter((p) => p.tier === 'high_ticket');
  assert.deepEqual(
    highTicket.map((p) => p.priceUsd),
    [1000, 2000, 5000, 10000]
  );
  for (const pack of highTicket) {
    assert.ok(pack.credits >= 40000, `${pack.id} credits`);
    assert.ok(pack.stripePriceEnv.startsWith('STRIPE_PRICE_PACK_'));
    assert.ok(pack.prerequisite && pack.prerequisite.includes('Fluency Gate'));
    assert.ok(pack.disclaimer && /do not guarantee/i.test(pack.disclaimer));
  }
});
