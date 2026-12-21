import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import { requireAuth } from '@/lib/auth';
import { serializeDoc } from '@/lib/serialize';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { createStarterShow, ProjectLimitError } from '@/lib/starter-create';
import { dbUnavailablePayload, isDbUnavailable } from '@/lib/db-errors';

export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`starter-template:${auth.userId}:${clientIp(request)}`, 10, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  try {
    await dbConnect();
    const created = await createStarterShow({ userId: auth.userId, username: auth.username });
    return NextResponse.json({
      project: serializeDoc(created.project),
      commercialId: created.commercialId,
      templateId: 'noir-frequency-pilot',
    });
  } catch (err) {
    if (err instanceof ProjectLimitError) {
      return NextResponse.json(
        { error: err.message, code: err.code, max: err.max, upgradeHint: 'Upgrade your plan in Billing to create more projects.' },
        { status: 403 }
      );
    }
    console.error('POST /api/onboarding/starter', err);
    if (isDbUnavailable(err)) {
      return NextResponse.json(dbUnavailablePayload('open the starter show'), { status: 503 });
    }
    return NextResponse.json({ error: 'Could not open the starter show' }, { status: 500 });
  }
}
