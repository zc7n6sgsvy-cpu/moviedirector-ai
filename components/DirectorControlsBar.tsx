'use client';

import React, { useState } from 'react';
import {
  CAMERA_MOTION_LABELS,
  CAMERA_MOTIONS,
  DEFAULT_DIRECTOR_CONTROLS,
  LENS_FRAMING_LABELS,
  LENS_FRAMINGS,
  PERFORMANCE_EMOTION_LABELS,
  PERFORMANCE_EMOTIONS,
  VISUAL_LOOK_LABELS,
  VISUAL_LOOKS,
  directorControlsSummary,
  hasDirectorOverrides,
  normalizeDirectorControls,
  type DirectorControls,
} from '@/lib/director-controls';

type Props = {
  value?: DirectorControls | null;
  onChange: (next: DirectorControls) => void;
};

function SelectRow<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next: T) => void;
}) {
  return (
    <label className="block">
      <div className="mb-0.5 text-[9px] uppercase tracking-wider text-white/40">{label}</div>
      <select
        className="director-input w-full rounded bg-black p-1 text-[10px]"
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function DirectorControlsBar({ value, onChange }: Props) {
  const controls = normalizeDirectorControls(value || DEFAULT_DIRECTOR_CONTROLS);
  const [open, setOpen] = useState(false);
  const summary = directorControlsSummary(controls);
  const overridden = hasDirectorOverrides(controls);

  return (
    <div className="mb-2 rounded-xl border border-white/10 bg-black/30">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left"
        aria-expanded={open}
      >
        <span className="text-[9px] uppercase tracking-wider text-[var(--gold)]/90">Director Controls</span>
        <span className={`truncate text-[10px] ${overridden ? 'text-white/80' : 'text-white/40'}`}>
          {summary} {open ? '▴' : '▾'}
        </span>
      </button>
      {open && (
        <div className="grid grid-cols-2 gap-2 border-t border-white/10 p-2">
          <SelectRow
            label="Camera"
            value={controls.cameraMotion}
            options={CAMERA_MOTIONS}
            labels={CAMERA_MOTION_LABELS}
            onChange={(cameraMotion) => onChange({ ...controls, cameraMotion })}
          />
          <SelectRow
            label="Lens"
            value={controls.lensFraming}
            options={LENS_FRAMINGS}
            labels={LENS_FRAMING_LABELS}
            onChange={(lensFraming) => onChange({ ...controls, lensFraming })}
          />
          <SelectRow
            label="Emotion"
            value={controls.performanceEmotion}
            options={PERFORMANCE_EMOTIONS}
            labels={PERFORMANCE_EMOTION_LABELS}
            onChange={(performanceEmotion) => onChange({ ...controls, performanceEmotion })}
          />
          <div className="col-span-2">
            <div className="mb-1 flex items-center justify-between text-[9px] uppercase tracking-wider text-white/40">
              <span>Emotion intensity</span>
              <span className="text-[var(--gold)]">{controls.emotionIntensity ?? 5}/10</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={1}
                max={10}
                value={controls.emotionIntensity ?? 5}
                onChange={(e) => onChange({ ...controls, emotionIntensity: Number(e.target.value) })}
                className="w-full accent-[var(--gold)]"
              />
              {([['Subtle', 3], ['Med', 5], ['High', 9]] as const).map(([lbl, val]) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => onChange({ ...controls, emotionIntensity: val })}
                  className={`rounded px-1.5 py-0.5 text-[9px] ${
                    (controls.emotionIntensity ?? 5) === val ? 'bg-[var(--gold)] text-black' : 'border border-white/15 text-white/60'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          <SelectRow
            label="Look"
            value={controls.visualLook}
            options={VISUAL_LOOKS}
            labels={VISUAL_LOOK_LABELS}
            onChange={(visualLook) => onChange({ ...controls, visualLook })}
          />
          <p className="col-span-2 text-[9px] leading-snug text-white/35">
            Auto leaves the shot prompt unchanged. Overrides append a short cinematography directive to frame and clip generation.
          </p>
        </div>
      )}
    </div>
  );
}
