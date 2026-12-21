import { loadCharacterPacks, loadEnvironmentPacks } from '@/lib/consistency-packs';

const IMPORT_FLAG = 'moviedirector_banks_imported';

export async function importLocalPacksOnce(token: string) {
  if (typeof window === 'undefined') return;
  if (localStorage.getItem(IMPORT_FLAG) === '1') return;
  const characters = loadCharacterPacks();
  const environments = loadEnvironmentPacks();
  const res = await fetch('/api/banks/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ characters, environments }),
  });
  if (res.ok) localStorage.setItem(IMPORT_FLAG, '1');
}

export async function fetchBanks(token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const [characters, locations, props] = await Promise.all([
    fetch('/api/banks/characters', { headers }).then((r) => r.json()),
    fetch('/api/banks/locations', { headers }).then((r) => r.json()),
    fetch('/api/banks/props', { headers }).then((r) => r.json()),
  ]);
  return {
    characters: characters.items || [],
    locations: locations.items || [],
    props: props.items || [],
  };
}
