import { NextResponse } from 'next/server';
import { listVideoEngines } from '@/lib/video/catalog';
import { dailyTrialBudgetUsd, trialTokenGrant } from '@/lib/trial-tokens';

export async function GET() {
  return NextResponse.json({
    engines: listVideoEngines(),
    trial: {
      tokenGrant: trialTokenGrant(),
      dailyBudgetUsd: dailyTrialBudgetUsd(),
      liteModel: 'grok-imagine-video-1.5-lite',
      liteResolution: '480p',
    },
  });
}
