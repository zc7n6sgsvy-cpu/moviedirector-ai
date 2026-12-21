import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '@/models/User';
import Project from '@/models/Project';
import Commercial from '@/models/Commercial';
import CharacterBank from '@/models/CharacterBank';
import LocationBank from '@/models/LocationBank';
import PropBank from '@/models/PropBank';
import { getJwtSecret } from '@/lib/auth';
import { recordAuthorshipEvents } from '@/lib/authorship-record';
import type {
  AssetPlate,
  Character,
  CommercialBreakConfig,
  EnvironmentLocation,
  EpisodeBeat,
  PropAsset,
  SceneBeat,
  Shot,
} from '@/lib/types';

export const DEMO_DIRECTOR_USERNAME = 'demo_director';
export const DEMO_TEMPLATE_ID = 'demo-director-preview';
export const DEMO_TOKEN_TTL = '4h';
export const DEMO_RATE_LIMIT = 12;
export const DEMO_RATE_WINDOW_MS = 15 * 60 * 1000;

export const DEMO_PREVIEW_ONLY = {
  error: 'Demo Director can explore the full Studio. Create a free account to run live generations.',
  code: 'DEMO_PREVIEW_ONLY' as const,
  nextStep: 'signup' as const,
};

export function isReservedUsername(username: string): boolean {
  return username.trim().toLowerCase() === DEMO_DIRECTOR_USERNAME;
}

export function demoHttpsAsset(path: string): string {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.replace(/\/$/, '')}` : '',
    'https://moviedirector-psi.vercel.app',
  ];
  for (const raw of candidates) {
    const base = (raw || '').replace(/\/$/, '');
    if (base.startsWith('https://')) return `${base}${path.startsWith('/') ? path : `/${path}`}`;
  }
  return `https://moviedirector-psi.vercel.app${path.startsWith('/') ? path : `/${path}`}`;
}

export function signDemoDirectorToken(userId: string, username: string): string {
  return jwt.sign(
    { userId, username, isDemo: true },
    getJwtSecret(),
    { expiresIn: DEMO_TOKEN_TTL, algorithm: 'HS256' }
  );
}

async function unusablePasswordHash(): Promise<string> {
  return bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
}

export async function ensureDemoDirectorAccount() {
  let user = await User.findOne({ username: DEMO_DIRECTOR_USERNAME });
  if (user && !user.isDemo) {
    throw new Error('DEMO_ACCOUNT_CONFLICT');
  }

  if (!user) {
    try {
      user = await User.create({
        username: DEMO_DIRECTOR_USERNAME,
        passwordHash: await unusablePasswordHash(),
        isDemo: true,
        displayName: 'Demo Director',
        studioName: 'Demo Director Studio',
        bio: 'A preview studio for visiting directors. Create a free account to save your own productions.',
        plan: 'free',
        planStatus: 'active',
        creditBalance: 0,
        trialTokensRemaining: 0,
        trialTokensGranted: 0,
        trialTokensUsed: 0,
        trialStillsRemaining: 0,
        trialStillsGranted: 0,
        trialStillsUsed: 0,
        firstCutStatus: 'skipped',
        firstCutFreeImagesRemaining: 0,
        firstCutFreeVideosRemaining: 0,
        hasUsedTrial: true,
        onboardingStep: 'studio',
        partnerRosterPublic: false,
      });
    } catch (err) {
      const duplicate = typeof err === 'object' && err && 'code' in err && (err as { code?: number }).code === 11000;
      if (!duplicate) throw err;
      user = await User.findOne({ username: DEMO_DIRECTOR_USERNAME });
    }
  }

  if (!user || !user.isDemo) {
    throw new Error('DEMO_ACCOUNT_CONFLICT');
  }

  await User.updateOne(
    { _id: user._id, isDemo: true },
    {
      $set: {
        creditBalance: 0,
        trialTokensRemaining: 0,
        trialStillsRemaining: 0,
        firstCutFreeImagesRemaining: 0,
        firstCutFreeVideosRemaining: 0,
        hasUsedTrial: true,
        plan: 'free',
        planStatus: 'active',
      },
    }
  );

  return user;
}

