import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import dbConnect from '@/lib/mongodb';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-log';
import {
  mergeBrandWatermark,
  normalizeBrandWatermark,
  validateWatermarkUpload,
} from '@/lib/brand-watermark';
import { RETURN_AFTER } from '@/lib/mongo-options';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`upload-wm:${auth.userId}:${clientIp(req)}`, 20, 10 * 60 * 1000);
  if (!limited.ok) {
    logSecurityEvent('rate_limited', { route: '/api/users/me/watermark', userId: auth.userId });
    return NextResponse.json({ error: 'Too many uploads. Try again shortly.' }, { status: 429 });
  }

  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file is required' }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const valid = validateWatermarkUpload({
    type: file.type,
    size: file.size,
    name: file.name,
    bytes,
  });
  if (!valid.ok) return NextResponse.json({ error: valid.error }, { status: 400 });

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: 'Blob storage is not configured. Paste a public image URL instead.', code: 'BLOB_MISSING' },
      { status: 503 }
    );
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'watermark.png';
  const blob = await put(`watermark/${auth.userId}/${Date.now()}-${safeName}`, Buffer.from(bytes), {
    access: 'public',
    contentType: valid.contentType,
    addRandomSuffix: true,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });

  await dbConnect();
  const current = await User.findById(auth.userId);
  if (!current) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const brandWatermark = mergeBrandWatermark(current.brandWatermark, {
    imageUrl: blob.url,
    enabled: true,
  });

  const user = await User.findByIdAndUpdate(
    auth.userId,
    { $set: { brandWatermark } },
    RETURN_AFTER
  ).select('-passwordHash');
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  return NextResponse.json({
    url: blob.url,
    persisted: true,
    brandWatermark: normalizeBrandWatermark(user.brandWatermark),
  });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  await dbConnect();
  const current = await User.findById(auth.userId);
  if (!current) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const brandWatermark = mergeBrandWatermark(current.brandWatermark, {
    imageUrl: '',
    enabled: false,
  });

  const user = await User.findByIdAndUpdate(
    auth.userId,
    { $set: { brandWatermark } },
    RETURN_AFTER
  ).select('-passwordHash');
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  return NextResponse.json({
    removed: true,
    brandWatermark: normalizeBrandWatermark(user.brandWatermark),
  });
}
