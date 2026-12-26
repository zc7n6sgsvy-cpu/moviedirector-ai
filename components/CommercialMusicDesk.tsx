'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { defaultBriefForRole, parseMusicDescription, type CustomMusicBrief } from '@/lib/custom-music';
import { normalizeSoundtrackPlan, type SoundtrackPlan } from '@/lib/soundtrack';

type ProjectRow = { id: string; title: string; soundtrack?: SoundtrackPlan };
type Spot = { id: string; title: string; videoUrl: string; sponsorName: string };

export default function CommercialMusicDesk({ token, spots }: { token: string; spots: Spot[] }) {
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [projectId, setProjectId] = useState('');
  const [tone, setTone] = useState<'upbeat' | 'emotional' | 'premium'>('upbeat');
  const [brief, setBrief] = useState<CustomMusicBrief>(() => defaultBriefForRole('commercial', 'upbeat commercial music'));
  const [videoUrl, setVideoUrl] = useState('');
  const selectedVideoUrl = videoUrl || spots[0]?.videoUrl || '';
  const [sponsorLine, setSponsorLine] = useState('');
  const [busy, setBusy] = useState<'generate' | 'export' | null>(null);
  const [plan, setPlan] = useState<SoundtrackPlan>({ mid: [] });

  useEffect(() => {
    fetch('/api/projects?summary=1', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((data) => {
        const rows = Array.isArray(data) ? data : [];
        setProjects(rows.map((row: ProjectRow) => ({ id: row.id, title: row.title })));
        if (rows[0]?.id) setProjectId(rows[0].id);
      })
      .catch(() => setProjects([]));
  }, [token]);

  useEffect(() => {
    if (!projectId) return;
    fetch(`/api/soundtrack?projectId=${encodeURIComponent(projectId)}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => res.json())
      .then((data) => {
        if (data.soundtrack) setPlan(normalizeSoundtrackPlan(data.soundtrack));
      })
      .catch(() => {});
  }, [projectId, token]);

  const generate = async () => {
    if (!projectId) {
      toast.error('Create a studio project before generating ad music');
      return;
    }
    setBusy('generate');
    try {
      const description = `${tone} commercial music. ${brief.description}`.trim();
      const res = await fetch('/api/soundtrack/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId, tone, ...brief, description, role: 'commercial' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not generate ad music');
      if (data.soundtrack) setPlan(normalizeSoundtrackPlan(data.soundtrack));
      toast.success('Commercial ad music generated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Generate failed');
    } finally {
      setBusy(null);
    }
  };

  const exportAd = async () => {
    if (!projectId) {
      toast.error('Create a studio project before exporting an ad');
      return;
    }
    setBusy('export');
    try {
      const res = await fetch('/api/soundtrack/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ projectId, kind: 'commercial', videoUrl: selectedVideoUrl, sponsorMention: sponsorLine || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not export ad');
      if (data.soundtrack) setPlan(normalizeSoundtrackPlan(data.soundtrack));
      toast.success('Commercial ad exported');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="director-card mt-8 rounded-3xl p-6" aria-label="Commercial ad music">
      <div className="marquee-kicker mb-2">Ad music</div>
      <h2 className="font-display text-3xl tracking-tight">Commercial ad music</h2>
      <p className="mt-2 max-w-2xl text-sm text-white/60">
        Generate upbeat, emotional, or premium instrumental music for a sponsor spot, write a sponsor line, and export the ad.
        This does not change billing. Sung vocals are not produced.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-xs text-white/60 flex flex-col gap-1">
          Studio project
          <select className="director-input rounded-xl px-3 py-2" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.length === 0 && <option value="">No projects yet</option>}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>{project.title}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1">
          Tone
          <select
            className="director-input rounded-xl px-3 py-2"
            value={tone}
            onChange={(e) => {
              const next = e.target.value as 'upbeat' | 'emotional' | 'premium';
              setTone(next);
              setBrief(parseMusicDescription(`${next} commercial music`, 'commercial'));
            }}
          >
            <option value="upbeat">Upbeat</option>
            <option value="emotional">Emotional</option>
            <option value="premium">Premium</option>
          </select>
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1 md:col-span-2">
          Describe the ad music
          <textarea
            className="director-input min-h-[72px] rounded-xl px-3 py-2"
            value={brief.description}
            onChange={(e) => setBrief(parseMusicDescription(e.target.value, 'commercial', { ...brief, description: e.target.value }))}
          />
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1">
          Spot picture
          <select className="director-input rounded-xl px-3 py-2" value={selectedVideoUrl} onChange={(e) => setVideoUrl(e.target.value)}>
            <option value="">Choose a saved spot</option>
            {spots.map((spot) => (
              <option key={spot.id} value={spot.videoUrl}>{spot.sponsorName} · {spot.title}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-white/60 flex flex-col gap-1">
          Sponsor line inside the ad
          <input
            className="director-input rounded-xl px-3 py-2"
            value={sponsorLine}
            onChange={(e) => setSponsorLine(e.target.value)}
            placeholder="Harbor Tea, tonight"
          />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-outline rounded-full px-4 py-2 text-sm" disabled={busy === 'generate'} onClick={() => void generate()}>
          {busy === 'generate' ? 'Generating…' : 'Generate ad music'}
        </button>
        <button type="button" className="btn-gold rounded-full px-4 py-2 text-sm" disabled={busy === 'export'} onClick={() => void exportAd()}>
          {busy === 'export' ? 'Exporting…' : 'Export commercial ad'}
        </button>
      </div>
      {plan.commercialMusic?.audioUrl && <audio controls src={plan.commercialMusic.audioUrl} className="mt-3 h-8 w-full" />}
      {plan.commercialMusic?.exportUrl && (
        <div className="mt-3">
          <video controls src={plan.commercialMusic.exportUrl} className="w-full rounded-2xl" />
          <a className="mt-2 inline-block text-xs text-[var(--gold)] underline" href={plan.commercialMusic.exportUrl} download>
            Download ad export
          </a>
        </div>
      )}
    </section>
  );
}
