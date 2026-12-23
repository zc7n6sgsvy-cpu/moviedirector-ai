import type { TargetScope, VideoAnalysisIR } from '@/lib/editor/types';

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = safe - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

export function scopeLabel(scope: TargetScope, analysis: VideoAnalysisIR): string {
  const shots = scope.shotIds
    .map((id) => analysis.shots.find((shot) => shot.shotId === id))
    .filter(Boolean)
    .map((shot) => `Shot ${shot!.index + 1}`);
  const time = `${formatTimecode(scope.timeRange.startSec)}–${formatTimecode(scope.timeRange.endSec)}`;
  const region = scope.regionType === 'full_frame' ? 'Full frame' : scope.regionType.replace('_', ' ');
  return `${shots.join(', ') || 'Clip'} · ${time} · ${region}`;
}
