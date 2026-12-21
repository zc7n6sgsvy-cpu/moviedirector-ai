import { NextResponse } from 'next/server';
import User from '@/models/User';
import {
  DEMO_ACCOUNT_ERROR,
  DEMO_GENERATION_ERROR,
  isDemoAccount,
} from '@/lib/demo-director';

export async function loadDemoFlag(userId: string): Promise<boolean> {
  const user = await User.findById(userId).select('isDemo username');
  return isDemoAccount(user);
}

export async function rejectDemoPaidGeneration(userId: string): Promise<NextResponse | null> {
  if (!(await loadDemoFlag(userId))) return null;
  return NextResponse.json(
    {
      error: DEMO_GENERATION_ERROR,
      code: 'DEMO_GENERATION_BLOCKED',
      nextStep: 'signup',
    },
    { status: 403 }
  );
}

export async function rejectDemoRestrictedAction(userId: string): Promise<NextResponse | null> {
  if (!(await loadDemoFlag(userId))) return null;
  return NextResponse.json(
    {
      error: DEMO_ACCOUNT_ERROR,
      code: 'DEMO_ACCOUNT_RESTRICTED',
      nextStep: 'signup',
    },
    { status: 403 }
  );
}
