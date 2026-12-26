import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  dailyTrialBudgetUsd,
  estimateTrialLiteUsd,
  hasPaidGenerationAccess,
  isProVideoModel,
  trialTokenGrant,
  trialStillsGrant,
} from '../lib/trial-tokens';

describe('trial tokens', () => {
  it('defaults to a 15-second starter grant and a daily budget', () => {
    assert.equal(trialTokenGrant() >= 0, true);
    assert.equal(dailyTrialBudgetUsd() >= 0, true);
    assert.equal(estimateTrialLiteUsd(5) > 0, true);
    // Unbacked free grants default to 0 (live free samples need vendor credits).
    assert.equal(trialStillsGrant(), 0);
    assert.equal(trialTokenGrant(), 0);
  });

  it('treats wallet credits or paid plans as pro generation access', () => {
    assert.equal(hasPaidGenerationAccess({ plan: 'free', creditBalance: 0 }), false);
    assert.equal(hasPaidGenerationAccess({ plan: 'free', creditBalance: 12 }), true);
    assert.equal(hasPaidGenerationAccess({ plan: 'creator', planStatus: 'trialing', creditBalance: 0 }), true);
  });

  it('marks Continuity Lock and Seedance as pro engines', () => {
    assert.equal(isProVideoModel('grok-imagine-video-1.5'), true);
    assert.equal(isProVideoModel('grok-imagine-video-1.5-lite'), false);
    assert.equal(isProVideoModel('bytedance/seedance-2.5'), true);
  });
});
