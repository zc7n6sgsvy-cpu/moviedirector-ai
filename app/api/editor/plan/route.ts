import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { planEdit } from '@/lib/editor/agent-targeter';
import { attachVendorPayload } from '@/lib/editor/v2v-adapters';
import { parseCharacterLocks, parseVideoAnalysisIR, type EditLayer, type TargetScope } from '@/lib/editor/types';
import { editorRateLimit } from '@/app/api/editor/shared';

export const maxDuration = 60;
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    logSecurityEvent('auth_missing', { route: '/api/editor/plan', reason: 'unauthorized' });
    return NextResponse.json({ error: 'Sign in required to use the Native Editor.' }, { status: auth.status });
  }
  const limited = await editorRateLimit(req, 'plan', 40);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }
  try {
    const body = (await req.json()) as {
      prompt?: string;
      analysis?: unknown;
      currentSelection?: Partial<TargetScope> | null;
      currentLayers?: EditLayer[];
      genre?: unknown;
      styleProfile?: unknown;
      lockedCharacters?: unknown;
    };
    const analysis = parseVideoAnalysisIR(body.analysis);
    if (!analysis.ok) return NextResponse.json({ error: analysis.error }, { status: 400 });
    const lockedCharacters = parseCharacterLocks(body.lockedCharacters);
    const plan = attachVendorPayload(
      await planEdit({
        prompt: String(body.prompt || ''),
        analysis: analysis.value,
        currentSelection: body.currentSelection || null,
        currentLayers: Array.isArray(body.currentLayers) ? body.currentLayers : [],
        genre: typeof body.genre === 'string' ? body.genre.slice(0, 40) : null,
        styleProfile: typeof body.styleProfile === 'string' ? body.styleProfile.slice(0, 80) : null,
        lockedCharacters,
      }),
      lockedCharacters
    );
    return NextResponse.json({ status: 'ok', plan });
  } catch (err) {
    console.error('[editor/plan] error:', err);
    return NextResponse.json({ error: 'Could not build an edit plan' }, { status: 400 });
  }
}
