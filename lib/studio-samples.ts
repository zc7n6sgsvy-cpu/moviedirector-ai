export type StudioSampleRelease = {
  id: string;
  title: string;
  logline: string;
  poster: string;
  clip: string;
  format: 'show' | 'movie';
};

export const STUDIO_SAMPLE_RELEASES: StudioSampleRelease[] = [
  {
    id: 'studio-sample-last-pitch',
    title: 'The Last Pitch',
    logline: 'A night-shift creative reads the brief that asks for truth, then signs the cut anyway.',
    poster: '/generated/1.jpg',
    clip: '/generated/alex-clip.mp4',
    format: 'show',
  },
  {
    id: 'studio-sample-war-room',
    title: 'War Room, 2 A.M.',
    logline: 'The agency floor comes apart mid-campaign, and the board still has to lock.',
    poster: '/generated/2.jpg',
    clip: '/generated/clip1.mp4',
    format: 'show',
  },
  {
    id: 'studio-sample-night-desk',
    title: 'Client Hates Everything',
    logline: 'Storyboards cover the walls while the room argues the next frame into existence.',
    poster: '/generated/3.jpg',
    clip: '/generated/alex-clip.mp4',
    format: 'show',
  },
  {
    id: 'studio-sample-rooftop',
    title: 'Rooftop After Midnight',
    logline: 'A black coupe, a locked silhouette, and a city that never quite powers down.',
    poster: '/generated/4.jpg',
    clip: '/generated/clip1.mp4',
    format: 'movie',
  },
  {
    id: 'studio-sample-cast-lock',
    title: 'Cast Lock: Alex Rivera',
    logline: 'Continuity holds the lead through every later shot once the reference plate is locked.',
    poster: '/generated/alex-ref.jpg',
    clip: '/generated/alex-clip.mp4',
    format: 'show',
  },
];

export const STUDIO_SAMPLE_STILLS = [
  '/generated/1.jpg',
  '/generated/2.jpg',
  '/generated/3.jpg',
  '/generated/4.jpg',
] as const;
