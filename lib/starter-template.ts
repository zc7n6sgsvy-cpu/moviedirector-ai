import type {
  AssetPlate,
  Character,
  CommercialBreakConfig,
  EnvironmentLocation,
  EpisodeBeat,
  GenerationSettings,
  SceneBeat,
  Shot,
} from '@/lib/types';

export const STARTER_TEMPLATE_ID = 'noir-frequency-pilot';

export type StarterCommercialDraft = {
  title: string;
  sponsorName: string;
  tagline: string;
  ctaUrl: string;
  durationSec: number;
  videoUrl: string;
  posterUrl?: string;
  source: 'url';
};

export type StarterShowDraft = {
  templateId: string;
  title: string;
  type: 'film';
  format: 'show';
  logline: string;
  concept: string;
  synopsis: string;
  style: { description: string };
  generationSettings: GenerationSettings;
  characters: Character[];
  environments: EnvironmentLocation[];
  defaultEnvironmentId: string;
  episodes: EpisodeBeat[];
  scenes: SceneBeat[];
  shots: Shot[];
  assetRig: { enabled: true; plates: AssetPlate[] };
  commercialBreaks: CommercialBreakConfig[];
};

function publicAsset(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/$/, '');
  return base ? `${base}${path}` : path;
}

export function starterAssetBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL.replace(/\/$/, '')}`;
  return '';
}

export function buildStarterCommercial(baseUrl = starterAssetBaseUrl()): StarterCommercialDraft {
  return {
    title: 'Harbor Nightline — 8s sting',
    sponsorName: 'Harbor Tea',
    tagline: 'Stay awake for the last frequency.',
    ctaUrl: 'https://moviedirector.ai',
    durationSec: 8,
    videoUrl: publicAsset(baseUrl, '/generated/clip1.mp4'),
    posterUrl: publicAsset(baseUrl, '/generated/1.jpg'),
    source: 'url',
  };
}

export function buildStarterShowTemplate(opts?: {
  commercialId?: string;
  baseUrl?: string;
}): StarterShowDraft {
  const baseUrl = opts?.baseUrl ?? starterAssetBaseUrl();
  const maraPlate = publicAsset(baseUrl, '/generated/1.jpg');
  const eliasPlate = publicAsset(baseUrl, '/generated/2.jpg');
  const alleyPlate = publicAsset(baseUrl, '/generated/3.jpg');
  const archivePlate = publicAsset(baseUrl, '/generated/4.jpg');

  const characters: Character[] = [
    {
      id: 'cast-mara',
      name: 'Mara Voss',
      role: 'Lead',
      description:
        'Night-frequency detective, late 30s, rain-dark coat, close-cropped black hair, a thin scar through the left brow. Watchful, economical, never smiles for the camera.',
      wardrobe: 'Charcoal trench, wet wool, brass radio clipped at the belt',
      faceNotes: 'Scar through left brow, tired eyes, rain on lashes',
      referenceImageUrl: maraPlate,
      consistencyLock: {
        modelSheet: 'Mara Voss identity lock',
        doNotChange: 'scar, hair, trench, brass radio',
        referenceUrls: [maraPlate],
        locked: true,
      },
    },
    {
      id: 'cast-elias',
      name: 'Elias Quinn',
      role: 'Archive clerk',
      description:
        'Analog archive clerk, 50s, ink-stained fingers, round spectacles, cardigan over a white shirt. Soft-spoken, precise, afraid of the signal.',
      wardrobe: 'Olive cardigan, round spectacles, ink on the right cuff',
      referenceImageUrl: eliasPlate,
      consistencyLock: {
        modelSheet: 'Elias Quinn identity lock',
        doNotChange: 'spectacles, cardigan, ink stain',
        referenceUrls: [eliasPlate],
        locked: true,
      },
    },
  ];

  const environments: EnvironmentLocation[] = [
    {
      id: 'set-alley',
      name: 'Rain alley',
      placeType: 'exterior',
      description: 'Narrow neon alley after midnight, wet brick, one sodium lamp, steam from a grate.',
      lighting: 'Sodium practicals, cyan neon spill, rain speculars',
      referenceImageUrl: alleyPlate,
      consistencyLock: {
        modelSheet: 'Rain alley lock',
        doNotChange: 'neon, wet brick, sodium lamp',
        referenceUrls: [alleyPlate],
        locked: true,
      },
    },
    {
      id: 'set-archive',
      name: 'Municipal archive',
      placeType: 'interior',
      description: 'Basement archive of reel-to-reel decks, paper stacks, a single green banker’s lamp.',
      lighting: 'Tungsten pool, green glass shade, deep falloff',
      referenceImageUrl: archivePlate,
      consistencyLock: {
        modelSheet: 'Archive lock',
        doNotChange: 'banker lamp, reel decks, paper stacks',
        referenceUrls: [archivePlate],
        locked: true,
      },
    },
  ];

  const shots: Shot[] = [
    {
      id: 'shot-1',
      number: 1,
      sceneId: 'scene-1',
      episodeId: 'ep-1',
      duration: 5,
      camera: 'Low tracking shot, 35mm, rain in foreground',
      description:
        'Mara Voss steps into a rain-soaked neon alley and finds a brass radio still warm on the wet bricks. She does not pick it up yet.',
      emotion: 'controlled dread',
      actingCues: 'Mara pauses, listens, rain on the scar',
      dialogue: '',
      soundCues: 'Rain, distant siren, a dead carrier hiss',
      characterIds: ['cast-mara'],
      environmentId: 'set-alley',
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds, 480p draft. Mara Voss in a charcoal trench stands in a rain neon alley, finds a warm brass radio on wet brick. Sodium lamp, cyan spill, 35mm, no text, no extra people.',
    },
    {
      id: 'shot-2',
      number: 2,
      sceneId: 'scene-2',
      episodeId: 'ep-1',
      duration: 5,
      camera: 'Locked medium, banker lamp key light',
      description:
        'In the municipal archive, Elias Quinn threads the radio into a reel deck. The tape answers with Mara’s own voice from tomorrow.',
      emotion: 'quiet alarm',
      actingCues: 'Elias swallows, keeps his hands steady',
      dialogue: 'ELIAS: That frequency was decommissioned in ’98.',
      soundCues: 'Reel motor, lamp buzz, a voice under the hiss',
      characterIds: ['cast-elias'],
      environmentId: 'set-archive',
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds, 480p draft. Elias Quinn in round spectacles and olive cardigan threads a brass radio into a reel deck under a green banker lamp. Archive basement, no text.',
    },
    {
      id: 'shot-3',
      number: 3,
      sceneId: 'scene-3',
      episodeId: 'ep-1',
      duration: 5,
      camera: 'Wide rooftop, city answering in windows',
      description:
        'Mara stands on the archive roof as apartment windows blink in sequence, spelling a frequency only she can read. She finally lifts the radio.',
      emotion: 'decision',
      actingCues: 'Mara lifts the radio to her ear, jaw set',
      soundCues: 'Wind, city hum, the carrier locking',
      characterIds: ['cast-mara'],
      environmentId: 'set-alley',
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds, 480p draft. Mara Voss on a wet rooftop at night, charcoal trench, lifts a brass radio as apartment windows blink in sequence. Rain, skyline, no text.',
    },
  ];

  const scenes: SceneBeat[] = [
    { id: 'scene-1', number: 1, title: 'The warm radio', logline: 'A dead frequency arrives in the rain.', shotIds: ['shot-1'], episodeId: 'ep-1' },
    { id: 'scene-2', number: 2, title: 'Tomorrow’s tape', logline: 'The archive plays a voice that has not spoken yet.', shotIds: ['shot-2'], episodeId: 'ep-1' },
    { id: 'scene-3', number: 3, title: 'The city answers', logline: 'Windows blink a frequency only Mara can read.', shotIds: ['shot-3'], episodeId: 'ep-1' },
  ];

  const plates: AssetPlate[] = [
    { id: 'plate-mara', kind: 'cast', label: 'Mara Voss — cast lock', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-elias', kind: 'cast', label: 'Elias Quinn — cast lock', imageUrl: eliasPlate, characterId: 'cast-elias' },
    { id: 'plate-wardrobe', kind: 'wardrobe', label: 'Mara wardrobe state — rain trench', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-alley', kind: 'set', label: 'Rain alley — set plate', imageUrl: alleyPlate, environmentId: 'set-alley' },
    { id: 'plate-archive', kind: 'set', label: 'Municipal archive — set plate', imageUrl: archivePlate, environmentId: 'set-archive' },
    { id: 'plate-detail', kind: 'detail', label: 'Brass radio — detail sheet', imageUrl: '' },
    { id: 'plate-hand', kind: 'hand-drawn', label: 'Rooftop blocking — hand-drawn upload', imageUrl: '' },
  ];

  const commercialId = opts?.commercialId || 'starter-sponsor';
  const commercialBreaks: CommercialBreakConfig[] = [
    {
      id: 'break-midroll',
      commercialId,
      slot: 'midroll',
      afterShotId: 'shot-2',
      afterSceneId: 'scene-2',
      enabled: true,
      order: 0,
    },
  ];

  return {
    templateId: STARTER_TEMPLATE_ID,
    title: 'The Last Frequency',
    type: 'film',
    format: 'show',
    logline: 'A night detective finds a radio that broadcasts tomorrow — and a city that answers in windows.',
    concept:
      'Three-scene sci-fi noir pilot. Continuity Lock slots are pre-wired for cast, wardrobe, sets, a detail sheet, and a hand-drawn blocking plate. Plan the shots and preview the $0 pre-rendered sample, then start the $9 / 10-day mini-trial (up to 90s video, 15 stills, and 3,000 voice characters) to generate.',
    synopsis:
      'Mara Voss works the rain circuit after midnight. A brass radio on the alley bricks is still warm. In the municipal archive, Elias Quinn threads it into a reel deck and hears Mara’s voice from tomorrow. On the roof, the city blinks a frequency only she can read.',
    style: {
      description: 'Sci-fi noir. Wet neon, sodium practicals, 35mm grain, restrained performances, no on-screen text.',
    },
    generationSettings: {
      workflowMode: 'auto',
      defaultQuality: 'draft',
      videoResolution: '480p',
      aspectRatio: '16:9',
      preferMultiRefVideo: false,
      masterPrompt: 'Cinematic sci-fi noir, rain, tungsten and neon, 35mm, grounded performances.',
      negativePrompt: 'text, watermark, extra people, cartoon, daylight',
      directorNotes: 'Keep Mara’s scar and trench. Keep Elias’s spectacles. Trial drafts stay 5 seconds on 1.5 Lite.',
    },
    characters,
    environments,
    defaultEnvironmentId: 'set-alley',
    episodes: [{ id: 'ep-1', number: 1, title: 'Pilot — The Last Frequency', logline: 'A dead frequency comes back warm.', sceneIds: ['scene-1', 'scene-2', 'scene-3'] }],
    scenes,
    shots,
    assetRig: { enabled: true, plates },
    commercialBreaks,
  };
}

export function starterTrialSeconds(draft = buildStarterShowTemplate()): number {
  return draft.shots.reduce((sum, shot) => sum + (shot.duration || 0), 0);
}
