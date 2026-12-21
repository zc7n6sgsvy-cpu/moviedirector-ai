'use client';

import React, { useEffect, useState } from 'react';

export type EngineOption = {
  id: string;
  label: string;
  tier: 'trial' | 'pro';
  enabled: boolean;
  disabledReason?: string;
  notes: string;
  maxDurationSec: number;
};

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

  return (
    <div className="mb-6 grid gap-3 md:grid-cols-2">
      {engines.map((engine) => {
        const lockedPro = engine.tier === 'pro' && !paidAccess;
        const disabled = !engine.enabled || lockedPro;
        const selected = value === engine.id;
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
            {!engine.enabled && engine.disabledReason && (
              <p className="mt-2 text-xs text-[var(--gold)]">{engine.disabledReason}</p>
            )}
            {lockedPro && <p className="mt-2 text-xs text-white/45">Unlock with paid or Pro credits.</p>}
            {selected && engine.id.includes('seedance') && seedanceConflict && (
              <p className="mt-2 text-xs text-red-400">
                Seedance cannot combine first/last frame pins with reference images. Clear one set before generating.
              </p>
            )}
          </button>
        );
      })}
    </div>
  );
}
