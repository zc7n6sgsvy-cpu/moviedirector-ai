import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PAID_TRIAL_MAX_STILLS,
  PAID_TRIAL_MAX_TTS_CHARS,
  PAID_TRIAL_MAX_VIDEO_SECONDS,
} from '../lib/plans';
import { TRIAL_ALLOWANCE_COPY } from '../lib/trial-copy';
import {
  generationIsFunded,
  isZeroCreditWall,
  zeroCreditOffer,
} from '../lib/zero-credit-gate';
import { FIRST_CUT_PATHS } from '../lib/first-cut';
import { FIRST_AD_KNOWLEDGE } from '../lib/first-ad-knowledge';

const ROOT = join(__dirname, '..');

function read(rel: string) {
  return readFileSync(join(ROOT, rel), 'utf8');
}

describe('0-credit trial prompt and single trial allowance', () => {
  it('treats a new 0-credit director as blocked and trial-eligible', () => {
    const wall = {
      creditBalance: 0,
      cost: 1,
      trialActive: false,
      trialTokensRemaining: 0,
      trialStillsRemaining: 0,
      firstCutFreeRemaining: 0,
    };
    assert.equal(isZeroCreditWall(wall), true);
    assert.equal(generationIsFunded(wall), false);
    assert.equal(zeroCreditOffer({ hasUsedTrial: false, trialActive: false }), 'trial');
  });

  it('sends directors who already used the trial to the upgrade path', () => {
    assert.equal(zeroCreditOffer({ hasUsedTrial: true, trialActive: false }), 'upgrade');
  });

  it('does not block paid mini-trial users or wallets that can cover the spend', () => {
    assert.equal(
      generationIsFunded({ creditBalance: 0, cost: 1, trialActive: true }),
      true
    );
    assert.equal(
      generationIsFunded({ creditBalance: 4, cost: 1, trialActive: false }),
      true
    );
  });

  it('states one trial allowance that matches the grant in code', () => {
    assert.equal(PAID_TRIAL_MAX_VIDEO_SECONDS, 90);
    assert.equal(PAID_TRIAL_MAX_STILLS, 15);
    assert.equal(PAID_TRIAL_MAX_TTS_CHARS, 3000);
    assert.equal(
      TRIAL_ALLOWANCE_COPY,
      'up to 90s video, 15 stills, and 3,000 voice characters'
    );

    const files = [
      'lib/trial-copy.ts',
      'lib/first-cut.ts',
      'lib/first-ad-knowledge.ts',
      'lib/product-tour.ts',
      'lib/starter-template.ts',
      'components/ZeroCreditGate.tsx',
      'components/BillingPanel.tsx',
      'components/IdeaLabShowcase.tsx',
      'AGENTS.md',
      'PRODUCT_VISION.md',
      'LAUNCH.md',
    ];
    for (const file of files) {
      const text = read(file);
      const usesCanonicalConst = text.includes('TRIAL_ALLOWANCE_COPY');
      if (!usesCanonicalConst) {
        assert.match(text, /90s video/, file);
        assert.match(text, /15 stills/, file);
        assert.match(text, /3,000 voice characters/, file);
      }
      assert.equal(/15s of 1\.5 Lite/.test(text), false, file);
      assert.equal(/three 5-second 1\.5 Lite drafts/.test(text), false, file);
      assert.equal(/2 free video clips/.test(text), false, file);
      assert.equal(/3 free frames \+ 2 free video clips/.test(text), false, file);
      assert.equal(/7-day Creator/.test(text), false, file);
    }

    for (const path of FIRST_CUT_PATHS) {
      assert.match(path.sampleOutcome, /\$0 pre-rendered sample/);
      assert.equal(/free video clips/.test(path.sampleOutcome), false);
    }

    const knowledge = FIRST_AD_KNOWLEDGE.find((topic) => topic.id === 'trial-allowance');
    assert.ok(knowledge);
    assert.match(knowledge!.answer, /up to 90s video, 15 stills, and 3,000 voice characters/);
  });

  it('wires a persistent 0-credit prompt with a direct $9 checkout button', () => {
    const page = read('app/page.tsx');
    const gate = read('components/ZeroCreditGate.tsx');
    const billing = read('components/BillingPanel.tsx');

    assert.match(page, /ZeroCreditGate/);
    assert.match(page, /openZeroCreditGate/);
    assert.match(page, /isZeroCreditWall/);
    assert.match(page, /startTrial\('stripe', 'creator'\)/);
    assert.match(page, /Start \$9 mini-trial/);
    assert.equal(page.includes('Start your free First Cut walkthrough'), false);

    assert.match(gate, /You have 0 credits|zeroCreditHeadline/);
    assert.match(gate, /data-testid="zero-credit-gate"/);
    assert.match(gate, /TRIAL_CHECKOUT_BUTTON/);
    assert.match(gate, /Upgrade or buy credits/);
    assert.match(gate, /cost preview only/);

    assert.match(billing, /!account\.trial\?\.active && !account\.trial\?\.hasUsedTrial/);
    assert.match(billing, /Start \$9 mini-trial/);
  });
});
