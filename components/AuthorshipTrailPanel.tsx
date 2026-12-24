'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { AuthorshipManifest } from '@/lib/authorship-types';

export default function AuthorshipTrailPanel({
  projectId,
  token,
  watchId,
}: {
  projectId?: string;
  token?: string | null;
  watchId?: string;
}) {
  const [manifest, setManifest] = useState<AuthorshipManifest | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const url = watchId
      ? `/api/watch/${watchId}/authorship-trail`
      : projectId
        ? `/api/projects/${projectId}/authorship-trail`
        : '';
    if (!url) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      setError('');
      setManifest(null);
    });
    const headers: Record<string, string> = {};
    if (!watchId && token) headers.Authorization = `Bearer ${token}`;
    fetch(url, { headers, signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load the authorship trail');
        setManifest(data);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Trail unavailable');
      });
    return () => controller.abort();
  }, [projectId, token, watchId]);

  function downloadManifest() {
    if (!manifest) return;
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `${manifest.title.replace(/[^\w]+/g, '-').toLowerCase()}-authorship-trail.json`;
    a.click();
    URL.revokeObjectURL(href);
  }

  async function copyFingerprint() {
    if (!manifest) return;
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(manifest.fingerprint.value);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked in restricted browser context
    }
  }

  function openCertificate() {
    const id = watchId || projectId;
    if (!id) return;
    window.open(`/certificate/${id}`, '_blank', 'noopener,noreferrer');
  }

  if (error) {
    return <div className="degraded-banner rounded-2xl px-4 py-3 text-sm">{error}</div>;
  }
  if (!manifest) {
    return <div className="text-sm text-white/50">Opening the authorship ledger…</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="marquee-kicker mb-2">Authorship Trail</div>
        <h2 className="font-display text-4xl tracking-tight">Certificate of production</h2>
        <p className="mt-2 max-w-2xl text-white/65">
          Timestamped ledger of how this {manifest.format === 'show' ? 'show' : 'movie'} was made — Continuity Lock plates,
          generation runs, sponsor breaks, and publish — sealed with a SHA-256 fingerprint.
        </p>
      </div>

      <div className="director-card rounded-3xl p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)]">Studio identity</div>
        <div className="mt-2 font-display text-2xl">{manifest.studio.studioName}</div>
        <div className="text-sm text-white/55">@{manifest.studio.username}</div>
        {manifest.crew.length > 0 && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {manifest.crew.map((credit) => (
              <div key={`${credit.role}-${credit.name}`} className="rounded-2xl border border-white/10 px-3 py-2 text-sm">
                <div className="text-[10px] uppercase tracking-widest text-white/40">{credit.role}</div>
                <div>{credit.name}</div>
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 break-all font-mono text-xs text-[var(--gold)]">{manifest.fingerprint.value}</div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={downloadManifest} className="btn-gold rounded-full px-4 py-2 text-sm">
            Download JSON Manifest
          </button>
          <button type="button" onClick={() => void copyFingerprint()} className="btn-outline rounded-full px-4 py-2 text-sm">
            {copied ? 'Fingerprint copied' : 'Copy Fingerprint'}
          </button>
          <button type="button" onClick={openCertificate} className="btn-outline rounded-full px-4 py-2 text-sm">
            Open Printable Certificate
          </button>
        </div>
      </div>

      <ol className="space-y-3">
        {manifest.events.map((event) => (
          <li key={event.id} className="rounded-2xl border border-white/10 bg-[#0e0c12] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[var(--gold)]">{event.type.replace(/_/g, ' ')}</div>
              <time className="font-mono text-[11px] text-white/40">{new Date(event.at).toLocaleString()}</time>
            </div>
            <div className="mt-1 text-sm text-white/85">{event.summary}</div>
            {event.actor?.username && <div className="mt-1 text-xs text-white/40">@{event.actor.username}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
