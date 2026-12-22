'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { readSession } from '@/lib/session';

type Spot = {
  id: string;
  title: string;
  sponsorName: string;
  tagline?: string;
  ctaUrl?: string;
  durationSec: number;
  videoUrl: string;
  source?: string;
};

export default function CommercialsPage() {
  const [token, setToken] = useState<string | null>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const [degraded, setDegraded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [sponsorName, setSponsorName] = useState('');
  const [tagline, setTagline] = useState('');
  const [ctaUrl, setCtaUrl] = useState('');
  const [durationSec, setDurationSec] = useState(15);
  const [videoUrl, setVideoUrl] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const session = readSession();
    queueMicrotask(() => setToken(session.token));
    if (!session.token) {
      queueMicrotask(() => setLoading(false));
      return;
    }
    fetch('/api/commercials', { headers: { Authorization: `Bearer ${session.token}` } })
      .then((r) => r.json())
      .then((data) => {
        setSpots(data.items || []);
        setDegraded(Boolean(data.degraded));
      })
      .catch(() => setDegraded(true))
      .finally(() => setLoading(false));
  }, []);

  async function uploadFile(file: File) {
    if (!token) return;
    const form = new FormData();
    form.append('file', file);
    form.append('kind', 'commercials');
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || 'Upload failed');
      return;
    }
    setVideoUrl(data.url);
    toast.success('Spot uploaded to permanent storage');
  }

  async function createSpot(source: 'url' | 'upload' | 'generated') {
    if (!token) return;
    setSaving(true);
    try {
      const res = await fetch('/api/commercials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ title, sponsorName, tagline, ctaUrl, durationSec, videoUrl, source }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save spot');
      setSpots((prev) => [data, ...prev]);
      setTitle('');
      setSponsorName('');
      setTagline('');
      setCtaUrl('');
      setVideoUrl('');
      toast.success('Sponsor spot saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function removeSpot(id: string) {
    if (!token) return;
    const res = await fetch(`/api/commercials/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) setSpots((prev) => prev.filter((s) => s.id !== id));
  }

  if (!token && !loading) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 text-center">
        <div className="marquee-kicker mb-3">Sponsor Breaks</div>
        <h1 className="font-display text-4xl">Sign in to place and credit sponsor spots</h1>
        <Link href="/login" className="btn-gold mt-6 inline-flex rounded-full px-6 py-2">Sign in</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-8">
      <div className="marquee-kicker mb-2">Sponsor Breaks</div>
      <h1 className="font-display text-5xl tracking-tight">Sponsor desk</h1>
      <p className="mt-3 max-w-2xl text-white/65">
        Place pre-roll, mid-roll, and post-roll sponsor spots on your shows and movies. Credit each sponsor on the watch page and keep your Partner Roster current. Upload a spot, paste a public URL, or generate one in the studio.
      </p>

      {degraded && (
        <div className="degraded-banner mt-6 rounded-2xl px-4 py-3 text-sm">
          Sponsor archive is temporarily unreachable. Existing playback on published titles is unchanged.
        </div>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="director-card rounded-3xl p-6 space-y-3">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Spot title" className="director-input w-full rounded-xl px-4 py-3" />
          <input value={sponsorName} onChange={(e) => setSponsorName(e.target.value)} placeholder="Sponsor name" className="director-input w-full rounded-xl px-4 py-3" />
          <input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="Tagline" className="director-input w-full rounded-xl px-4 py-3" />
          <input value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} placeholder="Click-through CTA URL" className="director-input w-full rounded-xl px-4 py-3" />
          <input type="number" min={1} max={180} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value) || 15)} className="director-input w-full rounded-xl px-4 py-3" />
          <input value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="Video URL" className="director-input w-full rounded-xl px-4 py-3" />
          <div className="flex flex-wrap gap-2">
            <label className="btn-outline cursor-pointer rounded-full px-4 py-2 text-sm">
              Upload video
              <input type="file" accept="video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile(f); }} />
            </label>
            <button type="button" disabled={saving} onClick={() => createSpot(videoUrl.includes('blob.vercel') ? 'upload' : 'url')} className="btn-gold rounded-full px-5 py-2 text-sm">
              Save spot
            </button>
            <Link href="/studio" className="btn-outline rounded-full px-4 py-2 text-sm">Generate in studio</Link>
          </div>
        </div>

        <div className="space-y-3">
          {loading && <div className="text-white/50">Loading spots…</div>}
          {!loading && spots.length === 0 && (
            <div className="empty-stage rounded-3xl p-8 text-center text-white/45">No sponsor spots yet. Place your first pre-roll, mid-roll, or post-roll.</div>
          )}
          {spots.map((spot) => (
            <div key={spot.id} className="director-card overflow-hidden rounded-3xl">
              <video src={spot.videoUrl} className="aspect-video w-full bg-black object-contain" controls />
              <div className="p-4">
                <div className="sponsor-badge mb-2">{spot.sponsorName}</div>
                <div className="font-display text-2xl">{spot.title}</div>
                {spot.tagline && <p className="text-sm text-white/55">{spot.tagline}</p>}
                <div className="mt-2 text-xs text-white/40">{spot.durationSec}s · {spot.source || 'url'}</div>
                <button type="button" onClick={() => removeSpot(spot.id)} className="mt-3 text-xs text-white/45 hover:text-white">Delete</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
