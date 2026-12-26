import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAutopilotBudgetGuard,
  planAutopilotPipeline,
  stageAutopilotUniverseDraft,
} from '../lib/mcp-autopilot';
import { handleMcpMessage } from '../lib/mcp';
import type { UniverseData } from '../lib/universe';

const SAMPLE_SCRIPT = `
INT. NAPOLEON WAR ROOM - NIGHT
NAPOLEON stares at a giant map of Europe. Candles flicker.
NAPOLEON
(whispering, trembling)
We cross the Alps before dawn or history forgets our name.

EXT. ALPINE PASS - DAWN
Snow whips across the ridge as SOLDIERS drag cannons uphill.
GENERAL NEY
Hold the line! Push every wheel through the drift!
`;

describe('budget-capped MCP autopilot pipeline', () => {
  it('plans a script under Reserve Spend default, flags unlocked cast, and enforces maxCredits cap', () => {
    const tight = planAutopilotPipeline({
      sourceText: SAMPLE_SCRIPT,
      title: 'Napoleon Pilot',
      maxCredits: 10,
    });
    assert.equal(tight.ok, true);
    if (!tight.ok) return;
    assert.equal(tight.budgetGuard.spendMode, 'reserve');
    assert.equal(tight.budgetGuard.withinBudget, false);
    assert.equal(tight.budgetGuard.blockedReason, 'EXCEEDS_MAX_CREDITS');
    assert.equal(tight.dispatched, false);
    assert.equal(tight.creditsCharged, 0);
    assert.ok(tight.universeLockSummary.warnings.length >= 1);

    const roomy = planAutopilotPipeline({
      sourceText: SAMPLE_SCRIPT,
      title: 'Napoleon Pilot',
      spendMode: 'reserve',
      maxCredits: 500,
    });
    assert.equal(roomy.ok, true);
    if (!roomy.ok) return;
    assert.equal(roomy.budgetGuard.withinBudget, true);
    assert.equal(roomy.budgetGuard.blockedReason, null);
    assert.ok(roomy.shots.length >= 2);
    assert.equal(roomy.shots[0].route.recommendedTier, 'lowest_cost');
  });

  it('checkAutopilotBudgetGuard blocks batches that would exceed maxCredits', () => {
    const okBatch = checkAutopilotBudgetGuard({
      spendMode: 'reserve',
      maxCredits: 100,
      spentCreditsSoFar: 40,
      nextBatchShots: [{ durationSec: 6 }, { durationSec: 6 }],
    });
    assert.equal(okBatch.allowed, true);
    assert.equal(okBatch.stopReason, null);
    assert.ok(okBatch.remainingCredits > 0);

    const blockedBatch = checkAutopilotBudgetGuard({
      spendMode: 'full_throttle',
      maxCredits: 100,
      spentCreditsSoFar: 85,
      nextBatchShots: [{ durationSec: 10 }, { durationSec: 10 }],
    });
    assert.equal(blockedBatch.allowed, false);
    assert.equal(blockedBatch.stopReason, 'BUDGET_CAP_REACHED');
    assert.equal(blockedBatch.routedShots[0].route.resolution, '1080p');
    assert.equal(blockedBatch.creditsCharged, 0);
  });

  it('stageAutopilotUniverseDraft preserves locked canonical assets without overwriting them', () => {
    const existing: UniverseData = {
      title: 'Napoleon Universe',
      sourceType: 'script',
      sourceText: '',
      allowTrainingLog: false,
      visibility: 'private',
      status: 'draft',
      assets: [
        {
          id: 'char-napoleon',
          category: 'character',
          name: 'NAPOLEON',
          summary: 'Locked canonical portrait',
          visualAnchor: { description: 'Tricorne hat, dark navy coat', imageUrl: 'https://example.com/napoleon.jpg', placeholder: false },
          locked: true,
          canonicalVersion: 3,
          referenceClips: [],
          constraints: ['Never change face proportions'],
          updatedAt: '2026-12-25T00:00:00Z',
        },
      ],
    };

    const staged = stageAutopilotUniverseDraft({
      sourceText: SAMPLE_SCRIPT,
      existingUniverse: existing,
    });
    assert.equal(staged.ok, true);
    if (!staged.ok) return;
    const nap = staged.assets.find((a) => a.name.toUpperCase() === 'NAPOLEON' && a.category === 'character');
    assert.ok(nap);
    assert.equal(nap?.locked, true);
    assert.equal(nap?.canonicalVersion, 3);
    assert.equal(staged.persisted, false);
    assert.equal(staged.creditsCharged, 0);
  });

  it('dispatches all 3 new tools via MCP JSON-RPC 2.0 handleMcpMessage', async () => {
    const user = { userId: '507f1f77bcf86cd799439011', username: 'director' };
    const planRes = await handleMcpMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'plan_autopilot_pipeline',
          arguments: { sourceText: SAMPLE_SCRIPT, maxCredits: 500, spendMode: 'reserve' },
        },
      },
      user
    );
    assert.equal(planRes.status, 200);
    assert.ok(planRes.body && 'result' in planRes.body);

    const guardRes = await handleMcpMessage(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'check_autopilot_budget_guard',
          arguments: { maxCredits: 50, spentCreditsSoFar: 45, nextBatchShots: [{ durationSec: 8 }] },
        },
      },
      user
    );
    assert.equal(guardRes.status, 200);
    assert.ok(guardRes.body && 'result' in guardRes.body);
    const guardOut = (guardRes.body.result as { structuredContent: { allowed: boolean; stopReason: string } }).structuredContent;
    assert.equal(guardOut.allowed, false);
    assert.equal(guardOut.stopReason, 'BUDGET_CAP_REACHED');
  });
});
