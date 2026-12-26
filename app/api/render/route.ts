import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Project from '@/models/Project';
import RenderJob from '@/models/RenderJob';
import User from '@/models/User';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { isValidObjectId } from '@/lib/ids';
import { readJsonObject } from '@/lib/request-json';
import {
  buildMasterEpisodePlan,
  ffmpegAvailable,
  planHasProgramMedia,
  renderMasterEpisodeFile,
} from '@/lib/master-render';
import { persistBufferAsset } from '@/lib/storage';
import { loadOwnedCommercialSpots, commercialIdsFromBreaks } from '@/lib/commercial-spots';
import type { Project as ProjectShape } from '@/lib/types';
import { RETURN_AFTER } from '@/lib/mongo-options';
import {
  normalizeBrandWatermark,
  parseWatermarkOverride,
  shouldApplyBrandWatermark,
  watermarkSnapshot,
} from '@/lib/brand-watermark';

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit(`render:${auth.userId}:${clientIp(req)}`, 10, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = parsed.data;
  const { projectId, dropStillBridges, aiAssemble, masterEpisode, episodeId, includeOpener, includeCredits, watermark } = body as {
    projectId?: string;
    dropStillBridges?: boolean;
    aiAssemble?: boolean;
    masterEpisode?: boolean;
    episodeId?: string;
    includeOpener?: boolean;
    includeCredits?: boolean;
    watermark?: unknown;
  };
  if (!projectId) return NextResponse.json({ error: 'projectId required' }, { status: 400 });
  if (!isValidObjectId(projectId)) return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });

  await dbConnect();
  const project = await Project.findOne({ _id: projectId, userId: auth.userId });
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 });

  type ShotRow = {
    videoUrl?: string;
    imageUrl?: string;
    shotKind?: string;
    isTransition?: boolean;
    number?: number;
    description?: string;
    voiceAudioUrl?: string;
    voiceoverScript?: string;
    duration?: number;
    episodeId?: string;
    sceneId?: string;
    id?: string;
  };

  let shots = (project.shots || []) as ShotRow[];
  if (dropStillBridges || aiAssemble) {
    shots = shots.filter((s) => {
      const isTr = s.shotKind === 'transition' || s.isTransition;
      if (!isTr) return true;
      return !!s.videoUrl;
    });
  }

  const wantsMaster = Boolean(masterEpisode || aiAssemble);
  const commercials = await loadOwnedCommercialSpots(auth.userId, commercialIdsFromBreaks(project.commercialBreaks));
  const user = await User.findById(auth.userId).select('crew brandWatermark');
  const brandWatermark = normalizeBrandWatermark(user?.brandWatermark);
  const watermarkOverride = parseWatermarkOverride(watermark);
  const applyWatermark = wantsMaster && shouldApplyBrandWatermark(brandWatermark, watermarkOverride);
  const plannedWatermark = watermarkSnapshot(brandWatermark, applyWatermark);
  const plan = wantsMaster
    ? buildMasterEpisodePlan({
        project: project.toObject() as unknown as ProjectShape,
        episodeId: episodeId || (project.episodes as Array<{ id?: string }> | undefined)?.[0]?.id,
        commercials,
        includeOpener: includeOpener !== false,
        includeClosing: Boolean((project.get('soundtrack') as { closing?: { enabled?: boolean } } | undefined)?.closing?.enabled),
        includeCredits: Boolean(includeCredits),
        crew: user?.crew,
      })
    : null;

  const clipUrls = wantsMaster && plan
    ? plan.segments.map((segment) => segment.videoUrl).filter((url): url is string => Boolean(url))
    : (shots.map((s) => s.videoUrl).filter(Boolean) as string[]);

  if (wantsMaster && plan && !planHasProgramMedia(plan)) {
    return NextResponse.json(
      {
        error: 'No episode media to render',
        hint: 'Generate frames or clips for this episode, then render the master.',
      },
      { status: 400 }
    );
  }

  if (!wantsMaster && clipUrls.length < 1) {
    return NextResponse.json(
      {
        error: 'No video clips to render',
        hint: 'Generate story clips (and optional transition bridge clips) first, then let AI assemble.',
      },
      { status: 400 }
    );
  }

  const job = await RenderJob.create({
    userId: auth.userId,
    projectId,
    clipUrls,
    status: 'pending',
    progress: 0,
    episodeId: plan?.episodeId,
    masterEpisode: wantsMaster,
    aspectRatio: plan?.aspectRatio,
    assemblyPlan: plan || undefined,
    ...plannedWatermark,
  });

  const workerUrl = process.env.RENDER_WORKER_URL;
  const canLocalMaster = Boolean(wantsMaster && plan && (await ffmpegAvailable()));
  if (canLocalMaster && plan) {
    try {
      job.status = 'processing';
      job.progress = 15;
      await job.save();
      const rendered = await renderMasterEpisodeFile(plan, {
        settings: brandWatermark,
        override: watermarkOverride,
      });
      const stored = await persistBufferAsset(
        rendered.buffer,
        `renders/${projectId}/${plan.episodeId || 'feature'}.mp4`,
        'video/mp4'
      );
      job.status = 'done';
      job.progress = 100;
      job.outputUrl = stored.url;
      job.watermarkApplied = rendered.watermark.watermarkApplied;
      job.watermarkPosition = rendered.watermark.watermarkPosition;
      job.watermarkImageUrl = rendered.watermark.watermarkImageUrl;
      job.watermarkOpacity = rendered.watermark.watermarkOpacity;
      job.watermarkScale = rendered.watermark.watermarkScale;
      await job.save();
      const existing = ((project.masterRenders || []) as Array<{ episodeId?: string }>).filter(
        (row) => (row.episodeId || '') !== (plan.episodeId || '')
      );
      await Project.findOneAndUpdate(
        { _id: projectId, userId: auth.userId },
        {
          $set: {
            masterRenders: [
              ...existing,
              {
                episodeId: plan.episodeId,
                url: stored.url,
                renderedAt: new Date().toISOString(),
                aspectRatio: plan.aspectRatio,
                ...rendered.watermark,
              },
            ],
          },
        },
        RETURN_AFTER
      );
    } catch (err) {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : 'Master render failed';
      await job.save();
    }
  } else if (workerUrl) {
    fetch(`${workerUrl.replace(/\/$/, '')}/render`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.RENDER_WORKER_SECRET || ''}`,
      },
      body: JSON.stringify({
        jobId: job._id.toString(),
        clipUrls,
        projectTitle: project.title,
        aiAssemble: !!aiAssemble,
        masterEpisode: wantsMaster,
        assemblyPlan: plan,
        brandWatermark: applyWatermark ? brandWatermark : { ...brandWatermark, enabled: false },
        watermark: watermarkOverride || (applyWatermark ? 'on' : 'off'),
        shots: shots.map((s) => ({
          number: s.number,
          description: s.description,
          duration: s.duration,
          videoUrl: s.videoUrl,
          voiceAudioUrl: s.voiceAudioUrl,
          voiceoverScript: s.voiceoverScript,
          isTransition: s.shotKind === 'transition' || s.isTransition,
        })),
      }),
    }).catch(() => {});
  }

  const refreshed = await RenderJob.findById(job._id);
  return NextResponse.json({
    jobId: job._id.toString(),
    status: refreshed?.status || job.status,
    clipCount: clipUrls.length,
    workerQueued: !!workerUrl,
    aiAssemble: !!aiAssemble,
    masterEpisode: wantsMaster,
    outputUrl: refreshed?.outputUrl,
    error: refreshed?.error,
    droppedStillBridges: !!(dropStillBridges || aiAssemble),
    plan,
    watermarkApplied: Boolean(refreshed?.watermarkApplied),
    watermarkPosition: refreshed?.watermarkPosition,
    watermarkImageUrl: refreshed?.watermarkImageUrl,
  });
}
