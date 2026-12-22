import type { Project, ProjectType } from '@/lib/types';

const FALLBACKS = [
  '/generated/1.jpg',
  '/generated/2.jpg',
  '/generated/3.jpg',
  '/generated/4.jpg',
  '/generated/alex-ref.jpg',
] as const;

const TYPE_FALLBACK: Record<ProjectType, string> = {
  sitcom: '/generated/2.jpg',
  film: '/generated/1.jpg',
  commercial: '/generated/3.jpg',
  anime: '/generated/4.jpg',
  'brand-fusion': '/generated/4.jpg',
};

function hashKey(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function projectPoster(project: Pick<Project, 'id' | 'type' | 'shots'>) {
  const real = project.shots.find((shot) => shot.imageUrl)?.imageUrl;
  if (real) return { url: real, sample: false };
  const typed = TYPE_FALLBACK[project.type] || FALLBACKS[hashKey(project.id) % FALLBACKS.length];
  return { url: typed, sample: true };
}

export function projectFilmstrip(project: Pick<Project, 'shots'>) {
  const frames = project.shots.slice(0, 4).map((shot) => shot.imageUrl || '');
  while (frames.length < 4) frames.push('');
  return frames;
}

export const STARTER_BLUEPRINTS = [
  {
    id: 'sitcom',
    title: 'Sitcom Pilot',
    type: 'sitcom' as const,
    format: 'show' as const,
    poster: '/generated/2.jpg',
    shots: 8,
    runtime: '4 min',
    logline: 'A night-shift agency has one chance to pitch Lumina without selling the truth.',
    concept: 'Serialized sitcom pilot set in a chaotic creative agency.',
  },
  {
    id: 'film',
    title: 'Short Film',
    type: 'film' as const,
    format: 'movie' as const,
    poster: '/generated/1.jpg',
    shots: 12,
    runtime: '8 min',
    logline: 'A creative director reads the brief that asks for honesty, then has to sign the cut.',
    concept: 'Character-driven short film about a late-night creative decision.',
  },
  {
    id: 'commercial',
    title: 'Brand Commercial',
    type: 'commercial' as const,
    format: 'movie' as const,
    poster: '/generated/3.jpg',
    shots: 6,
    runtime: '30 sec',
    logline: 'A war-room spot that keeps the brand promise without stock smiles.',
    concept: 'Thirty-second brand commercial built from locked frames.',
  },
  {
    id: 'trailer',
    title: 'Launch Trailer',
    type: 'brand-fusion' as const,
    format: 'movie' as const,
    poster: '/generated/4.jpg',
    shots: 10,
    runtime: '45 sec',
    logline: 'A rooftop launch trailer that holds the lead from first frame to title card.',
    concept: 'High-energy launch trailer with a locked silhouette and city night grade.',
  },
] as const;
