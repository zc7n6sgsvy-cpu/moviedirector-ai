/**
 * Deterministic First AD project-state analyzer.
 * Inspects the active production and recommends the next directing move.
 */

import { brandFusionHasAssets, brandFusionReady, normalizeBrandFusion } from '@/lib/brand-fusion';
import type { Project, ProjectType, Shot } from '@/lib/types';

export const FIRST_AD_COACH_ACTIONS = [
  'open-storyboard',
  'animate-next-shot',
  'open-cast',
  'open-fusion',
  'open-preview',
  'render-episode',
] as const;

export type FirstAdCoachAction = (typeof FIRST_AD_COACH_ACTIONS)[number];

export type FirstAdCoachProject = {
  title?: string;
  type?: string;
  logline?: string;
  concept?: string;
  format?: string;
  shots?: Array<Partial<Shot> & { id?: string; imageUrl?: string; videoUrl?: string; sceneId?: string }>;
  characters?: Array<{ id?: string }>;
  scenes?: Array<{ id?: string; shotIds?: string[] }>;
  generationSettings?: { runtimeMinutes?: number; beatsLocked?: boolean };
  brandFusion?: unknown;
  brandWatermarkEnabled?: boolean;
  brandWatermarkHasImage?: boolean;
};

export type FirstAdCoachNextStep = {
  action: FirstAdCoachAction;
  title: string;
  detail: string;
  shotId?: string;
  shotNumber?: number;
};

export type FirstAdCoachReport = {
  readinessSummary: string;
  nextStep: FirstAdCoachNextStep;
  ideas: [string, string, string];
  framesReady: number;
  clipsReady: number;
  shotCount: number;
  scenesUnanimated: number;
  castCount: number;
};

function asShots(project: FirstAdCoachProject): Array<Partial<Shot> & { id?: string }> {
  return Array.isArray(project.shots) ? project.shots : [];
}

function sceneGroups(project: FirstAdCoachProject, shots: Array<Partial<Shot>>): Array<Array<Partial<Shot>>> {
  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  if (scenes.length) {
    return scenes.map((scene) => {
      const ids = new Set(scene.shotIds || []);
      const grouped = shots.filter((shot) => (shot.sceneId && shot.sceneId === scene.id) || (shot.id && ids.has(shot.id)));
      return grouped;
    });
  }
  const byScene = new Map<string, Array<Partial<Shot>>>();
  for (const shot of shots) {
    const key = shot.sceneId || '_all';
    const list = byScene.get(key) || [];
    list.push(shot);
    byScene.set(key, list);
  }
  return [...byScene.values()];
}

export function isFirstAdCoachAction(value: unknown): value is FirstAdCoachAction {
  return typeof value === 'string' && (FIRST_AD_COACH_ACTIONS as readonly string[]).includes(value);
}

export function buildReadinessSummary(project: FirstAdCoachProject): {
  summary: string;
  framesReady: number;
  clipsReady: number;
  shotCount: number;
  scenesUnanimated: number;
} {
  const shots = asShots(project);
  const shotCount = shots.length;
  const framesReady = shots.filter((shot) => Boolean(shot.imageUrl)).length;
  const clipsReady = shots.filter((shot) => Boolean(shot.videoUrl)).length;
  const groups = sceneGroups(project, shots);
  const scenesUnanimated = groups.filter((group) => group.length > 0 && group.every((shot) => !shot.videoUrl)).length;
  const sceneWord = scenesUnanimated === 1 ? 'scene' : 'scenes';
  const summary = `${framesReady}/${shotCount} frames ready · ${clipsReady}/${shotCount} clips animated · ${scenesUnanimated} ${sceneWord} un-animated`;
  return { summary, framesReady, clipsReady, shotCount, scenesUnanimated };
}

function premiseBits(project: FirstAdCoachProject): { title: string; type: string; runtime: number; logline: string } {
  const runtime = Number(project.generationSettings?.runtimeMinutes) || 0;
  return {
    title: String(project.title || 'this production').trim() || 'this production',
    type: String(project.type || 'film'),
    runtime,
    logline: String(project.logline || project.concept || '').trim(),
  };
}