function demoShowDraft(commercialId: string) {
  const maraPlate = demoHttpsAsset('/generated/1.jpg');
  const eliasPlate = demoHttpsAsset('/generated/2.jpg');
  const alleyPlate = demoHttpsAsset('/generated/3.jpg');
  const archivePlate = demoHttpsAsset('/generated/4.jpg');
  const radioPlate = demoHttpsAsset('/generated/alex-ref.jpg');
  const clip = demoHttpsAsset('/generated/clip1.mp4');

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
    {
      id: 'set-harbor',
      name: 'Harbor relay',
      placeType: 'exterior',
      description: 'Fogged harbor mast with a rusted dish, sodium floods, black water under the pier.',
      lighting: 'Hard sodium floods, fog bloom, wet steel',
      referenceImageUrl: alleyPlate,
    },
  ];

  const props: PropAsset[] = [
    {
      id: 'prop-radio',
      name: 'Brass radio',
      description: 'Warm brass field radio with a cracked speaker grille and a frequency wheel stuck past 98.',
      plateUrl: radioPlate,
    },
    {
      id: 'prop-reel',
      name: 'Archive reel deck',
      description: 'Municipal reel-to-reel with a green tally lamp and a tape labeled LAST FREQUENCY.',
      plateUrl: archivePlate,
    },
    {
      id: 'prop-ledger',
      name: 'Frequency ledger',
      description: 'Cloth-bound ledger of decommissioned civic frequencies, rain-warped at the corners.',
      plateUrl: eliasPlate,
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
      soundCues: 'Rain, distant siren, a dead carrier hiss',
      characterIds: ['cast-mara'],
      environmentId: 'set-alley',
      imageUrl: alleyPlate,
      videoUrl: clip,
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
      imageUrl: maraPlate,
      videoUrl: clip,
    },
    {
      id: 'shot-4',
      number: 4,
      sceneId: 'scene-4',
      episodeId: 'ep-2',
      duration: 5,
      camera: 'Slow push through fog, harbor floods',
      description:
        'Episode 2 opens on the harbor relay. Mara walks the wet pier with the brass radio while the dish turns toward the city.',
      emotion: 'pursuit',
      actingCues: 'Mara keeps the radio low, eyes on the mast',
      soundCues: 'Foghorn, water slap, a second carrier answering',
      characterIds: ['cast-mara'],
      environmentId: 'set-harbor',
      imageUrl: alleyPlate,
      videoUrl: clip,
    },
    {
      id: 'shot-5',
      number: 5,
      sceneId: 'scene-5',
      episodeId: 'ep-2',
      duration: 5,
      camera: 'Close two-shot under the banker lamp',
      description:
        'Elias opens the frequency ledger and shows Mara the missing page. The harbor relay was never decommissioned — it was hidden.',
      emotion: 'revelation',
      actingCues: 'Elias taps the torn binding; Mara does not blink',
      dialogue: 'ELIAS: They left the mast live.',
      soundCues: 'Paper, lamp buzz, distant foghorn',
      characterIds: ['cast-mara', 'cast-elias'],
      environmentId: 'set-archive',
      imageUrl: eliasPlate,
      videoUrl: clip,
    },
  ];

  const scenes: SceneBeat[] = [
    { id: 'scene-1', number: 1, title: 'The warm radio', logline: 'A dead frequency arrives in the rain.', shotIds: ['shot-1'], episodeId: 'ep-1' },
    { id: 'scene-2', number: 2, title: 'Tomorrow’s tape', logline: 'The archive plays a voice that has not spoken yet.', shotIds: ['shot-2'], episodeId: 'ep-1' },
    { id: 'scene-3', number: 3, title: 'The city answers', logline: 'Windows blink a frequency only Mara can read.', shotIds: ['shot-3'], episodeId: 'ep-1' },
    { id: 'scene-4', number: 4, title: 'Harbor relay', logline: 'The second carrier answers from the water.', shotIds: ['shot-4'], episodeId: 'ep-2' },
    { id: 'scene-5', number: 5, title: 'The missing page', logline: 'The ledger proves the mast was never dark.', shotIds: ['shot-5'], episodeId: 'ep-2' },
  ];

  const episodes: EpisodeBeat[] = [
    { id: 'ep-1', number: 1, title: 'Pilot — The Last Frequency', logline: 'A dead frequency comes back warm.', sceneIds: ['scene-1', 'scene-2', 'scene-3'] },
    { id: 'ep-2', number: 2, title: 'The Second Carrier', logline: 'The harbor mast was never decommissioned.', sceneIds: ['scene-4', 'scene-5'] },
  ];

  const plates: AssetPlate[] = [
    { id: 'plate-mara', kind: 'cast', label: 'Mara Voss — cast lock', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-elias', kind: 'cast', label: 'Elias Quinn — cast lock', imageUrl: eliasPlate, characterId: 'cast-elias' },
    { id: 'plate-wardrobe', kind: 'wardrobe', label: 'Mara wardrobe state — rain trench', imageUrl: maraPlate, characterId: 'cast-mara' },
    { id: 'plate-alley', kind: 'set', label: 'Rain alley — set plate', imageUrl: alleyPlate, environmentId: 'set-alley' },
    { id: 'plate-archive', kind: 'set', label: 'Municipal archive — set plate', imageUrl: archivePlate, environmentId: 'set-archive' },
    { id: 'plate-radio', kind: 'detail', label: 'Brass radio — detail sheet', imageUrl: radioPlate },
  ];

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
    title: 'The Last Frequency',
    type: 'film' as const,
    format: 'show' as const,
    logline: 'A night detective finds a radio that broadcasts tomorrow — and a city that answers in windows.',
    concept:
      'Two-episode sci-fi noir preview. Continuity Lock slots, Character/Location/Prop Banks, Episode 1 and Episode 2, and a mid-roll sponsor are already on the slate.',
    synopsis:
      'Mara Voss works the rain circuit after midnight. A brass radio on the alley bricks is still warm. In the municipal archive, Elias Quinn threads it into a reel deck and hears Mara’s voice from tomorrow. In Episode 2 the harbor relay answers, and the ledger proves the mast was never dark.',
    script:
      'EPISODE 1 — THE LAST FREQUENCY\nINT. RAIN ALLEY — NIGHT\nMara finds the warm radio.\nINT. MUNICIPAL ARCHIVE — NIGHT\nElias threads tomorrow’s tape.\nEXT. ARCHIVE ROOF — NIGHT\nThe city blinks the frequency.\n\nEPISODE 2 — THE SECOND CARRIER\nEXT. HARBOR RELAY — NIGHT\nThe dish turns toward the city.\nINT. MUNICIPAL ARCHIVE — NIGHT\nThe missing ledger page.',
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
      directorNotes: 'Keep Mara’s scar and trench. Keep Elias’s spectacles. Preview playback uses the locked plates.',
    },
    characters,
    environments,
    defaultEnvironmentId: 'set-alley',
    props,
    episodes,
    scenes,
    shots,
    assetRig: { enabled: true, plates },
    commercialBreaks,
    banks: {
      characters: [
        {
          name: 'Mara Voss',
          role: 'Lead',
          description: characters[0].description,
          plates: [{ role: 'front_neutral', imageUrl: maraPlate, label: 'Mara lock' }],
          wardrobeStates: [{ episodeId: 'ep-1', label: 'Rain trench', notes: characters[0].wardrobe, imageUrl: maraPlate }],
          doNotChange: ['scar', 'close-cropped hair', 'charcoal trench'],
          sourcePackId: 'demo-cast-mara',
        },
        {
          name: 'Elias Quinn',
          role: 'Archive clerk',
          description: characters[1].description,
          plates: [{ role: 'front_neutral', imageUrl: eliasPlate, label: 'Elias lock' }],
          wardrobeStates: [{ episodeId: 'ep-1', label: 'Archive cardigan', notes: characters[1].wardrobe, imageUrl: eliasPlate }],
          doNotChange: ['round spectacles', 'olive cardigan', 'ink stain'],
          sourcePackId: 'demo-cast-elias',
        },
      ],
      locations: [
        {
          name: 'Rain alley',
          placeType: 'exterior',
          description: environments[0].description,
          establishingUrl: alleyPlate,
          lighting: environments[0].lighting,
          timeOfDay: 'night',
          doNotChange: ['neon', 'wet brick', 'sodium lamp'],
          sourcePackId: 'demo-set-alley',
        },
        {
          name: 'Municipal archive',
          placeType: 'interior',
          description: environments[1].description,
          establishingUrl: archivePlate,
          lighting: environments[1].lighting,
          timeOfDay: 'night',
          doNotChange: ['banker lamp', 'reel decks', 'paper stacks'],
          sourcePackId: 'demo-set-archive',
        },
        {
          name: 'Harbor relay',
          placeType: 'exterior',
          description: environments[2].description,
          establishingUrl: alleyPlate,
          lighting: environments[2].lighting,
          timeOfDay: 'night',
          doNotChange: ['fog', 'sodium floods', 'rusted dish'],
          sourcePackId: 'demo-set-harbor',
        },
      ],
      props: [
        {
          name: 'Brass radio',
          description: props[0].description,
          plateUrl: radioPlate,
          doNotChange: ['brass body', 'cracked grille'],
          sourcePackId: 'demo-prop-radio',
        },
        {
          name: 'Archive reel deck',
          description: props[1].description,
          plateUrl: archivePlate,
          doNotChange: ['green tally', 'LAST FREQUENCY label'],
          sourcePackId: 'demo-prop-reel',
        },
        {
          name: 'Frequency ledger',
          description: props[2].description,
          plateUrl: eliasPlate,
          doNotChange: ['cloth binding', 'missing page'],
          sourcePackId: 'demo-prop-ledger',
        },
      ],
    },
  };
}

