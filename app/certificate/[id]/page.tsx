'use client';

import React, { useEffect, useState } from 'react';
import { readSession } from '@/lib/session';
import type { AuthorshipManifest } from '@/lib/authorship-types';

export default function CertificatePage({ params }: { params: Promise<{ id: string }> }) {
  const [id, setId] = useState('');
  const [manifest, setManifest] = useState<AuthorshipManifest | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    params.then((p) => {
      if (!cancelled) setId(p.id);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      setError('');
      setManifest(null);
    });
    const session = readSession();
    const safeId = encodeURIComponent(id);
    (async () => {
      const publicRes = await fetch(`/api/watch/${safeId}/authorship-trail`, {
        signal: controller.signal,
      });
      if (publicRes.ok) {
        setManifest(await publicRes.json());
        return;
      }
      if (!session.token) {
        setError('This certificate is available to the studio, or publicly after publish.');
        return;
      }
      const privateRes = await fetch(`/api/projects/${safeId}/authorship-trail`, {
        headers: { Authorization: `Bearer ${session.token}` },
        signal: controller.signal,
      });
      const data = await privateRes.json().catch(() => ({}));
      if (!privateRes.ok) {
        setError(data.error || 'Certificate unavailable');
        return;
      }
      setManifest(data);
    })().catch(() => {
      if (!controller.signal.aborted) setError('Certificate unavailable');
    });
    return () => controller.abort();
  }, [id]);

  if (error) {
    return <div className="mx-auto max-w-3xl px-6 py-20 text-center text-white/60">{error}</div>;
  }
  if (!manifest) {
    return <div className="px-6 py-20 text-center text-white/50">Setting the certificate…</div>;
  }

  return (
    <div className="certificate-sheet mx-auto max-w-3xl px-6 py-12">
      <div className="rounded-[2rem] border border-[var(--gold)]/40 bg-[#0e0c12] p-8 print:border-black print:bg-white print:text-black">
        <div className="text-[10px] uppercase tracking-[0.28em] text-[var(--gold)] print:text-black">MovieDirector.ai · Verified Authorship</div>
        <h1 className="mt-3 font-display text-4xl">{manifest.title}</h1>
        <p className="mt-2 text-white/65 print:text-black/70">{manifest.logline}</p>
        <div className="mt-6 text-sm">
          <div>{manifest.studio.studioName}</div>
          <div className="text-white/50 print:text-black/60">@{manifest.studio.username}</div>
        </div>
        {manifest.crew.length > 0 && (
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            {manifest.crew.map((credit) => (
              <div key={`${credit.role}-${credit.name}`}>
                <div className="text-[10px] uppercase tracking-widest text-white/40 print:text-black/50">{credit.role}</div>
                <div>{credit.name}</div>
              </div>
            ))}
          </div>
        )}
        <div className="mt-8">
          <div className="text-[10px] uppercase tracking-[0.22em] text-[var(--gold)] print:text-black">SHA-256 fingerprint</div>
          <div className="mt-2 break-all font-mono text-xs">{manifest.fingerprint.value}</div>
        </div>
        <ol className="mt-8 space-y-2 text-sm">
          {manifest.events.map((event) => (
            <li key={event.id} className="border-t border-white/10 pt-2 print:border-black/10">
              <span className="font-mono text-[11px] text-white/40 print:text-black/50">{(() => { const d = new Date(event.at); return Number.isNaN(d.getTime()) ? String(event.at || '') : d.toISOString(); })()}</span>
              <div>{event.summary}</div>
            </li>
          ))}
        </ol>
        <button type="button" onClick={() => window.print()} className="btn-gold mt-8 rounded-full px-5 py-2 text-sm print:hidden">
          Print certificate
        </button>
      </div>
    </div>
  );
}