export function buildDeterministicCreativeIdeas(project: FirstAdCoachProject): [string, string, string] {
  const { title, type, runtime, logline } = premiseBits(project);
  const runtimeLabel = runtime ? `${runtime}-minute` : 'current-runtime';
  const hook = logline ? logline.slice(0, 110) : `${title} needs a sharper opening image`;
  const typeKey = (type || 'film') as ProjectType | string;

  if (typeKey === 'brand-fusion') {
    const fusion = normalizeBrandFusion(project.brandFusion);
    const a = fusion.brandA.name || 'Brand A';
    const b = fusion.brandB.name || 'Brand B';
    return [
      `Open on a split-screen collision: ${a} materials on the left, ${b} materials on the right, then smash-cut into one fused hero object for "${title}".`,
      `Give the ${runtimeLabel} cut a ritual beat where a character from ${a}'s world has to use a ${b} product to solve the scene — fusion as plot, not a logo slap.`,
      `Hold a silent insert of both brand plates morphing into one texture, then pay off "${hook}" with that fused surface filling the frame.`,
    ];
  }

  if (typeKey === 'commercial') {
    return [
      `Lead with the product in the first two seconds of this ${runtimeLabel} commercial, then earn the emotion instead of opening on a smile.`,
      `Build one tactile close-up — condensation, fabric, click, pour — that becomes the brand mnemonic for "${title}".`,
      `End on a locked pack shot that repeats the opening camera move, so the ${runtimeLabel} spot loops cleanly. Premise: ${hook}.`,
    ];
  }

  if (typeKey === 'sitcom') {
    return [
      `Plant a visual runner in shot 1 of "${title}" and pay it off in the last scene — same prop, opposite meaning.`,
      `Give the ${runtimeLabel} episode a cold-open misunderstanding that the B-story accidentally solves.`,
      `Write one button joke that only works if the audience remembers the logline: ${hook}.`,
    ];
  }

  if (typeKey === 'anime') {
    return [
      `Open "${title}" on a held silhouette against a graphic sky, then snap into kinetic action on the first line of the logline.`,
      `Use one limited-animation cycle as a motif across the ${runtimeLabel} runtime so the world feels authored, not generic.`,
      `Save the widest sakuga shot for the turn: ${hook}.`,
    ];
  }

  return [
    `Open "${title}" on a single irreversible image that states the ${runtimeLabel} film's question before any dialogue.`,
    `Give the midpoint a location or lighting shift that makes the original logline feel newly dangerous: ${hook}.`,
    `Hold the last shot two beats longer than comfortable so the ${runtimeLabel} cut lands as cinema, not a clip reel.`,
  ];
}

