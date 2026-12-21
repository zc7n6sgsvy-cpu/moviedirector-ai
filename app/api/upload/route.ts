import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import { requireAuth } from '@/lib/auth';

export const maxDuration = 60;

const ALLOWED_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/webm',
]);

const ALLOWED_EXT = /\.(mp4|webm|mov|jpg|jpeg|png|webp|gif|mp3|wav|m4a)$/i;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: 'Blob storage is not configured. Paste a public video URL instead.', code: 'BLOB_MISSING' },
      { status: 503 }
    );
  }

  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file is required' }, { status: 400 });
  }
  if (file.size > 80 * 1024 * 1024) {
    return NextResponse.json({ error: 'File must be under 80MB' }, { status: 400 });
  }

  const type = (file.type || '').toLowerCase();
  if (type && !ALLOWED_TYPES.has(type)) {
    return NextResponse.json({ error: 'Only image, video, and audio uploads are allowed' }, { status: 400 });
  }
  if (!ALLOWED_EXT.test(file.name || '')) {
    return NextResponse.json({ error: 'Unsupported file type' }, { status: 400 });
  }

  const rawKind = String(form.get('kind') || 'asset');
  const kind = /^[a-z0-9_-]{1,32}$/i.test(rawKind) ? rawKind : 'asset';
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'upload.bin';
  const blob = await put(`${kind}/${auth.userId}/${Date.now()}-${safeName}`, file, {
    access: 'public',
    contentType: type || 'application/octet-stream',
    addRandomSuffix: true,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });

  return NextResponse.json({ url: blob.url, persisted: true });
}
