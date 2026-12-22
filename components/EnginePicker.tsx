'use client';

import React, { useEffect, useMemo, useState } from 'react';

export type EngineCaps = {
  firstFrame: boolean;
  lastFrame: boolean;
  referenceImages: boolean;
  referenceVoices: boolean;
  keyframes: boolean;
  extend: boolean;
  nativeAudio: boolean;
  pinsWithRefs: boolean;
};

export type EngineOption = {
  id: string;
  label: string;
  tier: 'trial' | 'pro';
  enabled: boolean;
  disabledReason?: string;
  notes: string;
  maxDurationSec: number;
  provider?: string;
  caps?: EngineCaps;
};

function engineGroup(engine: EngineOption): 'Grok Imagine' | 'Seedance' | 'More engines' {
  if (engine.id.startsWith('grok-imagine-video') || engine.provider === 'xai') return 'Grok Imagine';
  if (engine.id.includes('seedance')) return 'Seedance';
  return 'More engines';
}

function capabilityChips(engine: EngineOption): string[] {
  const caps = engine.caps;
  const chips = [`${engine.maxDurationSec}s max`];
  if (!caps) return chips;
  if (caps.firstFrame || caps.lastFrame) chips.push(caps.lastFrame ? 'frames' : 'first frame');
  if (caps.referenceImages) chips.push('refs');
  if (caps.nativeAudio || caps.referenceVoices) chips.push('audio');
  return chips;
}

export default function EnginePicker({
  value,
  onChange,
  paidAccess,
  trialTokensRemaining,
  seedanceConflict,
}: {
  value: string;
  onChange: (id: string) => void;
  paidAccess: boolean;
  trialTokensRemaining: number;
  seedanceConflict?: boolean;
}) {
  const [engines, setEngines] = useState<EngineOption[]>([]);

  useEffect(() => {
    fetch('/api/generate/engines')
      .then((r) => r.json())
      .then((data) => setEngines(data.engines || []))
      .catch(() => setEngines([]));
  }, []);

  const grouped = useMemo(() => {
    const groups: Array<{ title: 'Grok Imagine' | 'Seedance' | 'More engines'; engines: EngineOption[] }> = [
      { title: 'Grok Imagine', engines: [] },
      { title: 'Seedance', engines: [] },
      { title: 'More engines', engines: [] },
    ];
    for (const engine of engines) {
      const title = engineGroup(engine);
      groups.find((group) => group.title === title)?.engines.push(engine);
    }
    return groups.filter((group) => group.engines.length);
  }, [engines]);

  return (
    <div className="mb-6 space-y-5">
      {grouped.map((group) => (
        <div key={group.title}>
          <div className="mb-2 text-[10px] uppercase tracking-[2px] text-white/40">{group.title}</div>
          <div className="grid gap-3 md:grid-cols-2">
            {group.engines.map((engine) => {
              const lockedPro = engine.tier === 'pro' && !paidAccess;
              const disabled = !engine.enabled || lockedPro;
              const selected = value === engine.id;
              const pinConflict = Boolean(selected && seedanceConflict && engine.caps && !engine.caps.pinsWithRefs);
              return (
                <button
                  key={engine.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(engine.id)}
                  className={`rounded-2xl border p-4 text-left ${selected ? 'border-[var(--gold)] bg-white/5' : 'border-white/10'} ${disabled ? 'opacity-55' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium">{engine.label}</div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-widest ${engine.tier === 'trial' ? 'badge-claimed' : 'badge-verified'}`}>
                      {engine.tier === 'trial' ? (trialTokensRemaining > 0 ? `Trial · ${trialTokensRemaining}s` : 'Lite') : 'Pro / paid'}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-white/55">{engine.notes}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {capabilityChips(engine).map((chip) => (
                      <span key={chip} className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-widest text-white/50">
                        {chip}
                      </span>
                    ))}
                  </div>
                  {!engine.enabled && (
                    <p className="mt-2 text-xs text-[var(--gold)]">{engine.disabledReason || 'Coming soon'}</p>
                  )}
                  {lockedPro && <p className="mt-2 text-xs text-white/45">Unlock with paid or Pro credits.</p>}
                  {pinConflict && (
                    <p className="mt-2 text-xs text-red-400">
                      This engine cannot combine first/last frame pins with reference images. Clear one set before generating.
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
