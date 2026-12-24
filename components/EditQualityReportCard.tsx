'use client';

import React, { useMemo, useState } from 'react';

/**
 * Standalone Smart Editor Quality Report card.
 * Not mounted anywhere by default (avoids merge conflicts with existing editor UI).
 * Props mirror the /api/editor/quality-report response.
 */

export type EditQualityCardFinding = {
  id: string;
  category: string;
  severity: 'pass' | 'polish' | 'below_standard';
  startSec: number;
  endSec: number;
  shotId?: string;
  title: string;
  reason: string;
  recommendation: string;
  fixAction: string;
  seekSec?: number;
  intentional?: boolean;
  suppliedMetadata?: boolean;
};

export type EditQualityJumpTarget = { shotId?: string; seekSec: number };

export type EditQualityCardReport = {
  clipId: string;
  durationSec: number;
  overallScore: number;
  grade: 'release_ready' | 'needs_polish' | 'below_standard';
  counts: { pass: number; polish: number; below_standard: number };
  findings: EditQualityCardFinding[];
  topFixes: EditQualityCardFinding[];
  summary: string;
};

const GRADE_LABEL: Record<EditQualityCardReport['grade'], string> = {
  release_ready: 'Release ready',
  needs_polish: 'Needs polish',
  below_standard: 'Below standard',
};

const GRADE_CLASS: Record<EditQualityCardReport['grade'], string> = {
  release_ready: 'border-emerald-300/30 text-emerald-200/90',
  needs_polish: 'border-amber-300/30 text-amber-100/90',
  below_standard: 'border-rose-300/30 text-rose-200/90',
};

function stamp(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0');
}

function actionLabel(action: string): string {
  return action.replace(/_/g, ' ');
}

export default function EditQualityReportCard({
  report,
  onJumpToShot,
}: {
  report: EditQualityCardReport;
  /** Called with the finding's shot and seek position when the user clicks Jump. */
  onJumpToShot?: (target: EditQualityJumpTarget) => void;
}) {
  const jump = (f: EditQualityCardFinding) =>
    onJumpToShot?.({ ...(f.shotId ? { shotId: f.shotId } : {}), seekSec: typeof f.seekSec === 'number' ? f.seekSec : f.startSec });
  const jumpButton = (f: EditQualityCardFinding) => (
    <button
      type="button"
      onClick={() => jump(f)}
      className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-[1.5px] text-white/70 hover:text-white"
      aria-label={'Jump to ' + stamp(typeof f.seekSec === 'number' ? f.seekSec : f.startSec) + ': ' + f.title}
      title={'Jump to ' + stamp(typeof f.seekSec === 'number' ? f.seekSec : f.startSec)}
    >
      Jump
    </button>
  );
  const [showPass, setShowPass] = useState(false);
  const issues = useMemo(() => report.findings.filter((f) => f.severity !== 'pass'), [report.findings]);
  const passes = useMemo(() => report.findings.filter((f) => f.severity === 'pass'), [report.findings]);
  const duration = Math.max(0.001, report.durationSec);

  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4" aria-label="Edit quality report">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[2px] text-white/40">Smart Editor · Quality Report</div>
          <div className="mt-1 font-medium">{report.clipId}</div>
        </div>
        <div className="flex items-center gap-2">
          <span className={'rounded-full border px-2.5 py-1 text-[10px] uppercase tracking-[1.5px] ' + GRADE_CLASS[report.grade]}>
            {GRADE_LABEL[report.grade]}
          </span>
          <span className="text-lg font-semibold text-white/90">{report.overallScore}<span className="text-xs text-white/40">/100</span></span>
        </div>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-white/60">{report.summary}</p>

      <div className="relative mt-3 h-2 rounded-full bg-white/5" aria-hidden="true">
        {issues.map((f) => (
          <span
            key={f.id}
            className={'absolute top-0 h-2 rounded-full ' + (f.severity === 'below_standard' ? 'bg-rose-400/80' : 'bg-amber-300/80')}
            style={{
              left: Math.min(100, (f.startSec / duration) * 100) + '%',
              width: Math.max(1, Math.min(100, ((f.endSec - f.startSec) / duration) * 100)) + '%',
            }}
            title={f.title}
          />
        ))}
      </div>

      <div className="mt-2 flex gap-3 text-[10px] uppercase tracking-[1.5px] text-white/45">
        <span>{report.counts.below_standard} below standard</span>
        <span>{report.counts.polish} polish</span>
        <span>{report.counts.pass} pass</span>
      </div>

      {issues.length ? (
        <ul className="mt-3 space-y-1.5">
          {issues.map((f) => (
            <li key={f.id} className="rounded-xl border border-white/10 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-white/85">
                  <span className="mr-2 font-mono text-white/50">{stamp(f.startSec)}–{stamp(f.endSec)}</span>
                  {f.title}
                </span>
                <span className="flex items-center gap-2">
                  <span className={'text-[10px] uppercase tracking-[1.5px] ' + (f.severity === 'below_standard' ? 'text-rose-200/80' : 'text-amber-100/80')}>
                    {f.severity.replace(/_/g, ' ')} · {f.category.replace(/_/g, ' ')}
                  </span>
                  {jumpButton(f)}
                </span>
              </div>
              <div className="mt-1 text-white/50">{f.reason}</div>
              <div className="mt-1 text-white/70">
                Fix ({actionLabel(f.fixAction)}): {f.recommendation}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-emerald-200/80">No edit issues found.</p>
      )}

      {report.topFixes.length ? (
        <div className="mt-3">
          <div className="text-[10px] uppercase tracking-[1.5px] text-white/40">Top fixes</div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs text-white/65">
            {report.topFixes.map((f) => (
              <li key={'top-' + f.id}>
                {stamp(f.startSec)} · {f.title} → {actionLabel(f.fixAction)}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {passes.length ? (
        <button type="button" className="mt-3 text-[10px] uppercase tracking-[1.5px] text-white/40" onClick={() => setShowPass((v) => !v)}>
          {showPass ? 'Hide' : 'Show'} passing checks
        </button>
      ) : null}
      {showPass ? (
        <ul className="mt-1 space-y-0.5 text-xs text-white/45">
          {passes.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <span>✓ {f.title}{f.intentional ? ' (intentional)' : ''}</span>
              {jumpButton(f)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
