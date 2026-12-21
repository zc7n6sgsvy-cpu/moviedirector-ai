'use client';

import React from 'react';
import { ASPECT_RATIOS, normalizeAspectRatio, type AspectRatio } from '@/lib/aspect-ratio';

export default function AspectRatioPicker({
  value,
  onChange,
}: {
  value?: string;
  onChange: (next: AspectRatio) => void;
}) {
  const current = normalizeAspectRatio(value);
  return (
    <div>
      <div className="mb-2 text-xs tracking-widest text-white/50">ASPECT RATIO</div>
      <div className="grid grid-cols-2 gap-3">
        {ASPECT_RATIOS.map((row) => (
          <button
            key={row.value}
            type="button"
            onClick={() => onChange(row.value)}
            className={`rounded-2xl border p-4 text-left ${
              current === row.value ? 'border-[var(--gold)] bg-white/5' : 'border-white/10'
            }`}
          >
            <div className="text-sm font-semibold tracking-wider">{row.label}</div>
            <div className="text-sm text-white/60">{row.hint}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
