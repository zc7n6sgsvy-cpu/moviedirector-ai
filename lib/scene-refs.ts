/**
 * Scene reference assembly for Grok Imagine Video 1.5
 * — up to 14 image refs + 3 preset voices + first/last frame pins.
 */

import type { Character, Project, Shot } from '@/lib/types';
import { MAX_VIDEO_REFERENCE_IMAGES, MAX_VIDEO_REFERENCE_VOICES } from '@/lib/xai';
import { environmentRefUrls, resolveShotEnvironment } from '@/lib/continuity-refs';
import { isTransitionShot } from '@/lib/transitions';
import { imageTagOffset } from '@/lib/video/xai-payload';
import { planGrok15References } from '@/lib/reference-planner';
import {
  lockedCastSideDetailsRestatement,
  withCharacterReferenceSheetRules,
} from '@/lib/character-sheet-rules';

const HTTPS = /^https?:\/\//i;

function isPublic(u: unknown): u is string {
  return typeof u === 'string' && HTTPS.test(u) && !u.includes('picsum.photos');
}

export type SceneRefBundle = {
  imageUrls: string[];
  imageLabels: string[];
  voiceIds: string[];
  promptLockBlock: string;
  modeHint: 'image-to-video' | 'reference-to-video' | 'text-to-video';
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  keyframes?: Array<{ imageUrl: string; timestampSec: number }>;
};

