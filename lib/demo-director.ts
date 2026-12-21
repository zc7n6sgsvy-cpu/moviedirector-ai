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
import { starterAssetBaseUrl } from '@/lib/starter-template';
import {
  DEMO_SEED_ID,
  DEMO_SHOW_TITLE,
  buildDemoCommercial,
  buildDemoShowTemplate,
} from '@/lib/demo-show';

export const DEMO_USERNAME = 'demo_director';
export const DEMO_TOKEN_TTL = '4h';
export const DEMO_RATE_LIMIT = 10;
export const DEMO_RATE_WINDOW_MS = 15 * 60 * 1000;

export const DEMO_GENERATION_ERROR =
  'Demo Director can explore the full studio. Create a free account to run live image and video generations.';
export const DEMO_ACCOUNT_ERROR =
  'Demo Director is a preview session. Create a free account to save your own studio.';

export function isReservedDemoUsername(username: string): boolean {
  return username.trim().toLowerCase() === DEMO_USERNAME;
}

export function isDemoAccount(user: { isDemo?: boolean; username?: string } | null | undefined): boolean {
  if (!user) return false;
  return Boolean(user.isDemo) || isReservedDemoUsername(user.username || '');
}

function unusablePasswordHash(): Promise<string> {
  return bcrypt.hash(crypto.randomBytes(48).toString('base64url'), 10);
}

export async function ensureDemoDirectorAccount() {
  let user = await User.findOne({ username: DEMO_USERNAME });
  if (!user) {
    try {
      user = await User.create({
        username: DEMO_USERNAME,
        passwordHash: await unusablePasswordHash(),
        displayName: 'Demo Director',
        studioName: 'Demo Director Studio',
        bio: 'Preview studio for visiting directors. Create a free account to keep your own productions.',
        isDemo: true,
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
        onboardingStep: 'complete',
      });
    } catch (err) {
      const code = (err as { code?: number }).code;
      if (code !== 11000) throw err;
      user = await User.findOne({ username: DEMO_USERNAME });
    }
  }

  if (!user) {
    throw new Error('Could not open the demo studio');
  }
  if (!user.isDemo) {
    throw new Error('Demo studio is unavailable');
  }

  if (
    (user.creditBalance ?? 0) !== 0 ||
    (user.trialTokensRemaining ?? 0) !== 0 ||
    (user.trialStillsRemaining ?? 0) !== 0 ||
    (user.firstCutFreeImagesRemaining ?? 0) !== 0 ||
    (user.firstCutFreeVideosRemaining ?? 0) !== 0
  ) {
    user.creditBalance = 0;
    user.trialTokensRemaining = 0;
    user.trialStillsRemaining = 0;
    user.firstCutFreeImagesRemaining = 0;
    user.firstCutFreeVideosRemaining = 0;
    await user.save();
  }

  return user;
}

async function seedDemoBanks(userId: string, baseUrl: string) {
  const plates = {
    mara: baseUrl ? `${baseUrl.replace(/\/$/, '')}/generated/1.jpg` : '/generated/1.jpg',
    elias: baseUrl ? `${baseUrl.replace(/\/$/, '')}/generated/2.jpg` : '/generated/2.jpg',
    alley: baseUrl ? `${baseUrl.replace(/\/$/, '')}/generated/3.jpg` : '/generated/3.jpg',
    archive: baseUrl ? `${baseUrl.replace(/\/$/, '')}/generated/4.jpg` : '/generated/4.jpg',
  };

  const owner = new mongoose.Types.ObjectId(userId);

  await CharacterBank.updateOne(
    { userId: owner, sourcePackId: 'demo-mara' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Mara Voss',
        role: 'Lead',
        description:
          'Night-frequency detective, late 30s, rain-dark coat, close-cropped black hair, a thin scar through the left brow.',
        plates: [{ role: 'front_neutral', imageUrl: plates.mara, label: 'Mara Voss lock' }],
        wardrobeStates: [{ label: 'Rain trench', notes: 'Charcoal trench, brass radio at the belt', imageUrl: plates.mara }],
        doNotChange: ['scar', 'hair', 'trench', 'brass radio'],
        sourcePackId: 'demo-mara',
      },
    },
    { upsert: true }
  );

  await CharacterBank.updateOne(
    { userId: owner, sourcePackId: 'demo-elias' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Elias Quinn',
        role: 'Archive clerk',
        description: 'Analog archive clerk, 50s, ink-stained fingers, round spectacles, olive cardigan.',
        plates: [{ role: 'front_neutral', imageUrl: plates.elias, label: 'Elias Quinn lock' }],
        wardrobeStates: [{ label: 'Archive cardigan', notes: 'Olive cardigan, round spectacles', imageUrl: plates.elias }],
        doNotChange: ['spectacles', 'cardigan', 'ink stain'],
        sourcePackId: 'demo-elias',
      },
    },
    { upsert: true }
  );

  await LocationBank.updateOne(
    { userId: owner, sourcePackId: 'demo-alley' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Rain alley',
        placeType: 'exterior',
        description: 'Narrow neon alley after midnight, wet brick, one sodium lamp, steam from a grate.',
        establishingUrl: plates.alley,
        lighting: 'Sodium practicals, cyan neon spill, rain speculars',
        timeOfDay: 'night',
        doNotChange: ['neon', 'wet brick', 'sodium lamp'],
        sourcePackId: 'demo-alley',
      },
    },
    { upsert: true }
  );

  await LocationBank.updateOne(
    { userId: owner, sourcePackId: 'demo-archive' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Municipal archive',
        placeType: 'interior',
        description: 'Basement archive of reel-to-reel decks, paper stacks, a single green banker lamp.',
        establishingUrl: plates.archive,
        lighting: 'Tungsten pool, green glass shade, deep falloff',
        timeOfDay: 'night',
        doNotChange: ['banker lamp', 'reel decks', 'paper stacks'],
        sourcePackId: 'demo-archive',
      },
    },
    { upsert: true }
  );

  await LocationBank.updateOne(
    { userId: owner, sourcePackId: 'demo-roof' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Archive roof',
        placeType: 'exterior',
        description: 'Tar rooftop above the municipal archive, wet gravel, antenna mast, city windows.',
        establishingUrl: plates.alley,
        lighting: 'Skyline spill, wet speculars, no fill',
        timeOfDay: 'night',
        doNotChange: ['antenna mast', 'wet gravel'],
        sourcePackId: 'demo-roof',
      },
    },
    { upsert: true }
  );

  await PropBank.updateOne(
    { userId: owner, sourcePackId: 'demo-radio' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Brass field radio',
        description: 'Warm brass chassis, cracked speaker grille, still holding tomorrow’s carrier.',
        plateUrl: plates.mara,
        doNotChange: ['brass chassis', 'cracked grille'],
        sourcePackId: 'demo-radio',
      },
    },
    { upsert: true }
  );

  await PropBank.updateOne(
    { userId: owner, sourcePackId: 'demo-reel' },
    {
      $setOnInsert: {
        userId: owner,
        name: 'Archive reel deck',
        description: 'Municipal reel-to-reel with a handwritten cue sheet taped to the lid.',
        plateUrl: plates.archive,
        doNotChange: ['cue sheet', 'reel hubs'],
        sourcePackId: 'demo-reel',
      },
    },
    { upsert: true }
  );
}

