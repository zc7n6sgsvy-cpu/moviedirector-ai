import mongoose from 'mongoose';
import Project from '@/models/Project';
import Commercial from '@/models/Commercial';
import { assertCanCreateProject, ProjectLimitError } from '@/lib/billing';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import {
  STARTER_TEMPLATE_ID,
  buildStarterCommercial,
  buildStarterShowTemplate,
  starterAssetBaseUrl,
} from '@/lib/starter-template';

export { ProjectLimitError };

export async function createStarterShow(opts: {
  userId: string;
  username: string;
}): Promise<{ project: Record<string, unknown>; commercialId: string }> {
  const currentCount = await Project.countDocuments({ userId: opts.userId });
  await assertCanCreateProject(opts.userId, currentCount);

  const commercialDraft = buildStarterCommercial(starterAssetBaseUrl());
  const commercial = await Commercial.create({
    userId: opts.userId,
    ...commercialDraft,
  });

  const draft = buildStarterShowTemplate({
    commercialId: commercial._id.toString(),
    baseUrl: starterAssetBaseUrl(),
  });

  const project = await Project.create({
    userId: new mongoose.Types.ObjectId(opts.userId),
    title: draft.title,
    type: draft.type,
    format: draft.format,
    logline: draft.logline,
    concept: draft.concept,
    synopsis: draft.synopsis,
    style: draft.style,
    generationSettings: draft.generationSettings as unknown as Record<string, unknown>,
    characters: draft.characters,
    environments: draft.environments,
    defaultEnvironmentId: draft.defaultEnvironmentId,
    episodes: draft.episodes,
    scenes: draft.scenes,
    shots: draft.shots,
    assetRig: draft.assetRig as unknown as Record<string, unknown>,
    commercialBreaks: draft.commercialBreaks,
    starterTemplateId: STARTER_TEMPLATE_ID,
  });

  commercial.projectId = project._id;
  await commercial.save();

  await recordAuthorshipEvents(
    project._id.toString(),
    { userId: opts.userId, username: opts.username },
    [
      {
        type: 'project_created',
        summary: 'Production opened from the starter pilot template',
        payload: { templateId: STARTER_TEMPLATE_ID, format: 'show' },
      },
      {
        type: 'starter_template_applied',
        summary: '1-click starter show wired with Continuity Lock slots and a mid-roll sponsor',
        payload: {
          templateId: STARTER_TEMPLATE_ID,
          scenes: draft.scenes.length,
          shots: draft.shots.length,
          plates: draft.assetRig.plates.length,
          trialSeconds: draft.shots.reduce((sum, shot) => sum + shot.duration, 0),
        },
      },
      ...draft.scenes.map((scene) => ({
        type: 'scene_added' as const,
        summary: `Scene added: ${scene.title}`,
        payload: { id: scene.id, number: scene.number, title: scene.title },
      })),
      ...draft.assetRig.plates.map((plate) => ({
        type: 'plate_attached' as const,
        summary: `Continuity Lock plate attached: ${plate.label}`,
        payload: { id: plate.id, kind: plate.kind, label: plate.label, imageUrl: plate.imageUrl },
      })),
      {
        type: 'commercial_break_attached',
        summary: 'Sponsor midroll attached',
        payload: {
          commercialId: commercial._id.toString(),
          slot: 'midroll',
          afterShotId: 'shot-2',
        },
      },
    ]
  );

  return { project: project.toObject() as unknown as Record<string, unknown>, commercialId: commercial._id.toString() };
}
