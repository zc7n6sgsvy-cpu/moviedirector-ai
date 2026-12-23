'use client';

import React, { useMemo, useState } from 'react';
import {
  getPulseState,
  nextMoveBanner,
  type ProjectIndexRow,
  type PulseBucket,
  type PulseState,
} from '@/lib/studio-pulse';

type Props = {
  signedIn?: boolean;
  index: ProjectIndexRow[];
  activeRenders?: number;
  unreadInbox?: number;
  onJump: (projectId: string, bucket: PulseBucket) => void;
  onOpenAllProjects: () => void;
};

const BUCKETS: Array<{ id: PulseBucket; label: string }> = [
  { id: 'needs-you', label: 'Needs You' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'live', label: 'Live' },
];

function verbFor(row: ProjectIndexRow): string {
  if (row.bucket === 'live') return 'View';
  if (row.bucket === 'needs-you') return 'Review';
  return 'Resume';
}

function PulseMark({ state }: { state: PulseState }) {
  if (state.mode === 'rendering') {
    return (
      <span className="relative flex h-2.5 w-2.5 items-center justify-center">
        <span className="absolute h-2.5 w-2.5 animate-spin rounded-full border border-[var(--cyan)]/30 border-t-[var(--cyan)]" />
      </span>
    );
  }
  if (state.mode === 'needs-you') {
    return (
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--gold)]/70" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--cyan)]" />
      </span>
    );
  }
  return <span className="h-2 w-2 rounded-full bg-white/35" />;
}

export default function StudioPulseNode({
  signedIn,
  index,
  activeRenders = 0,
  unreadInbox = 0,
  onJump,
  onOpenAllProjects,
}: Props) {
  const [open, setOpen] = useState(false);
  const state = useMemo(
    () => getPulseState(index, { activeRenders, unreadInbox }),
    [index, activeRenders, unreadInbox]
  );
  const banner = useMemo(() => nextMoveBanner(index), [index]);

  if (!signedIn) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${
          state.mode === 'needs-you'
            ? 'border-[var(--gold)]/50 bg-[var(--gold)]/10 text-[var(--gold)]'
            : 'border-white/15 text-white/80'
        }`}
        aria-expanded={open}
        aria-label="Studio Pulse"
      >
        <PulseMark state={state} />
        <span>{state.label}</span>
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(92vw,380px)] rounded-2xl border border-white/10 bg-[#0e0c12] p-3 shadow-2xl">
          <div className="mb-2 text-[10px] uppercase tracking-[2px] text-[var(--gold)]">Quick jump</div>
          <div className="mb-3 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white/70">
            {banner}
          </div>
          {BUCKETS.map((bucket) => {
            const rows = index.filter((row) => row.bucket === bucket.id);
            return (
              <div key={bucket.id} className="mb-3">
                <div className="mb-1.5 text-[11px] uppercase tracking-wide text-white/45">
                  {bucket.label} · {rows.length}
                </div>
                {rows.length === 0 ? (
                  <div className="rounded-xl border border-white/5 px-3 py-2 text-xs text-white/35">None yet</div>
                ) : (
                  <div className="space-y-1.5">
                    {rows.slice(0, 6).map((row) => (
                      <div
                        key={row.id}
                        className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-2 py-2"
                      >
                        {row.thumbnail ? (
                          <img src={row.thumbnail} alt="" className="h-9 w-9 rounded-lg object-cover" />
                        ) : (
                          <div className="h-9 w-9 rounded-lg bg-white/5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-white/90">{row.title}</div>
                          <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-[var(--gold)]"
                              style={{ width: `${row.progressPct}%` }}
                            />
                          </div>
                          <div className="mt-1 text-[10px] uppercase tracking-wide text-white/40">
                            {row.stageLabel} · {row.progressPct}%
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-outline rounded-full px-2.5 py-1 text-[11px]"
                          onClick={() => {
                            onJump(row.id, row.bucket);
                            setOpen(false);
                          }}
                        >
                          {verbFor(row)}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="btn-gold w-full rounded-xl px-3 py-2 text-xs text-black"
            onClick={() => {
              onOpenAllProjects();
              setOpen(false);
            }}
          >
            All-Projects
          </button>
        </div>
      )}
    </div>
  );
}
