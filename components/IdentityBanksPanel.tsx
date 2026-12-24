'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { Character, EnvironmentLocation, Project, PropAsset } from '@/lib/types';
import { fetchBanks, importLocalPacksOnce } from '@/lib/bank-client';
import { CHARACTER_PLATE_ROLES } from '@/lib/identity-banks';

type BankTab = 'characters' | 'locations' | 'props';

export default function IdentityBanksPanel({
  project,
  token,
  onChange,
}: {
  project: Project;
  token: string | null;
  onChange: (next: Project) => void;
}) {
  const [tab, setTab] = useState<BankTab>('characters');
  const [characters, setCharacters] = useState<Array<Record<string, unknown>>>([]);
  const [locations, setLocations] = useState<Array<Record<string, unknown>>>([]);
  const [props, setProps] = useState<Array<Record<string, unknown>>>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function reload() {
    if (!token) return;
    await importLocalPacksOnce(token);
    const data = await fetchBanks(token);
    setCharacters(data.characters);
    setLocations(data.locations);
    setProps(data.props);
  }

  useEffect(() => {
    void reload().catch(() => {});
  }, [token]);

  async function createEntry() {
    if (!token || !name.trim()) return;
    setBusy(true);
    try {
      const path = tab === 'characters' ? '/api/banks/characters' : tab === 'locations' ? '/api/banks/locations' : '/api/banks/props';
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: name.trim(), doNotChange: [] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save');
      setName('');
      await reload();
      toast.success('Saved to your account bank');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  function attachCharacter(row: Record<string, unknown>) {
    const plates = Array.isArray(row.plates) ? (row.plates as Array<{ imageUrl?: string; role?: string }>) : [];
    const character: Character = {
      id: `char-${String(row.id)}`,
      name: String(row.name || 'Character'),
      role: String(row.role || 'Cast'),
      description: String(row.description || row.name || ''),
      referenceImageUrl: plates[0]?.imageUrl,
      visualReferenceUrls: plates.map((plate) => plate.imageUrl).filter((url): url is string => Boolean(url)),
      packId: String(row.id),
      ttsVoiceId: typeof row.voicePreset === 'string' ? row.voicePreset : undefined,
      voiceProfileId: typeof row.voiceProfileId === 'string' ? row.voiceProfileId : undefined,
      voiceProvider:
        row.voiceProvider === 'xai' || row.voiceProvider === 'elevenlabs' || row.voiceProvider === 'cartesia'
          ? row.voiceProvider
          : undefined,
      nonSpeaking: row.nonSpeaking === true ? true : undefined,
      consistencyLock: {
        modelSheet: String(row.name || ''),
        doNotChange: Array.isArray(row.doNotChange) ? (row.doNotChange as string[]).join('; ') : 'Keep identity locked.',
        referenceUrls: plates.map((plate) => plate.imageUrl).filter((url): url is string => Boolean(url)),
        locked: true,
      },
    };
    onChange({
      ...project,
      characters: [...(project.characters || []).filter((item) => item.packId !== character.packId), character],
    });
  }

  function attachLocation(row: Record<string, unknown>) {
    const loc: EnvironmentLocation = {
      id: `set-${String(row.id)}`,
      name: String(row.name || 'Location'),
      placeType: String(row.placeType || 'set'),
      description: String(row.description || row.name || ''),
      lighting: typeof row.lighting === 'string' ? row.lighting : undefined,
      referenceImageUrl: typeof row.establishingUrl === 'string' ? row.establishingUrl : undefined,
      packId: String(row.id),
    };
    onChange({
      ...project,
      environments: [...(project.environments || []).filter((item) => item.packId !== loc.packId), loc],
      defaultEnvironmentId: project.defaultEnvironmentId || loc.id,
    });
  }

  function attachProp(row: Record<string, unknown>) {
    const prop: PropAsset = {
      id: `prop-${String(row.id)}`,
      name: String(row.name || 'Prop'),
      description: typeof row.description === 'string' ? row.description : undefined,
      plateUrl: typeof row.plateUrl === 'string' ? row.plateUrl : undefined,
      packId: String(row.id),
    };
    onChange({
      ...project,
      props: [...(project.props || []).filter((item) => item.packId !== prop.packId), prop],
    });
  }

  const rows = tab === 'characters' ? characters : tab === 'locations' ? locations : props;

  return (
    <div className="mb-8 rounded-3xl border border-white/10 bg-[#0e0c12] p-5">
      <div className="marquee-kicker mb-1">Account memory</div>
      <h3 className="font-display text-2xl">Character, Location & Prop Banks</h3>
      <p className="mt-1 max-w-2xl text-sm text-white/60">
        Saved to your account, reusable across episodes. Existing browser packs import once.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(['characters', 'locations', 'props'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-full px-3 py-1 text-xs uppercase tracking-widest ${
              tab === key ? 'bg-[var(--gold)] text-black' : 'border border-white/15 text-white/60'
            }`}
          >
            {key}
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tab === 'characters' ? 'Character name' : tab === 'locations' ? 'Location name' : 'Prop name'}
          className="director-input min-w-[220px] flex-1 rounded-xl px-3 py-2"
        />
        <button type="button" disabled={busy} onClick={() => void createEntry()} className="btn-gold rounded-full px-4 py-2 text-sm text-black">
          Save to bank
        </button>
      </div>
      {tab === 'characters' && (
        <p className="mt-2 text-xs text-white/40">Plate roles: {CHARACTER_PLATE_ROLES.join(', ')}</p>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {rows.map((row) => (
          <div key={String(row.id)} className="rounded-2xl border border-white/10 p-4">
            <div className="font-medium">{String(row.name)}</div>
            <button
              type="button"
              className="mt-2 text-xs text-[var(--gold)]"
              onClick={() =>
                tab === 'characters' ? attachCharacter(row) : tab === 'locations' ? attachLocation(row) : attachProp(row)
              }
            >
              Use in this production
            </button>
          </div>
        ))}
        {rows.length === 0 && <p className="text-sm text-white/45">No saved {tab} yet.</p>}
      </div>
    </div>
  );
}
