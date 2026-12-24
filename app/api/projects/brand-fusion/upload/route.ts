import { NextRequest, NextResponse } from 'next/server';
import { put } from '@vercel/blob';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-log';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';
import {
  applyBrandFusionAsset,
  normalizeBrandFusion,
  normalizeBrandFusionSide,
  validateBrandFusionUpload,
} from '@/lib/brand-fusion';

export const maxDuration = 60;

/**
 * POST /api/projects/brand-fusion/upload
 * Authenticated Brand A / Brand B plate upload to Vercel Blob.
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`upload-bf:${auth.userId}:${clientIp(req)}`, 30, 10 * 60 * 1000);
  if (!limited.ok) {
    logSecurityEvent('rate_limited', { route: '/api/projects/brand-fusion/upload', userId: auth.userId });
    return NextResponse.json({ error: 'Too many uploads. Try again shortly.' }, { status: 429 });
  }

  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file is required' }, { status: 400 });
  }

  const side = normalizeBrandFusionSide(form.get('brand') || form.get('side'));
  if (!side) {
    return NextResponse.json({ error: 'brand must be A or B' }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const valid = validateBrandFusionUpload({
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

  const projectId = String(form.get('projectId') || '');
  const label = String(form.get('label') || file.name || '').trim().slice(0, 80);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || `brand-${side.toLowerCase()}.png`;
  const folder = isValidObjectId(projectId) ? projectId : 'unassigned';

  let existingProject = null;
  if (isValidObjectId(projectId)) {
    await dbConnect();
    existingProject = await Project.findOne({ _id: projectId, userId: auth.userId });
    if (!existingProject) {
      logSecurityEvent('ownership_denied', { route: '/api/projects/brand-fusion/upload', userId: auth.userId });
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
  }

  const blob = await put(
    `brand-fusion/${auth.userId}/${folder}/brand-${side.toLowerCase()}/${Date.now()}-${safeName}`,
    Buffer.from(bytes),
    {
      access: 'public',
      contentType: valid.contentType,
      addRandomSuffix: true,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    }
  );

  let brandFusion = applyBrandFusionAsset(null, side, { url: blob.url, label: label || undefined });

  if (existingProject) {
    brandFusion = applyBrandFusionAsset(existingProject.brandFusion, side, { url: blob.url, label: label || undefined });
    const updated = await Project.findOneAndUpdate(
      { _id: projectId, userId: auth.userId },
      { $set: { brandFusion } },
      RETURN_AFTER
    );
    if (!updated) return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    brandFusion = normalizeBrandFusion(updated.brandFusion);
  }

  return NextResponse.json({
    url: blob.url,
    persisted: true,
    brand: side,
    brandFusion,
  });
}
