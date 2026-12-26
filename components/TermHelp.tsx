'use client';

import React, { useState } from 'react';

export const STUDIO_TERM_GLOSSARY: Record<string, { label: string; definition: string }> = {
  'beat-spine': {
    label: 'Beat spine',
    definition: 'The ordered list of core story beats and scenes that keep an episode on pace from opening hook to climax.',
  },
  bridge: {
    label: 'Bridge',
    definition: 'A short transitional clip (usually 2–6s) that smoothly connects two scenes across a time, location, or camera jump.',
  },
  'continuity-lock': {
    label: 'Continuity lock',
    definition: 'Freezes a character, location, prop, or voice as canon so new shots and episodes stay visually and vocally consistent.',
  },
  'universe-canon': {
    label: 'Universe canon',
    definition: 'Your saved library of reusable characters, towns, environments, props, and visual rules that persist every time you sign in.',
  },
  'four-shot-coverage': {
    label: '4-shot coverage',
    definition: 'Automatically expands one locked still into a wide, medium, close-up, and reaction shot for seamless editing.',
  },
  'first-ad': {
    label: 'First AD',
    definition: 'Your studio assistant director that breaks scripts into timed beats, checks pacing, and flags continuity gaps before you render.',
  },
};

export type StudioTermKey = keyof typeof STUDIO_TERM_GLOSSARY;

export default function TermHelp({
  term,
  definition,
  className = '',
}: {
  term: StudioTermKey | string;
  definition?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const entry = STUDIO_TERM_GLOSSARY[term];
  const text = definition || entry?.definition || 'Studio terminology helper.';
  const label = entry?.label || term;

  return (
    <span
      className={`relative inline-flex items-center align-middle ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`What is ${label}?`}
        title={text}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="ml-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-white/25 bg-white/5 text-[10px] font-semibold text-white/70 transition hover:border-[var(--gold)] hover:text-[var(--gold)]"
      >
        ?
      </button>
      {open && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-64 -translate-x-1/2 rounded-xl border border-white/15 bg-[#14111b] px-3 py-2 text-left text-[11px] font-normal normal-case tracking-normal text-white/85 shadow-xl"
        >
          <span className="block font-semibold text-[var(--gold)]">{label}</span>
          <span className="mt-0.5 block leading-relaxed text-white/75">{text}</span>
        </span>
      )}
    </span>
  );
}
