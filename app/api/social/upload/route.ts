import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { clientIp } from '@/lib/rate-limit';
import { mediaFamiliesMatch, sniffMediaContentType } from '@/lib/upload-sniff';
import { logSecurityEvent } from '@/lib/security-log';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, SOCIAL_IMAGE_TYPES, SOCIAL_VIDEO_TYPES } from '@/lib/social';
import { authOr401, HOUR, jsonError, limitOr429 } from '@/lib/social-server';

export const maxDuration = 60;

const ALLOWED_EXT = /\.(png|jpe?g|gif|webp|mp4|webm|mov)$/i;
const MAX_MULTIPART_BYTES = MAX_VIDEO_BYTES + 1024 * 1024;

export async function POST(req: NextRequest) {
  const auth = authOr401(req);
  if (auth instanceof NextResponse) return auth;
  const limited = await limitOr429(req, 'social-upload', auth.userId, 20, HOUR);
  if (limited) return limited;

  const declaredLength = Number(req.headers.get('content-length') || 0);
  if (declaredLength > MAX_MULTIPART_BYTES) return jsonError('Videos must be 25 MB or smaller', 413);

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: 'Media uploads are not configured yet.', code: 'BLOB_MISSING' },
      { status: 503 }
    );
  }

  try {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return jsonError('Expected a multipart file upload', 400);
    }
    const file = form.get('file');
    if (!(file instanceof File)) return jsonError('file is required', 400);
    if (!file.size) return jsonError('Uploaded file is empty', 400);
    if (file.size > MAX_VIDEO_BYTES) return jsonError('Videos must be 25 MB or smaller', 413);

    const type = (file.type || '').toLowerCase().split(';')[0].trim();
    const allowedDeclared = [...SOCIAL_IMAGE_TYPES, ...SOCIAL_VIDEO_TYPES] as string[];
    if (type && type !== 'application/octet-stream' && !allowedDeclared.includes(type)) {
      logSecurityEvent('upload_rejected', { route: '/api/social/upload', userId: auth.userId, reason: 'disallowed_mime' });
      return jsonError('Only PNG, JPEG, GIF, WebP, MP4, WebM, or MOV files are allowed', 400);
    }
    if (!ALLOWED_EXT.test(file.name || '')) {
      logSecurityEvent('upload_rejected', { route: '/api/social/upload', userId: auth.userId, reason: 'disallowed_ext' });
      return jsonError('Unsupported file type', 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffMediaContentType(bytes);
    if (!sniffed || !allowedDeclared.includes(sniffed) || !mediaFamiliesMatch(sniffed, type)) {
      logSecurityEvent('upload_rejected', { route: '/api/social/upload', userId: auth.userId, reason: 'magic_byte_mismatch' });
      return jsonError('File content does not match an allowed image or video format', 400);
    }
    const kind = (SOCIAL_IMAGE_TYPES as readonly string[]).includes(sniffed) ? 'image' : 'video';
    if (kind === 'image' && file.size > MAX_IMAGE_BYTES) return jsonError('Images must be 5 MB or smaller', 413);

    const ext = sniffed === 'image/jpeg' ? 'jpg' : sniffed === 'video/quicktime' ? 'mov' : sniffed.split('/')[1];
    const blob = await put(`social/${auth.userId}/${Date.now()}.${ext}`, Buffer.from(bytes), {
      access: 'public',
      contentType: sniffed,
      addRandomSuffix: true,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });

    return NextResponse.json({ url: blob.url, kind, contentType: sniffed, sizeBytes: file.size });
  } catch (err) {
    console.error('[social upload] error:', err instanceof Error ? err.message : 'unknown');
    return jsonError('Upload failed', 500);
  }
}
