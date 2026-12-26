import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { transcribeAudioFile, transcribeAudioUrl } from '@/lib/voice-stt';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/**
 * POST /api/stt — transcribe speech with the existing XAI_API_KEY.
 * Accepts multipart file upload or JSON { audioUrl }.
 * Does not change credit, plan, or refund behavior.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`stt:${auth.userId}:${clientIp(req)}`, 30, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  if (!process.env.XAI_API_KEY) {
    return NextResponse.json({ error: 'XAI_API_KEY not configured on server' }, { status: 503 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('file');
      if (!(file instanceof Blob) || file.size < 1) {
        return NextResponse.json({ error: 'Audio file required' }, { status: 400 });
      }
      const filename = file instanceof File && file.name ? file.name : 'speech.wav';
      const result = await transcribeAudioFile(file, filename);
      return NextResponse.json({ ok: true, ...result });
    }

    const body = (await req.json().catch(() => ({}))) as { audioUrl?: unknown };
    const audioUrl = typeof body.audioUrl === 'string' ? body.audioUrl.trim() : '';
    if (!audioUrl) return NextResponse.json({ error: 'audioUrl or audio file required' }, { status: 400 });
    const result = await transcribeAudioUrl(audioUrl);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Speech-to-text failed' }, { status: 400 });
  }
}
