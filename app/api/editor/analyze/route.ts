import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { analyzeVideoFile } from '@/lib/editor/analyzer';
import { getSampleAnalysis, SAMPLE_SOURCE } from '@/lib/editor/sample-analysis';
import {
  cleanupWorkDir,
  createEditorWorkDir,
  editorRateLimit,
  errorResponse,
  ffmpegOrPreviewResponse,
  resolveEditorSource,
} from '@/app/api/editor/shared';

export const maxDuration = 120;
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    logSecurityEvent('auth_missing', { route: '/api/editor/analyze', reason: 'unauthorized' });
    return NextResponse.json({ error: 'Sign in required to use the Native Editor.' }, { status: auth.status });
  }
  const limited = await editorRateLimit(req, 'analyze', 20);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }
  const preview = await ffmpegOrPreviewResponse();
  if (preview) {
    // Try Sample Clip still opens instantly from the precomputed sample analysis.
    if (await isSampleRequest(req)) {
      const analysis = getSampleAnalysis();
      return NextResponse.json({
        status: 'ok',
        ffmpeg: false,
        previewFallback: true,
        source: { ...SAMPLE_SOURCE, origin: analysis.footageOrigin },
        analysis,
      });
    }
    return preview;
  }

  const workDir = await createEditorWorkDir('analyze');
  try {
    const source = await resolveEditorSource({ req, workDir });
    const analysis = await analyzeVideoFile(source.filePath, { clipId: source.clipId, includeKeyframes: true });
    return NextResponse.json({
      status: 'ok',
      ffmpeg: true,
      source: {
        clipId: source.clipId,
        title: source.title,
        url: source.sourceUrl,
        origin: analysis.footageOrigin,
      },
      analysis,
    });
  } catch (err) {
    return errorResponse(err);
  } finally {
    await cleanupWorkDir(workDir);
  }
}

async function isSampleRequest(req: NextRequest): Promise<boolean> {
  try {
    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      return String(form.get('sample') || '') === '1' && !(form.get('file') instanceof File);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return body.sample === true || body.sample === '1';
  } catch {
    return false;
  }
}
