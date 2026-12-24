'use client';

import React, { useRef, useState } from 'react';

/**
 * Standalone Script Intake card: upload or paste a script, then pick one of four pre-processing options.
 * Not mounted anywhere by default (avoids merge conflicts with app/page.tsx and UserProfile).
 * Calls the native POST /api/script/intake, which is a dry run: no generation, no credits charged.
 */

export type ScriptIntakeChoice = 'enhance' | 'finish' | 'produce_package' | 'expand_to_seasons';

const CHOICES: Array<{ mode: ScriptIntakeChoice; label: string; hint: string }> = [
  { mode: 'enhance', label: 'Enhance only', hint: 'Per-scene notes, dialogue and emotion checks, cliffhanger audit, tightened draft.' },
  { mode: 'finish', label: 'Finish script', hint: 'Detect open endings and append continuation scaffolding.' },
  { mode: 'produce_package', label: 'Produce full scenes + cast + assets', hint: 'Extract cast, locations, props, scenes, suggested shots, and bridge points.' },
  { mode: 'expand_to_seasons', label: 'Expand to seasons', hint: 'Map the script into 1–5 private lab seasons you can save and edit.' },
];

const ACCEPT = '.txt,.md,.fountain,.pdf,text/plain,text/markdown,application/pdf';
const MAX_BYTES = 5 * 1024 * 1024;

export default function ScriptIntakeCard({
  token,
  onResult,
}: {
  /** Optional session token. Falls back to the stored session token when omitted. */
  token?: string;
  onResult?: (result: Record<string, unknown>) => void;
}) {
  const [mode, setMode] = useState<ScriptIntakeChoice>('enhance');
  const [seasonCount, setSeasonCount] = useState(5);
  const [script, setScript] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pickFile = (f: File | null) => {
    setError(null);
    if (!f) return;
    if (!/\.(txt|md|fountain|pdf)$/i.test(f.name)) {
      setError('Unsupported file type. Use .txt, .md, .fountain, or .pdf.');
      return;
    }
    if (f.size > MAX_BYTES) {
      setError('File is too large (max 5 MB).');
      return;
    }
    setFile(f);
  };

  const submit = async () => {
    setError(null);
    setResult(null);
    if (!file && !script.trim()) {
      setError('Upload a script file or paste your script first.');
      return;
    }
    setBusy(true);
    try {
      const bearer = token ?? (typeof window !== 'undefined' ? window.localStorage.getItem('moviedirector_token') : null);
      const headers: Record<string, string> = bearer ? { authorization: 'Bearer ' + bearer } : {};
      let body: BodyInit;
      if (file) {
        const form = new FormData();
        form.set('file', file);
        form.set('mode', mode);
        if (mode === 'expand_to_seasons') form.set('seasonCount', String(seasonCount));
        body = form;
      } else {
        headers['content-type'] = 'application/json';
        body = JSON.stringify({ script, mode, ...(mode === 'expand_to_seasons' ? { seasonCount } : {}) });
      }
      const res = await fetch('/api/script/intake', { method: 'POST', headers, body });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Script intake failed.');
        return;
      }
      setResult(data);
      onResult?.(data);
    } catch {
      setError('Script intake failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4" aria-label="Script Intake">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[2px] text-white/40">Script Intake Agent</div>
          <div className="mt-1 font-medium">Start from your script</div>
          <p className="mt-1 text-xs leading-relaxed text-emerald-200/80">Runs natively — no outside AI required</p>
        </div>
        <span className="rounded-full border border-white/15 px-2.5 py-1 text-[10px] uppercase tracking-[1.5px] text-white/70">
          Dry run — zero credit spend
        </span>
      </div>

      <div
        className={'mt-4 rounded-xl border border-dashed px-3 py-4 text-center text-xs ' + (dragging ? 'border-white/50 bg-white/5' : 'border-white/15')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pickFile(e.dataTransfer.files?.[0] ?? null);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          aria-label="Upload script file"
        />
        <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-white/80" onClick={() => inputRef.current?.click()}>
          Choose file
        </button>
        <span className="ml-2 text-white/50">or drop a .txt, .md, .fountain, or .pdf script (max 5 MB)</span>
        {file ? (
          <div className="mt-2 text-white/70">
            {file.name}{' '}
            <button type="button" className="ml-1 text-white/45 underline" onClick={() => setFile(null)}>
              Remove
            </button>
          </div>
        ) : null}
      </div>

      <textarea
        className="mt-3 w-full rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-white/80"
        rows={7}
        placeholder="Or paste your script here (plain text, Markdown, or Fountain)"
        value={script}
        disabled={Boolean(file)}
        onChange={(e) => setScript(e.target.value)}
        aria-label="Paste script"
      />

      <fieldset className="mt-3 grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-[10px] uppercase tracking-[1.5px] text-white/40">Choose what to do</legend>
        {CHOICES.map((c) => (
          <label
            key={c.mode}
            className={'cursor-pointer rounded-xl border px-3 py-2 text-xs ' + (mode === c.mode ? 'border-white/40 bg-white/5' : 'border-white/10')}
          >
            <span className="flex items-center gap-2 text-white/85">
              <input type="radio" name="script-intake-mode" checked={mode === c.mode} onChange={() => setMode(c.mode)} />
              {c.label}
            </span>
            <span className="mt-1 block text-white/50">{c.hint}</span>
          </label>
        ))}
      </fieldset>

      {mode === 'expand_to_seasons' ? (
        <label className="mt-3 flex items-center gap-2 text-xs text-white/70">
          Seasons
          <select
            className="rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-white/85"
            value={seasonCount}
            onChange={(e) => setSeasonCount(Number(e.target.value))}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <button
        type="button"
        className="mt-3 rounded-xl border border-white/15 px-4 py-2 text-sm text-white/85 disabled:opacity-40"
        onClick={submit}
        disabled={busy}
      >
        {busy ? 'Working…' : CHOICES.find((c) => c.mode === mode)?.label}
      </button>

      {error ? <p className="mt-2 text-xs text-rose-200/90">{error}</p> : null}

      {result ? (
        <pre className="mt-3 max-h-80 overflow-auto rounded-xl border border-white/10 bg-[#07060a] p-3 text-[11px] text-white/70">
          {JSON.stringify(result, null, 2)}
        </pre>
      ) : null}
    </section>
  );
}
