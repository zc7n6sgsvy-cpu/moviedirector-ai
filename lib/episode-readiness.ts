/**
 * Pre-render episode continuity and readiness report.
 * Pure inspection of scenes, shots, bound refs, clips, and watermark settings.
 */

import { brandFusionReady, shouldOfferBrandFusion } from '@/lib/brand-fusion';
import { normalizeBrandWatermark, type BrandWatermarkSettings } from '@/lib/brand-watermark';
import type { Character, EnvironmentLocation, Project, SceneBeat, Shot } from '@/lib/types';

export type ReadinessWarningKind =
  | 'missing_cast_ref'
  | 'missing_location_ref'
  | 'missing_fusion_plates'
  | 'unbound_cast'
  | 'unbound_location'
  | 'still_only'
  | 'missing_frame'
  | 'watermark';

export type ReadinessWarning = {
  kind: ReadinessWarningKind;
  shotId?: string;
  shotNumber?: number;
  sceneId?: string;
  message: string;
  hint: string;
};

export type SceneCoverage = {
  id: string;
  title: string;
  shotCount: number;
  readyCount: number;
  stillOnlyCount: number;
  missingFrameCount: number;
};

export type WatermarkReadiness = {
  enabled: boolean;
  hasImage: boolean;
  renderOn: boolean;
  status: 'on' | 'off' | 'missing';
  label: string;
};

export type EpisodeReadinessReport = {
  readyCount: number;
  stillOnlyCount: number;
  missingFrameCount: number;
  shotCount: number;
  sceneCount: number;
  clipCoveragePct: number;
  missingRefWarnings: ReadinessWarning[];
  watermark: WatermarkReadiness;
  hints: string[];
  scenes: SceneCoverage[];
  readyToRender: boolean;
};

export type EpisodeReadinessInput = {
  shots?: Array<Partial<Shot> & { id?: string }>;
  scenes?: Array<Partial<SceneBeat>>;
  characters?: Array<Partial<Character> & { id?: string }>;
  environments?: Array<Partial<EnvironmentLocation> & { id?: string }>;
  defaultEnvironmentId?: string;
  type?: string;
  brandFusion?: unknown;
  brandWatermark?: unknown;
  renderWatermarkOn?: boolean;
};

function asShots(input: EpisodeReadinessInput): Array<Partial<Shot> & { id?: string }> {
  return Array.isArray(input.shots) ? input.shots : [];
}

function characterHasRef(character?: Partial<Character> | null): boolean {
  if (!character) return false;
  if (typeof character.referenceImageUrl === 'string' && character.referenceImageUrl.trim()) return true;
  const extras = character.visualReferenceUrls || [];
  if (extras.some((url) => typeof url === 'string' && url.trim())) return true;
  const locked = character.consistencyLock?.referenceUrls || [];
  return locked.some((url) => typeof url === 'string' && url.trim());
}

function environmentHasRef(env?: Partial<EnvironmentLocation> | null): boolean {
  if (!env) return false;
  if (typeof env.referenceImageUrl === 'string' && env.referenceImageUrl.trim()) return true;
  const extras = env.visualReferenceUrls || [];
  if (extras.some((url) => typeof url === 'string' && url.trim())) return true;
  const locked = env.consistencyLock?.referenceUrls || [];
  return locked.some((url) => typeof url === 'string' && url.trim());
}

function sceneTitle(scene: Partial<SceneBeat> | undefined, index: number): string {
  const title = String(scene?.title || '').trim();
  if (title) return title;
  const number = Number(scene?.number);
  return Number.isFinite(number) && number > 0 ? `Scene ${number}` : `Scene ${index + 1}`;
}

function groupShots(
  input: EpisodeReadinessInput,
  shots: Array<Partial<Shot> & { id?: string }>
): Array<{ scene: Partial<SceneBeat> | undefined; shots: Array<Partial<Shot> & { id?: string }> }> {
  const scenes = Array.isArray(input.scenes) ? input.scenes : [];
  if (scenes.length) {
    return scenes.map((scene) => {
      const ids = new Set(scene.shotIds || []);
      const grouped = shots.filter(
        (shot) => (shot.sceneId && shot.sceneId === scene.id) || (shot.id && ids.has(shot.id))
      );
      return { scene, shots: grouped };
    });
  }
  const byScene = new Map<string, Array<Partial<Shot> & { id?: string }>>();
  for (const shot of shots) {
    const key = shot.sceneId || '_all';
    const list = byScene.get(key) || [];
    list.push(shot);
    byScene.set(key, list);
  }
  return [...byScene.entries()].map(([id, grouped], index) => ({
    scene: id === '_all' ? { id: 'episode', title: 'Episode', number: 1 } : { id, title: `Scene ${index + 1}` },
    shots: grouped,
  }));
}

