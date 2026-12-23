import { NextRequest, NextResponse } from 'next/server';
import { analyzeVideoFile } from '@/lib/editor/analyzer';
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
  const limited = await editorRateLimit(req, 'analyze', 20);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }
  const preview = await ffmpegOrPreviewResponse();
  if (preview) return preview;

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