async function seedDemoBanks(userId: string) {
  const draft = demoShowDraft('pending');
  for (const row of draft.banks.characters) {
    const exists = await CharacterBank.findOne({ userId, sourcePackId: row.sourcePackId });
    if (!exists) await CharacterBank.create({ ...row, userId });
  }
  for (const row of draft.banks.locations) {
    const exists = await LocationBank.findOne({ userId, sourcePackId: row.sourcePackId });
    if (!exists) await LocationBank.create({ ...row, userId });
  }
  for (const row of draft.banks.props) {
    const exists = await PropBank.findOne({ userId, sourcePackId: row.sourcePackId });
    if (!exists) await PropBank.create({ ...row, userId });
  }
  await User.updateOne({ _id: userId, isDemo: true }, { $set: { banksImportedAt: new Date() } });
}

export async function seedDemoDirectorStudio(userId: string, username: string) {
  await seedDemoBanks(userId);

  let commercial = await Commercial.findOne({ userId, title: 'Harbor Nightline — 8s sting' });
  if (!commercial) {
    commercial = await Commercial.create({
      userId,
      title: 'Harbor Nightline — 8s sting',
      sponsorName: 'Harbor Tea',
      tagline: 'Stay awake for the last frequency.',
      ctaUrl: 'https://moviedirector.ai',
      durationSec: 8,
      videoUrl: demoHttpsAsset('/generated/clip1.mp4'),
      posterUrl: demoHttpsAsset('/generated/1.jpg'),
      source: 'url',
    });
  }

  let project = await Project.findOne({ userId, starterTemplateId: DEMO_TEMPLATE_ID });
  if (!project) {
    const draft = demoShowDraft(commercial._id.toString());
    project = await Project.create({
      userId: new mongoose.Types.ObjectId(userId),
      title: draft.title,
      type: draft.type,
      format: draft.format,
      logline: draft.logline,
      concept: draft.concept,
      synopsis: draft.synopsis,
      script: draft.script,
      style: draft.style,
      generationSettings: draft.generationSettings,
      characters: draft.characters,
      environments: draft.environments,
      defaultEnvironmentId: draft.defaultEnvironmentId,
      props: draft.props,
      episodes: draft.episodes,
      scenes: draft.scenes,
      shots: draft.shots,
      assetRig: draft.assetRig,
      commercialBreaks: draft.commercialBreaks,
      starterTemplateId: DEMO_TEMPLATE_ID,
    });

    commercial.projectId = project._id;
    await commercial.save();

    await recordAuthorshipEvents(
      project._id.toString(),
      { userId, username },
      [
        {
          type: 'project_created',
          summary: 'Demo Director preview studio opened',
          payload: { templateId: DEMO_TEMPLATE_ID, format: 'show' },
        },
        {
          type: 'commercial_break_attached',
          summary: 'Sponsor midroll attached',
          payload: { commercialId: commercial._id.toString(), slot: 'midroll', afterShotId: 'shot-2' },
        },
      ]
    );
  }

  return { project, commercialId: commercial._id.toString() };
}

export async function demoPaidGenerationBlock(userId: string) {
  const user = await User.findById(userId).select('isDemo');
  if (user?.isDemo) return DEMO_PREVIEW_ONLY;
  return null;
}
