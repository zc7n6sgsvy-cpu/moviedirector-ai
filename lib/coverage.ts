import type { Project, Shot } from '@/lib/types';
import { addShotToScene, ensureProjectHierarchy } from '@/lib/episode-hierarchy';

export const COVERAGE_BEATS = [
  {
    key: 'wide',
    camera: 'Wide establishing',
    suffix: 'Wide coverage of the locked scene still — geography, full bodies, same set.',
  },
  {
    key: 'ots',
    camera: 'Over-the-shoulder',
    suffix: 'Over-the-shoulder coverage — keep screen direction and wardrobe from the locked still.',
  },
  {
    key: 'closeup',
    camera: 'Close-up',
    suffix: 'Close-up coverage — same face, same light, tighter frame, no redesign.',
  },
  {
    key: 'insert',
    camera: 'Insert / detail',
    suffix: 'Insert coverage of the story prop or hands — match the locked still exactly.',
  },
] as const;

export function expandFourShotCoverage(project: Project, sourceShotId: string): Project {
  const next = ensureProjectHierarchy(project);
  const source = (next.shots || []).find((shot) => shot.id === sourceShotId);
  if (!source?.imageUrl) {
    throw new Error('Lock a scene still before expanding coverage.');
  }
  const sceneId = source.sceneId || next.scenes?.[0]?.id;
  if (!sceneId) throw new Error('Bind the still to a scene before expanding coverage.');

  let updated = next;
  for (const beat of COVERAGE_BEATS) {
    updated = addShotToScene(updated, sceneId, {
      description: `${source.description} ${beat.suffix}`,
      camera: beat.camera,
      duration: Math.min(source.duration || 5, 5),
      characterIds: source.characterIds,
      environmentId: source.environmentId,
      imageUrl: source.imageUrl,
      lastFrameUrl: source.imageUrl,
      coverageOfShotId: source.id,
      coverageKind: beat.key,
      emotion: source.emotion,
      dialogue: source.dialogue,
    });
  }
  return updated;
}

export function isCoverageShot(shot: Shot): boolean {
  return Boolean(shot.coverageKind);
}