export function collectSceneRefsForVideo(project: Project, shot: Shot): SceneRefBundle {
  const planned = planGrok15References({
    project,
    shot,
    prompt: shot.videoPromptOverride || shot.lockedVideoPrompt || shot.description || '',
  });
  if (planned.refs.length || planned.firstFrameUrl) {
    const imageUrls = planned.refs.map((ref) => ref.url).filter((url): url is string => Boolean(url));
    const imageLabels = planned.refs.map((ref) => ref.label);
    const voiceIds: string[] = [];
    const cast = (project.characters || []).filter((c) => (shot.characterIds || []).includes(c.id));
    for (const c of cast) {
      const vid = (c.ttsVoiceId || c.voiceProfile?.presetVoiceId || '').trim().toLowerCase();
      if (vid && !voiceIds.includes(vid)) voiceIds.push(vid);
      if (voiceIds.length >= MAX_VIDEO_REFERENCE_VOICES) break;
    }
    const lastFrameUrl = isPublic(shot.lastFrameUrl)
      ? shot.lastFrameUrl
      : isPublic(project.assetRig?.lastFrameUrl)
        ? project.assetRig?.lastFrameUrl
        : undefined;
    const keyframes = (shot.keyframes?.length ? shot.keyframes : project.assetRig?.keyframes) || [];
    const modeHint: SceneRefBundle['modeHint'] =
      planned.firstFrameUrl && !imageUrls.length && !voiceIds.length
        ? 'image-to-video'
        : planned.firstFrameUrl || imageUrls.length || voiceIds.length
          ? 'reference-to-video'
          : 'text-to-video';
    return {
      imageUrls,
      imageLabels,
      voiceIds,
      promptLockBlock: planned.lockBlock,
      modeHint,
      firstFrameUrl: planned.firstFrameUrl,
      lastFrameUrl,
      keyframes: keyframes.filter((k) => isPublic(k.imageUrl)).slice(0, 4),
    };
  }

  type Labeled = { url: string; label: string };
  const queue: Labeled[] = [];

  const env = resolveShotEnvironment(project, shot);
  const cast = (project.characters || []).filter((c) =>
    (shot.characterIds || []).includes(c.id)
  );

  const rig = project.assetRig;
  if (rig?.enabled !== false) {
    for (const plate of rig?.plates || []) {
      if (!isPublic(plate.imageUrl)) continue;
      queue.push({
        url: plate.imageUrl,
        label: `CONTINUITY LOCK ${plate.kind.toUpperCase()} "${plate.label}"`,
      });
    }
  }

  if (!isTransitionShot(shot)) {
    const prev = (project.shots || [])
      .filter(
        (s) =>
          !isTransitionShot(s) &&
          s.id !== shot.id &&
          (s.number || 0) < (shot.number || 0) &&
          isPublic(s.imageUrl)
      )
      .sort((a, b) => (b.number || 0) - (a.number || 0))[0];
    if (prev?.imageUrl) {
      queue.push({
        url: prev.imageUrl,
        label: `PRIOR SHOT #${prev.number} continuity plate — match world, lighting continuity`,
      });
    }
  }

  for (const u of environmentRefUrls(env)) {
    queue.push({
      url: u,
      label: `LOCKED SET "${env?.name || 'location'}"`,
    });
  }

  for (const c of cast) {
    for (const u of characterVisualUrls(c)) {
      queue.push({
        url: u,
        label: `LOCKED CHARACTER "${c.name}" visual`,
      });
    }
  }

  if (isPublic(project.style?.referenceImageUrl)) {
    queue.push({
      url: project.style!.referenceImageUrl!,
      label: 'Style DNA plate',
    });
  }

  const firstFrameUrl = isPublic(shot.imageUrl) ? shot.imageUrl : undefined;
  const imageUrls: string[] = [];
  const imageLabels: string[] = [];
  const seen = new Set<string>();
  if (firstFrameUrl) seen.add(firstFrameUrl.split('?')[0]);

  for (const item of queue) {
    if (!isPublic(item.url)) continue;
    const key = item.url.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    imageUrls.push(item.url);
    imageLabels.push(item.label);
    if (imageUrls.length >= MAX_VIDEO_REFERENCE_IMAGES) break;
  }

  const voiceIds: string[] = [];
  for (const c of cast) {
    const vid = (c.ttsVoiceId || c.voiceProfile?.presetVoiceId || '').trim().toLowerCase();
    if (vid && !voiceIds.includes(vid)) voiceIds.push(vid);
    if (voiceIds.length >= MAX_VIDEO_REFERENCE_VOICES) break;
  }

  const tagOffset = imageTagOffset(Boolean(firstFrameUrl));
  const imageLines = imageLabels.map(
    (lab, i) => `<IMAGE_${i + tagOffset}> is ${lab}. Match identity/look from this reference.`
  );
  if (firstFrameUrl) {
    imageLines.unshift('<IMAGE_0> is the pinned first frame. Begin the clip on this exact image.');
  }
  const audioLines = voiceIds.map(
    (v, i) =>
      `<AUDIO_${i}> is the locked speaking voice for cast member ${i + 1} (preset ${v}). Use for dialogue.`
  );
  const voiceProfileLines = cast
    .map((c) => {
      const vp = c.voiceProfile;
      if (!vp && !c.personality) return null;
      return (
        `${c.name} voice profile: ` +
        [
          vp?.tone || c.personality,
          vp?.speechPatterns,
          vp?.reactionStyle,
          vp?.energy,
        ]
          .filter(Boolean)
          .join('; ')
      );
    })
    .filter(Boolean) as string[];

  const lastFrameUrl = isPublic(shot.lastFrameUrl)
    ? shot.lastFrameUrl
    : isPublic(rig?.lastFrameUrl)
      ? rig?.lastFrameUrl
      : undefined;
  const keyframes = (shot.keyframes?.length ? shot.keyframes : rig?.keyframes) || [];

  const promptLockBlockRaw = [
    imageLines.length ? 'VISUAL LOCKS:' : '',
    ...imageLines,
    lastFrameUrl ? 'LAST FRAME is pinned — land the clip on the provided end image.' : '',
    audioLines.length ? 'VOICE LOCKS:' : '',
    ...audioLines,
    voiceProfileLines.length ? `PERFORMANCE: ${voiceProfileLines.join(' | ')}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const lockedCast = cast.filter((c) => c.consistencyLock?.locked);
  const sideDetails = lockedCastSideDetailsRestatement(lockedCast);
  const promptLockBlock =
    imageLabels.some((lab) => lab.includes('LOCKED CHARACTER'))
      ? [withCharacterReferenceSheetRules(promptLockBlockRaw), sideDetails].filter(Boolean).join(' ')
      : promptLockBlockRaw;

  let modeHint: SceneRefBundle['modeHint'] = 'text-to-video';
  if (firstFrameUrl || imageUrls.length || voiceIds.length || lastFrameUrl || keyframes.length) {
    modeHint = firstFrameUrl && !imageUrls.length && !voiceIds.length ? 'image-to-video' : 'reference-to-video';
    if (firstFrameUrl && (imageUrls.length || voiceIds.length || lastFrameUrl)) {
      modeHint = 'reference-to-video';
    } else if (firstFrameUrl) {
      modeHint = 'image-to-video';
    }
  }

  return {
    imageUrls,
    imageLabels,
    voiceIds,
    promptLockBlock,
    modeHint,
    firstFrameUrl,
    lastFrameUrl,
    keyframes: keyframes.filter((k) => isPublic(k.imageUrl)).slice(0, 4),
  };
}

function characterVisualUrls(c: Character): string[] {
  const fromLock = c.consistencyLock?.referenceUrls || [];
  const multi = c.visualReferenceUrls || [];
  return [c.referenceImageUrl || '', ...multi, ...fromLock].filter(isPublic);
}

export function resolveVideoModeAndPayload(
  project: Project,
  shot: Shot
): {
  mode: 'image-to-video' | 'reference-to-video' | 'text-to-video';
  imageUrl?: string;
  lastFrameUrl?: string;
  referenceImageUrls?: string[];
  referenceVoiceIds?: string[];
  keyframes?: Array<{ imageUrl: string; timestampSec: number }>;
  promptSuffix: string;
} {
  const bundle = collectSceneRefsForVideo(project, shot);
  const hasLocks =
    Boolean(bundle.imageUrls.length) ||
    Boolean(bundle.voiceIds.length) ||
    Boolean(bundle.lastFrameUrl) ||
    Boolean(bundle.keyframes?.length);

  if (bundle.firstFrameUrl || hasLocks) {
    return {
      mode: hasLocks || bundle.firstFrameUrl ? (hasLocks ? 'reference-to-video' : 'image-to-video') : 'text-to-video',
      imageUrl: bundle.firstFrameUrl,
      lastFrameUrl: bundle.lastFrameUrl,
      referenceImageUrls: bundle.imageUrls.length ? bundle.imageUrls : undefined,
      referenceVoiceIds: bundle.voiceIds.length ? bundle.voiceIds : undefined,
      keyframes: bundle.keyframes?.length ? bundle.keyframes : undefined,
      promptSuffix: bundle.promptLockBlock,
    };
  }
  return {
    mode: 'text-to-video',
    promptSuffix: castVoicePromptFallback(project, shot),
  };
}

function castVoicePromptFallback(project: Project, shot: Shot): string {
  const cast = (project.characters || []).filter((c) =>
    (shot.characterIds || []).includes(c.id)
  );
  if (!cast.length) return '';
  return (
    'VOICE/PERFORMANCE: ' +
    cast
      .map((c) => {
        const vp = c.voiceProfile;
        return `${c.name}: ${[
          vp?.tone || c.personality,
          vp?.speechPatterns,
          c.ttsVoiceId && `tts:${c.ttsVoiceId}`,
        ]
          .filter(Boolean)
          .join(', ')}`;
      })
      .join(' | ')
  );
}
