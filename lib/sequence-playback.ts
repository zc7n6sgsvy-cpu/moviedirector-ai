/**
 * Pure helpers for PLAY SEQUENCE / Screening Room shot selection.
 */

export type PlayableShot = {
  id: string;
  videoUrl?: string;
  imageUrl?: string;
  duration?: number;
  episodeId?: string;
};

export function shotHasMedia(shot: PlayableShot | null | undefined): boolean {
  return Boolean(shot?.videoUrl || shot?.imageUrl);
}

export function shotsForPlayback<T extends PlayableShot>(
  shots: T[],
  episodeId?: string | null
): T[] {
  if (!episodeId) return shots;
  const scoped = shots.filter((shot) => !shot.episodeId || shot.episodeId === episodeId);
  return scoped.length ? scoped : shots;
}

export function playableSequenceShots<T extends PlayableShot>(
  shots: T[],
  episodeId?: string | null
): T[] {
  return shotsForPlayback(shots, episodeId).filter(shotHasMedia);
}

export function firstPlayableIndex<T extends PlayableShot>(
  shots: T[],
  episodeId?: string | null
): number {
  const scopedIds = new Set(shotsForPlayback(shots, episodeId).map((shot) => shot.id));
  return shots.findIndex((shot) => scopedIds.has(shot.id) && shotHasMedia(shot));
}

export function nextPlayableIndex<T extends PlayableShot>(
  shots: T[],
  fromIndex: number,
  episodeId?: string | null
): number {
  const scopedIds = new Set(shotsForPlayback(shots, episodeId).map((shot) => shot.id));
  for (let i = Math.max(0, fromIndex); i < shots.length; i += 1) {
    if (scopedIds.has(shots[i].id) && shotHasMedia(shots[i])) return i;
  }
  return -1;
}

export function clipCount(shots: PlayableShot[], episodeId?: string | null): number {
  return shotsForPlayback(shots, episodeId).filter((shot) => Boolean(shot.videoUrl)).length;
}

export function stillPlaybackMs(durationSec?: number): number {
  return Math.max(700, (durationSec || 4) * 650);
}

export function playSequenceLabel(isPlaying: boolean, clips: number): string {
  if (isPlaying) return 'STOP SEQUENCE';
  if (clips > 0) return `PLAY SEQUENCE · ${clips} clip${clips === 1 ? '' : 's'}`;
  return 'PLAY SEQUENCE';
}
