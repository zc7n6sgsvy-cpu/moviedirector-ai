import type { ShotAnalysis, VideoAnalysisIR } from '@/lib/editor/types';

const MIN_SHOT_SEC = 0.35;

function reindex(shots: ShotAnalysis[], clipId: string): ShotAnalysis[] {
  return shots.map((shot, index) => ({
    ...shot,
    index,
    shotId: `${clipId}-shot-${index + 1}`,
  }));
}

export function splitShotAt(analysis: VideoAnalysisIR, timeSec: number): VideoAnalysisIR {
  const t = Number(timeSec);
  if (!Number.isFinite(t)) return analysis;
  const shots: ShotAnalysis[] = [];
  for (const shot of analysis.shots) {
    if (t > shot.startSec + MIN_SHOT_SEC && t < shot.endSec - MIN_SHOT_SEC) {
      shots.push({ ...shot, endSec: t, keyframes: { ...shot.keyframes, end: shot.keyframes.mid } });
      shots.push({ ...shot, startSec: t, keyframes: { ...shot.keyframes, start: shot.keyframes.mid } });
    } else {
      shots.push(shot);
    }
  }
  return { ...analysis, shots: reindex(shots, analysis.clipId) };
}

export function mergeShots(analysis: VideoAnalysisIR, shotIdA: string, shotIdB: string): VideoAnalysisIR {
  const a = analysis.shots.find((shot) => shot.shotId === shotIdA);
  const b = analysis.shots.find((shot) => shot.shotId === shotIdB);
  if (!a || !b) return analysis;
  const first = a.index < b.index ? a : b;
  const second = a.index < b.index ? b : a;
  if (second.index !== first.index + 1) return analysis;
  const merged: ShotAnalysis = {
    ...first,
    endSec: second.endSec,
    keyframes: { start: first.keyframes.start, mid: first.keyframes.mid, end: second.keyframes.end },
    motionIntensity: Math.max(first.motionIntensity, second.motionIntensity),
    dialogueText: [first.dialogueText, second.dialogueText].filter(Boolean).join(' '),
    characters: [...first.characters, ...second.characters],
    objects: [...first.objects, ...second.objects],
    actions: [...new Set([...first.actions, ...second.actions])],
  };
  const shots = analysis.shots.filter((shot) => shot.shotId !== first.shotId && shot.shotId !== second.shotId);
  shots.splice(first.index, 0, merged);
  return { ...analysis, shots: reindex(shots, analysis.clipId) };
}
