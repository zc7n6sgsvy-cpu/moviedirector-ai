import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { NextRequest, NextResponse } from 'next/server';
import { editorRateLimit } from '@/app/api/editor/shared';
import { requireAuth } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { EDITOR_MAX_BYTES } from '@/lib/editor/safe-io';

export const runtime = 'nodejs';
export const maxDuration = 30;

export const EDITOR_UPLOAD_CONTENT_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

/**
 * Mints short-lived client upload tokens so the browser can upload large clips
 * (over ~4 MB, up to 80 MB) straight to Vercel Blob, bypassing the ~4.5 MB
 * serverless request body limit. The editor then passes the Blob URL to
 * /api/editor/analyze, /api/editor/apply, and /api/editor/export.
 */
export async function POST(req: NextRequest) {
  // Only signed-in directors may mint Blob upload tokens.
  const auth = requireAuth(req);
  if ('error' in auth) {
    logSecurityEvent('auth_missing', { route: '/api/editor/upload-token', reason: 'unauthorized' });
    return NextResponse.json({ error: 'Sign in required to upload editor clips.' }, { status: auth.status });
  }
  const limited = await editorRateLimit(req, 'upload-token', 30);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: 'Direct uploads are not configured on this host.', code: 'BLOB_MISSING' },
      { status: 503 }
    );
  }
  let body: HandleUploadBody;
  try {
    body = (await req.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!/\.(mp4|webm|mov)$/i.test(pathname.split('?')[0])) {
          throw new Error('Only MP4, WebM, or MOV uploads are allowed');
        }
        return {
          allowedContentTypes: EDITOR_UPLOAD_CONTENT_TYPES,
          maximumSizeInBytes: EDITOR_MAX_BYTES,
          addRandomSuffix: true,
          validUntil: Date.now() + 15 * 60 * 1000,
        };
      },
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not create upload token' }, { status: 400 });
  }
}