export async function seedDemoStudio(user: { _id: mongoose.Types.ObjectId; username: string }) {
  const userId = user._id.toString();
  const baseUrl = starterAssetBaseUrl();
  await seedDemoBanks(userId, baseUrl);

  const existing = await Project.findOne({ userId: user._id, demoSeedId: DEMO_SEED_ID });
  if (existing) {
    return { project: existing, created: false };
  }

  const commercialDraft = buildDemoCommercial(baseUrl);
  let commercial = await Commercial.findOne({ userId: user._id, title: commercialDraft.title });
  if (!commercial) {
    commercial = await Commercial.create({
      userId: user._id,
      ...commercialDraft,
    });
  }

  const draft = buildDemoShowTemplate({
    commercialId: commercial._id.toString(),
    baseUrl,
  });

  const project = await Project.create({
    userId: user._id,
    title: draft.title,
    type: draft.type,
    format: draft.format,
    logline: draft.logline,
    concept: draft.concept,
    synopsis: draft.synopsis,
    script: draft.script,
    style: draft.style,
    generationSettings: draft.generationSettings as unknown as Record<string, unknown>,
    characters: draft.characters,
    environments: draft.environments,
    defaultEnvironmentId: draft.defaultEnvironmentId,
    props: draft.props,
    episodes: draft.episodes,
    scenes: draft.scenes,
    shots: draft.shots,
    assetRig: draft.assetRig as unknown as Record<string, unknown>,
    commercialBreaks: draft.commercialBreaks,
    demoSeedId: DEMO_SEED_ID,
  });

  commercial.projectId = project._id;
  await commercial.save();

  await recordAuthorshipEvents(
    project._id.toString(),
    { userId, username: user.username },
    [
      {
        type: 'project_created',
        summary: 'Demo Director studio opened with the Night Circuit sample show',
        payload: { demoSeedId: DEMO_SEED_ID, format: 'show' },
      },
      {
        type: 'commercial_break_attached',
        summary: 'Sponsor midroll attached',
        payload: {
          commercialId: commercial._id.toString(),
          slot: 'midroll',
          afterShotId: 'shot-2',
        },
      },
    ]
  );

  return { project, created: true };
}

export function signDemoToken(user: { _id: mongoose.Types.ObjectId; username: string }, secret = getJwtSecret()) {
  return jwt.sign(
    { userId: user._id.toString(), username: user.username, isDemo: true },
    secret,
    { expiresIn: DEMO_TOKEN_TTL, algorithm: 'HS256' }
  );
}

export async function openDemoDirectorSession() {
  const user = await ensureDemoDirectorAccount();
  await seedDemoStudio(user);
  const token = signDemoToken(user);
  return {
    token,
    user: {
      id: user._id.toString(),
      username: user.username,
      isDemo: true as const,
    },
    expiresIn: DEMO_TOKEN_TTL,
  };
}

export { DEMO_SEED_ID, DEMO_SHOW_TITLE };
