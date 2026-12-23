'use client';

import React, { useMemo } from 'react';
import {
  inspectEpisodeReadiness,
  snapshotProjectForReadiness,
  type EpisodeReadinessInput,
} from '@/lib/episode-readiness';
import type { Project } from '@/lib/types';

type Props = {
  project: Project | EpisodeReadinessInput;
  brandWatermark?: unknown;
  renderWatermarkOn?: boolean;
  compact?: boolean;
};

export default function EpisodeReadinessChecklist({
  project,
  brandWatermark,
  renderWatermarkOn,
  compact,
}: Props) {
  const report = useMemo(
    () =>
      inspectEpisodeReadiness(
        snapshotProjectForReadiness(project, { brandWatermark, renderWatermarkOn })
      ),
    [project, brandWatermark, renderWatermarkOn]
  );

  return (
    <div className={`rounded-2xl border border-white/10 bg-black/35 ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-[var(--gold)]">Episode Readiness</div>
          <div className="mt-1 text-sm text-white/80">
            {report.readyCount}/{report.shotCount} clips ready · {report.stillOnlyCount} still-only ·{' '}
            {report.missingFrameCount} missing frames
          </div>
        </div>
        <div className="text-[10px] uppercase tracking-widest text-white/45">
          {report.clipCoveragePct}% clip coverage
        </div>
      </div>

      <div className="mt-2 text-xs text-white/55">{report.watermark.label}</div>

      {report.scenes.length > 0 && (
        <ul className="mt-2 space-y-1 text-[11px] text-white/60">
          {report.scenes.map((scene) => (
            <li key={scene.id}>
              {scene.title}: {scene.readyCount}/{scene.shotCount} clips
              {scene.stillOnlyCount ? ` · ${scene.stillOnlyCount} still-only` : ''}
              {scene.missingFrameCount ? ` · ${scene.missingFrameCount} unboarded` : ''}
            </li>
          ))}
        </ul>
      )}

      {report.missingRefWarnings.length > 0 && (
        <ul className="mt-2 max-h-28 space-y-1 overflow-auto text-[11px] text-amber-100/80">
          {report.missingRefWarnings
            .filter((warning) => warning.kind !== 'watermark')
            .slice(0, compact ? 4 : 8)
            .map((warning, index) => (
            <li key={`${warning.kind}-${warning.shotId || index}`}>
              {warning.message} {warning.hint}
            </li>
          ))}
        </ul>
      )}

      <ul className="mt-2 space-y-1 text-[11px] text-white/45">
        {report.hints.map((hint) => (
          <li key={hint}>{hint}</li>
        ))}
      </ul>
    </div>
  );
}
