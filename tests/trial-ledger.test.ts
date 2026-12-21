import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import bcrypt from 'bcryptjs';

describe('trial ledger', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    await mongoose.connect(process.env.MONGODB_URI);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('does not let a refund push remaining tokens above the grant', async () => {
    const User = (await import('../models/User')).default;
    const { refundTrialTokens } = await import('../lib/trial-ledger');
    const user = await User.create({
      username: 'refunduser',
      passwordHash: await bcrypt.hash('secret1', 4),
      trialTokensRemaining: 15,
      trialTokensGranted: 15,
      trialTokensUsed: 0,
    });
    await refundTrialTokens(user._id.toString(), 5);
    const refreshed = await User.findById(user._id);
    assert.equal(refreshed?.trialTokensRemaining, 15);
    assert.equal(refreshed?.trialTokensUsed, 0);
  });

  it('enforces the daily trial budget atomically', async () => {
    process.env.DAILY_TRIAL_BUDGET_USD = '0.05';
    const { reserveDailyTrialBudget, TrialBudgetError } = await import('../lib/trial-ledger');
    await reserveDailyTrialBudget(0.04);
    await assert.rejects(() => reserveDailyTrialBudget(0.04), (err: unknown) => err instanceof TrialBudgetError);
  });
});