function watermarkStatus(input: EpisodeReadinessInput): WatermarkReadiness {
  const settings: BrandWatermarkSettings = normalizeBrandWatermark(input.brandWatermark);
  const hasImage = Boolean(settings.imageUrl);
  const renderOn = input.renderWatermarkOn !== false && settings.enabled && hasImage;
  if (!hasImage) {
    return {
      enabled: false,
      hasImage: false,
      renderOn: false,
      status: 'missing',
      label: 'Brand Watermark missing — upload a logo in Studio Profile or render a clean master.',
    };
  }
  if (renderOn) {
    return {
      enabled: true,
      hasImage: true,
      renderOn: true,
      status: 'on',
      label: 'Brand Watermark On — full-episode master will stamp the logo.',
    };
  }
  return {
    enabled: settings.enabled,
    hasImage: true,
    renderOn: false,
    status: 'off',
    label: 'Brand Watermark Off — clean master, logo stays in Studio Profile.',
  };
}

export function inspectEpisodeReadiness(input: EpisodeReadinessInput | Project | null | undefined): EpisodeReadinessReport {
  const src: EpisodeReadinessInput = input && typeof input === 'object' ? input : {};
  const shots = asShots(src);
  const characters = Array.isArray(src.characters) ? src.characters : [];
  const environments = Array.isArray(src.environments) ? src.environments : [];
  const characterById = new Map(characters.filter((c) => c.id).map((c) => [String(c.id), c]));
  const environmentById = new Map(environments.filter((e) => e.id).map((e) => [String(e.id), e]));

  const readyCount = shots.filter((shot) => Boolean(shot.videoUrl)).length;
  const stillOnlyCount = shots.filter((shot) => Boolean(shot.imageUrl) && !shot.videoUrl).length;
  const missingFrameCount = shots.filter((shot) => !shot.imageUrl && !shot.videoUrl).length;
  const shotCount = shots.length;
  const clipCoveragePct = shotCount ? Math.round((readyCount / shotCount) * 100) : 0;

  const warnings: ReadinessWarning[] = [];
  const hints: string[] = [];

  if (shouldOfferBrandFusion(src.type) && src.type === 'brand-fusion' && !brandFusionReady(src.brandFusion)) {
    warnings.push({
      kind: 'missing_fusion_plates',
      message: 'Brand Fusion is missing Brand A or Brand B plates.',
      hint: 'Upload both brand packs in Concept so frames and clips keep the collision locked.',
    });
  }

  for (const shot of shots) {
    const shotNumber = typeof shot.number === 'number' ? shot.number : undefined;
    const label = shotNumber ? `Shot ${shotNumber}` : 'A shot';

    if (!shot.imageUrl && !shot.videoUrl) {
      warnings.push({
        kind: 'missing_frame',
        shotId: shot.id,
        shotNumber,
        sceneId: shot.sceneId,
        message: `${label} has no still or clip.`,
        hint: 'Generate the frame on Storyboard before the episode render.',
      });
    } else if (shot.imageUrl && !shot.videoUrl) {
      warnings.push({
        kind: 'still_only',
        shotId: shot.id,
        shotNumber,
        sceneId: shot.sceneId,
        message: `${label} is still-only.`,
        hint: 'Animate the still in Clip Lab, or accept a held frame in the master.',
      });
    }

    const tagged = Array.isArray(shot.characterIds) ? shot.characterIds : [];
    if (!tagged.length && (src.type === 'sitcom' || src.type === 'film' || src.type === 'anime') && characters.length) {
      warnings.push({
        kind: 'unbound_cast',
        shotId: shot.id,
        shotNumber,
        sceneId: shot.sceneId,
        message: `${label} has no bound cast.`,
        hint: 'Tag the speaking cast on the shot card so faces stay continuous.',
      });
    }
    for (const characterId of tagged) {
      const character = characterById.get(characterId);
      if (!characterHasRef(character)) {
        warnings.push({
          kind: 'missing_cast_ref',
          shotId: shot.id,
          shotNumber,
          sceneId: shot.sceneId,
          message: `${label} is missing a cast reference plate.`,
          hint: 'Lock a reference still in Ensemble for every tagged character.',
        });
        break;
      }
    }

    const envId = shot.environmentId || src.defaultEnvironmentId;
    if (!envId && environments.length) {
      warnings.push({
        kind: 'unbound_location',
        shotId: shot.id,
        shotNumber,
        sceneId: shot.sceneId,
        message: `${label} has no locked set.`,
        hint: 'Bind a set from SETS so the location does not drift between shots.',
      });
    } else if (envId) {
      const env = environmentById.get(envId);
      if (!environmentHasRef(env)) {
        warnings.push({
          kind: 'missing_location_ref',
          shotId: shot.id,
          shotNumber,
          sceneId: shot.sceneId,
          message: `${label} is missing a location reference plate.`,
          hint: 'Generate or upload a set plate in SETS before rendering.',
        });
      }
    }
  }

  const watermark = watermarkStatus(src);
  if (watermark.status === 'missing') {
    warnings.push({
      kind: 'watermark',
      message: watermark.label,
      hint: 'Upload a Brand Watermark in Studio Profile, or leave the render toggle Off for a clean master.',
    });
  }

  const grouped = groupShots(src, shots);
  const scenes: SceneCoverage[] = grouped.map((group, index) => ({
    id: String(group.scene?.id || `scene-${index + 1}`),
    title: sceneTitle(group.scene, index),
    shotCount: group.shots.length,
    readyCount: group.shots.filter((shot) => Boolean(shot.videoUrl)).length,
    stillOnlyCount: group.shots.filter((shot) => Boolean(shot.imageUrl) && !shot.videoUrl).length,
    missingFrameCount: group.shots.filter((shot) => !shot.imageUrl && !shot.videoUrl).length,
  }));

  if (!shotCount) hints.push('Build the shot list in Concept so Episode Readiness has coverage to inspect.');
  if (missingFrameCount) hints.push(`Generate ${missingFrameCount} missing frame${missingFrameCount === 1 ? '' : 's'} on Storyboard.`);
  if (stillOnlyCount) hints.push(`Animate ${stillOnlyCount} still-only shot${stillOnlyCount === 1 ? '' : 's'} before the hero master.`);
  if (warnings.some((row) => row.kind === 'missing_cast_ref' || row.kind === 'unbound_cast')) {
    hints.push('Bind cast and lock reference plates so faces hold across the episode.');
  }
  if (warnings.some((row) => row.kind === 'missing_location_ref' || row.kind === 'unbound_location')) {
    hints.push('Lock set plates on each shot to keep locations continuous.');
  }
  if (warnings.some((row) => row.kind === 'missing_fusion_plates')) {
    hints.push('Finish Brand A and Brand B plates before the fusion render.');
  }
  // Watermark status already renders once on the Episode Readiness card.
  if (readyCount === shotCount && shotCount > 0 && !warnings.some((row) => row.kind !== 'still_only' && row.kind !== 'watermark')) {
    hints.push('Clip coverage is complete. Review Episode Readiness, then render the master.');
  }
  if (!hints.length) hints.push('Coverage looks ready. Confirm watermark, then render the episode.');

  const blocking = warnings.filter(
    (row) => row.kind === 'missing_frame' || row.kind === 'missing_fusion_plates'
  );

  return {
    readyCount,
    stillOnlyCount,
    missingFrameCount,
    shotCount,
    sceneCount: scenes.length,
    clipCoveragePct,
    missingRefWarnings: warnings,
    watermark,
    hints: [...new Set(hints)].slice(0, 6),
    scenes,
    readyToRender: shotCount > 0 && missingFrameCount === 0 && blocking.length === 0,
  };
}

export function snapshotProjectForReadiness(
  project: Project | EpisodeReadinessInput | null | undefined,
  extras?: { brandWatermark?: unknown; renderWatermarkOn?: boolean }
): EpisodeReadinessInput {
  if (!project) return { ...extras };
  return {
    shots: project.shots,
    scenes: 'scenes' in project ? project.scenes : undefined,
    characters: project.characters,
    environments: 'environments' in project ? project.environments : undefined,
    defaultEnvironmentId: 'defaultEnvironmentId' in project ? project.defaultEnvironmentId : undefined,
    type: project.type,
    brandFusion: 'brandFusion' in project ? project.brandFusion : undefined,
    brandWatermark: extras?.brandWatermark,
    renderWatermarkOn: extras?.renderWatermarkOn,
  };
}
