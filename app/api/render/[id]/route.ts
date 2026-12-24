import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import RenderJob from '@/models/RenderJob';
import { requireAuth } from '@/lib/auth';
import { secretsEqual } from '@/lib/input';
import { isValidObjectId } from '@/lib/ids';
import { RETURN_AFTER } from '@/lib/mongo-options';
import Project from '@/models/Project';
import { sanitizeHttpsUrl } from '@/lib/safe-url';
import { readJsonObject } from '@/lib/request-json';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Render job not found' }, { status: 404 });
  await dbConnect();
  const job = await RenderJob.findOne({ _id: id, userId: auth.userId });
  if (!job) return NextResponse.json({ error: 'Render job not found' }, { status: 404 });

  return NextResponse.json({
    id: job._id.toString(),
    status: job.status,
    progress: job.progress,
    outputUrl: job.outputUrl,
    error: job.error,
    clipCount: job.clipUrls.length,
    masterEpisode: Boolean(job.masterEpisode),
    episodeId: job.episodeId,
    watermarkApplied: Boolean(job.watermarkApplied),
    watermarkPosition: job.watermarkPosition,
    watermarkImageUrl: job.watermarkImageUrl,
    watermarkOpacity: job.watermarkOpacity,
    watermarkScale: job.watermarkScale,
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const secret = process.env.RENDER_WORKER_SECRET;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!secret || !secretsEqual(bearer, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  if (!isValidObjectId(id)) return NextResponse.json({ error: 'Render job not found' }, { status: 404 });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;

  await dbConnect();

  const rawOutputUrl = typeof body.outputUrl === 'string' ? body.outputUrl : '';
  const outputUrl = rawOutputUrl ? sanitizeHttpsUrl(rawOutputUrl, 2000) : undefined;
  if (rawOutputUrl && !outputUrl) {
    return NextResponse.json({ error: 'outputUrl must be a public https URL' }, { status: 400 });
  }

  const watermarkPatch: Record<string, unknown> = {};
  if (body.watermarkApplied !== undefined) watermarkPatch.watermarkApplied = Boolean(body.watermarkApplied);
  if (typeof body.watermarkPosition === 'string') watermarkPatch.watermarkPosition = body.watermarkPosition;
  if (typeof body.watermarkImageUrl === 'string' && body.watermarkImageUrl) {
    const watermarkImageUrl = sanitizeHttpsUrl(body.watermarkImageUrl, 2000);
    if (watermarkImageUrl) watermarkPatch.watermarkImageUrl = watermarkImageUrl;
  }
  if (typeof body.watermarkOpacity === 'number') watermarkPatch.watermarkOpacity = body.watermarkOpacity;
  if (typeof body.watermarkScale === 'number') watermarkPatch.watermarkScale = body.watermarkScale;

  const job = await RenderJob.findByIdAndUpdate(
    id,
    {
      $set: {
        status: body.status,
        progress: body.progress,
        outputUrl,
        error: body.error,
        ...watermarkPatch,
      },
    },
    RETURN_AFTER
  );

  if (!job) return NextResponse.json({ error: 'Render job not found' }, { status: 404 });

  if (job.masterEpisode && job.status === 'done' && outputUrl) {
    const project = await Project.findById(job.projectId);
    if (project) {
      const existing = ((project.masterRenders || []) as Array<{ episodeId?: string }>).filter(
        (row) => (row.episodeId || '') !== (job.episodeId || '')
      );
      project.masterRenders = [
        ...existing,
        {
          episodeId: job.episodeId,
          url: outputUrl,
          renderedAt: new Date().toISOString(),
          aspectRatio: job.aspectRatio || '16:9',
          watermarkApplied: Boolean(job.watermarkApplied),
          watermarkPosition: job.watermarkPosition,
          watermarkImageUrl: job.watermarkImageUrl,
          watermarkOpacity: job.watermarkOpacity,
          watermarkScale: job.watermarkScale,
        },
      ];
      project.markModified('masterRenders');
      await project.save();
    }
  }

  return NextResponse.json({ success: true });
}
