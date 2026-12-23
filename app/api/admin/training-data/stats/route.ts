import { NextRequest, NextResponse } from 'next/server';
import { requireAdminOps } from '@/lib/admin-auth';
import { collectTrainingStats } from '@/lib/training-data';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/training-data/stats
 * Admin-only training corpus counts.
 * Auth: Authorization: Bearer <ADMIN_GRANT_KEY or ADMIN_OPS_TOKEN>
 */
export async function GET(req: NextRequest) {
  if (!requireAdminOps(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const stats = await collectTrainingStats();
    return NextResponse.json(stats);
  } catch {
    return NextResponse.json({ error: 'Could not load training stats' }, { status: 500 });
  }
}