export function recommendNextStep(project: FirstAdCoachProject): FirstAdCoachNextStep {
  const shots = asShots(project);
  const type = String(project.type || '');
  const fusion = normalizeBrandFusion(project.brandFusion);
  const castCount = Array.isArray(project.characters) ? project.characters.length : 0;
  const framesReady = shots.filter((shot) => Boolean(shot.imageUrl)).length;
  const firstMissingFrame = shots.find((shot) => !shot.imageUrl);
  const firstMissingClip = shots.find((shot) => shot.imageUrl && !shot.videoUrl);
  const allFrames = shots.length > 0 && framesReady === shots.length;
  const allClips = shots.length > 0 && shots.every((shot) => Boolean(shot.videoUrl));
  const beatsLocked = Boolean(project.generationSettings?.beatsLocked);

  if (type === 'brand-fusion' && !brandFusionReady(fusion)) {
    const missingA = fusion.brandA.assets.length === 0;
    const missingB = fusion.brandB.assets.length === 0;
    return {
      action: 'open-fusion',
      title: 'Upload Brand A and Brand B plates',
      detail: missingA && missingB
        ? 'Brand Fusion needs visual plates from both brands before frames can lock the collision.'
        : missingA
          ? 'Brand A still has no plates. Add logos, product stills, or campaign frames.'
          : 'Brand B still has no plates. Add logos, product stills, or campaign frames.',
    };
  }

  if (!shots.length) {
    return {
      action: 'open-storyboard',
      title: 'Build the shot list',
      detail: 'No shots yet. Open Concept and send the brief so Storyboard has frames to lock.',
    };
  }

  if (castCount === 0 && (type === 'sitcom' || type === 'film' || type === 'anime')) {
    return {
      action: 'open-cast',
      title: 'Lock the cast',
      detail: 'This production has no cast yet. Open Ensemble and lock faces before spending on frames.',
    };
  }

  if (firstMissingFrame) {
    return {
      action: 'open-storyboard',
      title: `Board shot ${firstMissingFrame.number || ''}`.trim(),
      detail: `${framesReady}/${shots.length} frames ready. Generate the next missing still on Storyboard. Director Controls stay on Auto until you open the shot card.`,
      shotId: firstMissingFrame.id,
      shotNumber: firstMissingFrame.number,
    };
  }

  if (firstMissingClip) {
    return {
      action: 'animate-next-shot',
      title: `Animate shot ${firstMissingClip.number || ''}`.trim(),
      detail: `All ${shots.length} frames are boarded. Animate the next still into a clip. Check Episode Readiness above Render Whole Episode for still-only coverage.`,
      shotId: firstMissingClip.id,
      shotNumber: firstMissingClip.number,
    };
  }

  if (allClips && allFrames) {
    if (!beatsLocked) {
      return {
        action: 'open-preview',
        title: 'Preview the cut',
        detail: 'Every shot has a clip. Watch the sequence in Screening Room, then lock beats and render.',
      };
    }
    return {
      action: 'render-episode',
      title: 'Render the episode',
      detail: 'Clips are in and beats are locked. Confirm Episode Readiness, then open the master render review and bake the episode.',
    };
  }

  if (type === 'commercial' && brandFusionHasAssets(fusion) && !brandFusionReady(fusion)) {
    return {
      action: 'open-fusion',
      title: 'Finish the second brand pack',
      detail: 'Commercial fusion is optional, but both brand packs should be loaded before the hero frames.',
    };
  }

  return {
    action: 'open-storyboard',
    title: 'Return to Storyboard',
    detail: 'Review shot coverage and keep boarding until every scene has frames and clips.',
  };
}

export function analyzeProjectForCoach(project: FirstAdCoachProject | Project | null | undefined): FirstAdCoachReport {
  const src: FirstAdCoachProject = project && typeof project === 'object' ? project : {};
  const readiness = buildReadinessSummary(src);
  const nextStep = recommendNextStep(src);
  const ideas = buildDeterministicCreativeIdeas(src);
  return {
    readinessSummary: readiness.summary,
    nextStep,
    ideas,
    framesReady: readiness.framesReady,
    clipsReady: readiness.clipsReady,
    shotCount: readiness.shotCount,
    scenesUnanimated: readiness.scenesUnanimated,
    castCount: Array.isArray(src.characters) ? src.characters.length : 0,
  };
}

export function snapshotProjectForCoach(
  project: Project | FirstAdCoachProject | null | undefined,
  extras?: { brandWatermarkEnabled?: boolean; brandWatermarkHasImage?: boolean }
): FirstAdCoachProject {
  if (!project) return { ...extras };
  return {
    title: project.title,
    type: project.type,
    logline: project.logline,
    concept: 'concept' in project ? project.concept : undefined,
    format: 'format' in project ? project.format : undefined,
    shots: (project.shots || []).map((shot) => ({
      id: shot.id,
      number: shot.number,
      imageUrl: shot.imageUrl,
      videoUrl: shot.videoUrl,
      sceneId: shot.sceneId,
    })),
    characters: (project.characters || []).map((character) => ({ id: character.id })),
    scenes: ('scenes' in project ? project.scenes : undefined)?.map((scene) => ({
      id: scene.id,
      shotIds: scene.shotIds,
    })),
    generationSettings: {
      runtimeMinutes: project.generationSettings?.runtimeMinutes,
      beatsLocked: project.generationSettings?.beatsLocked,
    },
    brandFusion: 'brandFusion' in project ? project.brandFusion : undefined,
    brandWatermarkEnabled: extras?.brandWatermarkEnabled,
    brandWatermarkHasImage: extras?.brandWatermarkHasImage,
  };
}

export function parseCreativeIdeasFromModel(raw: string, fallback: [string, string, string]): [string, string, string] {
  const lines = String(raw || '')
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:\d+[\).\:-]|[-*])\s*/, '').trim())
    .filter((line) => line.length > 12);
  if (lines.length >= 3) return [lines[0], lines[1], lines[2]];
  return fallback;
}
