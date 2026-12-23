import dbConnect from '@/lib/mongodb';
import GenerationJob from '@/models/GenerationJob';
import Project from '@/models/Project';
import { editImage, generateImage, generateVideo } from '@/lib/xai';
import { persistRemoteAsset } from '@/lib/storage';
import { refundCredits, estimateVideoCharge, estimateImageCharge } from '@/lib/billing';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import {
  appendBrandFusionDirective,
  mergeBrandFusionReferenceUrls,
} from '@/lib/brand-fusion';
import { applyShotDirectorControls } from '@/lib/director-controls';

function itemRefundAmount(
  jobMode: string,
  item: { creditsReserved?: number },
  duration?: number
): number {
  if (item.creditsReserved && item.creditsReserved > 0) return item.creditsReserved;
  if (jobMode === 'image') return estimateImageCharge();
  return estimateVideoCharge(duration || 8);
}

export async function processGenerationJob(jobId: string) {
  await dbConnect();
  const job = await GenerationJob.findById(jobId);
  if (!job || job.status === 'done' || job.status === 'failed') return;

  job.status = 'processing';
  await job.save();

  const project = await Project.findOne({ _id: job.projectId, userId: job.userId });
  if (!project) {
    job.status = 'failed';
    job.error = 'Project not found';
    await job.save();
    if (job.creditsReserved) {
      await refundCredits(job.userId.toString(), job.creditsReserved, {
        description: 'Refund: project missing for batch job',
        jobId: job._id.toString(),
      }).catch(() => {});
    }
    return;
  }

  const shots = (project.shots || []) as Array<Record<string, unknown>>;
  let completed = 0;
  let refundedCredits = 0;

  for (const item of job.items) {
    if (item.status === 'done') {
      completed += 1;
      continue;
    }

    item.status = 'processing';
    await job.save();

    const shot = shots.find((s) => s.id === item.shotId);
    if (!shot) {
      item.status = 'failed';
      item.error = 'Shot not found';
      const refundAmt = itemRefundAmount(job.mode, item, 8);
      await refundCredits(job.userId.toString(), refundAmt, {
        description: 'Refund: shot not found',
        projectId: job.projectId.toString(),
        jobId: job._id.toString(),
        shotId: item.shotId,
      }).catch(() => {});
      refundedCredits += refundAmt;
      await job.save();
      continue;
    }

    try {
      if (job.mode === 'image') {
        const prompt = applyShotDirectorControls(
          appendBrandFusionDirective(
            item.prompt || String(shot.description || ''),
            project.brandFusion
          ),
          shot,
          'frame'
        );
        const fusionRefs = mergeBrandFusionReferenceUrls([], project.brandFusion, 3);
        const result = fusionRefs.length
          ? await editImage(prompt, fusionRefs, '16:9')
          : await generateImage(prompt);
        const stored = await persistRemoteAsset(result.url, `frames/${job.projectId}/${item.shotId}.jpg`);
        item.imageUrl = stored.url;
        shot.imageUrl = stored.url;
      } else {
        const prompt = applyShotDirectorControls(
          appendBrandFusionDirective(
            item.prompt || String(shot.description || ''),
            project.brandFusion
          ),
          shot,
          'video'
        );
        const referenceImageUrls = mergeBrandFusionReferenceUrls(
          [
            (project.style as { referenceImageUrl?: string })?.referenceImageUrl,
            ...((project.characters as Array<{ referenceImageUrl?: string; id?: string }>) || [])
              .filter((c) => (shot.characterIds as string[] | undefined)?.includes(c.id || ''))
              .map((c) => c.referenceImageUrl)
              .filter(Boolean),
          ].filter(Boolean) as string[],
          project.brandFusion,
          14
        );

        const prevShot = shots
          .filter((s) => Number(s.number) < Number(shot.number) && s.videoUrl)
          .sort((a, b) => Number(b.number) - Number(a.number))[0];

        const voiceIds = (
          (project.characters as Array<{ id?: string; ttsVoiceId?: string; voiceProfile?: { presetVoiceId?: string } }>) ||
          []
        )
          .filter((c) => (shot.characterIds as string[] | undefined)?.includes(c.id || ''))
          .map((c) => c.ttsVoiceId || c.voiceProfile?.presetVoiceId)
          .filter(Boolean) as string[];

        const mode = prevShot?.videoUrl && !shot.imageUrl
          ? 'extend-video'
          : shot.imageUrl
            ? 'image-to-video'
            : referenceImageUrls.length
              ? 'reference-to-video'
              : 'text-to-video';

        const result = await generateVideo({
          prompt,
          mode: shot.imageUrl || referenceImageUrls.length ? 'reference-to-video' : mode,
          imageUrl: (shot.imageUrl as string | undefined) || undefined,
          videoUrl: mode === 'extend-video' ? (prevShot?.videoUrl as string | undefined) : undefined,
          lastFrameUrl: typeof shot.lastFrameUrl === 'string' ? shot.lastFrameUrl : undefined,
          referenceImageUrls: referenceImageUrls.slice(0, 14),
          referenceVoiceIds: voiceIds.length ? voiceIds.slice(0, 3) : undefined,
          keyframes: Array.isArray(shot.keyframes)
            ? (shot.keyframes as Array<{ imageUrl: string; timestampSec: number }>)
            : undefined,
          duration: Number(shot.duration) || 8,
          quality: 'final',
        });

        const stored = await persistRemoteAsset(result.url, `clips/${job.projectId}/${item.shotId}.mp4`);
        item.videoUrl = stored.url;
        shot.videoUrl = stored.url;
        await recordAuthorshipEvents(job.projectId.toString(), { userId: job.userId.toString() }, [
          {
            type: 'video_generation',
            summary: `Batch video generation · shot ${item.shotId}`,
            payload: {
              shotId: item.shotId,
              model: result.model || 'grok-imagine-video',
              engine: 'xai',
              prompt,
              referenceSlots: referenceImageUrls.slice(0, 14).map((url, idx) => ({ slot: `IMAGE_${idx}`, url })),
              lastFrameUrl: typeof shot.lastFrameUrl === 'string' ? shot.lastFrameUrl : null,
              videoUrl: stored.url,
            },
          },
        ]);
      }

      item.status = 'done';
      completed += 1;
      job.progress = Math.round((completed / job.items.length) * 100);
      project.shots = shots;
      project.markModified('shots');
      await project.save();
      await job.save();
    } catch (err) {
      item.status = 'failed';
      item.error = err instanceof Error ? err.message : 'Generation failed';

      const refundAmt = itemRefundAmount(job.mode, item, Number(shot.duration) || 8);
      await refundCredits(job.userId.toString(), refundAmt, {
        description: `Refund: generation failed — ${item.error}`,
        projectId: job.projectId.toString(),
        jobId: job._id.toString(),
        shotId: item.shotId,
      }).catch(() => {});
      refundedCredits += refundAmt;

      await job.save();
    }
  }

  const failed = job.items.filter((i) => i.status === 'failed').length;
  const done = job.items.filter((i) => i.status === 'done').length;
  job.status = failed === job.items.length ? 'failed' : done === job.items.length ? 'done' : 'processing';
  job.progress = Math.round((done / job.items.length) * 100);
  if (failed > 0 && done === 0) job.error = 'All generations failed';
  if (refundedCredits > 0) {
    job.error = (job.error ? job.error + ' · ' : '') + `Refunded ${refundedCredits} credits for failed items`;
  }
  await job.save();
}
