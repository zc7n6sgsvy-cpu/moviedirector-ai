import type {
  AssetPlate,
  Character,
  CommercialBreakConfig,
  EnvironmentLocation,
  EpisodeBeat,
  GenerationSettings,
  PropAsset,
  SceneBeat,
  Shot,
} from '@/lib/types';
import { starterAssetBaseUrl } from '@/lib/starter-template';

export const DEMO_SEED_ID = 'demo-director-night-circuit-v1';
export const DEMO_SHOW_TITLE = 'Night Circuit';

export type DemoCommercialDraft = {
  title: string;
  sponsorName: string;
  tagline: string;
  ctaUrl: string;
  durationSec: number;
  videoUrl: string;
  posterUrl?: string;
  source: 'url';
};

export type DemoShowDraft = {
  demoSeedId: string;
  title: string;
  type: 'film';
  format: 'show';
  logline: string;
  concept: string;
  synopsis: string;
  script: string;
  style: { description: string };
  generationSettings: GenerationSettings;
  characters: Character[];
  environments: EnvironmentLocation[];
  defaultEnvironmentId: string;
  props: PropAsset[];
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

export function buildDemoCommercial(baseUrl = starterAssetBaseUrl()): DemoCommercialDraft {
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

export function buildDemoShowTemplate(opts?: {
  commercialId?: string;
  baseUrl?: string;
}): DemoShowDraft {
  const baseUrl = opts?.baseUrl ?? starterAssetBaseUrl();
  const maraPlate = publicAsset(baseUrl, '/generated/1.jpg');
  const eliasPlate = publicAsset(baseUrl, '/generated/2.jpg');
  const alleyPlate = publicAsset(baseUrl, '/generated/3.jpg');
  const archivePlate = publicAsset(baseUrl, '/generated/4.jpg');
  const clip = publicAsset(baseUrl, '/generated/clip1.mp4');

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
      description: 'Basement archive of reel-to-reel decks, paper stacks, a single green banker lamp.',
      lighting: 'Tungsten pool, green glass shade, deep falloff',
      referenceImageUrl: archivePlate,
      consistencyLock: {
        modelSheet: 'Archive lock',
        doNotChange: 'banker lamp, reel decks, paper stacks',
        referenceUrls: [archivePlate],
        locked: true,
      },
    },
    {
      id: 'set-roof',
      name: 'Archive roof',
      placeType: 'exterior',
      description: 'Tar rooftop above the municipal archive, wet gravel, antenna mast, city windows answering in sequence.',
      lighting: 'Skyline spill, wet speculars, no fill',
      referenceImageUrl: alleyPlate,
    },
  ];

  const props: PropAsset[] = [
    {
      id: 'prop-radio',
      name: 'Brass field radio',
      description: 'Warm brass chassis, cracked speaker grille, still holding tomorrow’s carrier.',
      plateUrl: maraPlate,
      doNotChange: ['brass chassis', 'cracked grille'],
    },
    {
      id: 'prop-reel',
      name: 'Archive reel deck',
      description: 'Municipal reel-to-reel with a handwritten cue sheet taped to the lid.',
      plateUrl: archivePlate,
      doNotChange: ['cue sheet', 'reel hubs'],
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
      imageUrl: alleyPlate,
      videoUrl: clip,
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds. Mara Voss in a charcoal trench stands in a rain neon alley, finds a warm brass radio on wet brick. Sodium lamp, cyan spill, 35mm, no text, no extra people.',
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
      imageUrl: archivePlate,
      videoUrl: clip,
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds. Elias Quinn in round spectacles and olive cardigan threads a brass radio into a reel deck under a green banker lamp. Archive basement, no text.',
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
      environmentId: 'set-roof',
      imageUrl: maraPlate,
      videoUrl: clip,
      videoPromptOverride:
        'Cinematic sci-fi noir, 5 seconds. Mara Voss on a wet rooftop at night, charcoal trench, lifts a brass radio as apartment windows blink in sequence. Rain, skyline, no text.',
    },
    {
      id: 'shot-4',
      number: 4,
      sceneId: 'scene-4',
      episodeId: 'ep-2',
      duration: 5,
      camera: 'Handheld follow, corridor practicals',
      description:
        'Elias walks the archive stacks with a cue sheet. Every reel he passes is already spinning, labeled with tonight’s date.',
      emotion: 'contained panic',
      actingCues: 'Elias counts the reels under his breath',
      dialogue: 'ELIAS: These were blank at close.',
      soundCues: 'Many reel motors, paper flutter, distant rain',
      characterIds: ['cast-elias'],
      environmentId: 'set-archive',
      imageUrl: eliasPlate,
      videoUrl: clip,
    },
    {
      id: 'shot-5',
      number: 5,
      sceneId: 'scene-5',
      episodeId: 'ep-2',
      duration: 5,
      camera: 'Two-shot, rain through the alley mouth',
      description:
        'Mara meets Elias at the alley mouth. She holds the radio between them. The carrier drops, then returns in his voice.',
      emotion: 'uneasy alliance',
      actingCues: 'Mara watches his mouth, not the radio',
      dialogue: 'MARA: If that is you tomorrow, tell me where you hid the tape.',
      soundCues: 'Rain, radio hiss, a tram bell far off',
      characterIds: ['cast-mara', 'cast-elias'],
      environmentId: 'set-alley',
      imageUrl: alleyPlate,
      videoUrl: clip,
    },
    {
      id: 'shot-6',
      number: 6,
      sceneId: 'scene-6',
      episodeId: 'ep-2',
      duration: 5,
      camera: 'Slow push-in on the radio grille',
      description:
        'On the rooftop, the brass radio plays a third voice neither of them knows. The city windows go dark all at once.',
      emotion: 'cliffhanger stillness',
      actingCues: 'Mara and Elias freeze; only the rain moves',
      soundCues: 'Carrier lock, then a city-wide electrical drop',
      characterIds: ['cast-mara', 'cast-elias'],
      environmentId: 'set-roof',
      imageUrl: maraPlate,
      videoUrl: clip,
    },
  ];

  const scenes: SceneBeat[] = [
    { id: 'scene-1', number: 1, title: 'The warm radio', logline: 'A dead frequency arrives in the rain.', shotIds: ['shot-1'], episodeId: 'ep-1' },
    { id: 'scene-2', number: 2, title: 'Tomorrow’s tape', logline: 'The archive plays a voice that has not spoken yet.', shotIds: ['shot-2'], episodeId: 'ep-1' },
    { id: 'scene-3', number: 3, title: 'The city answers', logline: 'Windows blink a frequency only Mara can read.', shotIds: ['shot-3'], episodeId: 'ep-1' },
    { id: 'scene-4', number: 4, title: 'Blank reels', logline: 'The archive starts playing tonight before it happens.', shotIds: ['shot-4'], episodeId: 'ep-2' },
    { id: 'scene-5', number: 5, title: 'Alley compact', logline: 'Mara and Elias trade the radio and a warning.', shotIds: ['shot-5'], episodeId: 'ep-2' },
    { id: 'scene-6', number: 6, title: 'The third voice', logline: 'A stranger’s carrier kills the city lights.', shotIds: ['shot-6'], episodeId: 'ep-2' },
  ];

  const plates: AssetPlate[] = [
    { id: 'plate-mara', kind: 'cast', label: 'Mara Voss — cast lock', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-elias', kind: 'cast', label: 'Elias Quinn — cast lock', imageUrl: eliasPlate, characterId: 'cast-elias' },
    { id: 'plate-wardrobe', kind: 'wardrobe', label: 'Mara wardrobe state — rain trench', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-alley', kind: 'set', label: 'Rain alley — set plate', imageUrl: alleyPlate, environmentId: 'set-alley' },
    { id: 'plate-archive', kind: 'set', label: 'Municipal archive — set plate', imageUrl: archivePlate, environmentId: 'set-archive' },
    { id: 'plate-radio', kind: 'detail', label: 'Brass radio — detail sheet', imageUrl: maraPlate },
  ];

  const commercialId = opts?.commercialId || 'demo-sponsor';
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
    demoSeedId: DEMO_SEED_ID,
    title: DEMO_SHOW_TITLE,
    type: 'film',
    format: 'show',
    logline: 'A night detective and an archive clerk follow a radio that broadcasts tomorrow across two episodes.',
    concept:
      'Two-episode sci-fi noir sample. Episode 1 finds the warm radio. Episode 2 follows the carrier into the stacks, the alley, and a rooftop blackout. Character, Location, and Prop Banks are pre-locked. A mid-roll sponsor sits after scene 2.',
    synopsis:
      'Mara Voss works the rain circuit after midnight. A brass radio on the alley bricks is still warm. In the municipal archive, Elias Quinn threads it into a reel deck and hears Mara’s voice from tomorrow. In episode 2 the stacks start playing blank reels, the pair meet in the alley, and a third voice kills the city lights.',
    script:
      'EPISODE 1 — PILOT\nINT/EXT RAIN ALLEY — NIGHT\nMara finds the warm radio.\n\nINT MUNICIPAL ARCHIVE — NIGHT\nElias threads the radio. Tomorrow answers.\n\nEXT ARCHIVE ROOF — NIGHT\nThe city blinks a frequency.\n\nEPISODE 2 — AFTER THE CARRIER\nINT ARCHIVE STACKS — NIGHT\nBlank reels spin with tonight’s date.\n\nEXT RAIN ALLEY — NIGHT\nMara and Elias share the radio.\n\nEXT ARCHIVE ROOF — NIGHT\nA third voice. The windows go dark.',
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
      directorNotes: 'Keep Mara’s scar and trench. Keep Elias’s spectacles. Demo preview uses locked plates; live generations need a free account.',
    },
    characters,
    environments,
    defaultEnvironmentId: 'set-alley',
    props,
    episodes: [
      { id: 'ep-1', number: 1, title: 'Pilot — The Last Frequency', logline: 'A dead frequency comes back warm.', sceneIds: ['scene-1', 'scene-2', 'scene-3'] },
      { id: 'ep-2', number: 2, title: 'After the Carrier', logline: 'The archive starts playing tonight before it happens.', sceneIds: ['scene-4', 'scene-5', 'scene-6'] },
    ],
    scenes,
    shots,
    assetRig: { enabled: true, plates },
    commercialBreaks,
  };
}
