import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GET as healthGet } from '../app/api/health/route';
import { PLANS } from '../lib/plans';
import {
  CHARACTER_REFERENCE_SHEET_RULES,
  extractSideSpecificDetails,
} from '../lib/character-sheet-rules';
import { characterConsistencyBlock, lockCharacter } from '../lib/consistency-packs';
import { generateFramePrompt, generateVideoPrompt, generateCharacterRefPrompt } from '../lib/prompts';
import { injectCastMemoryIntoPrompt } from '../lib/character-memory';
import { buildTurnaroundSheetPrompt, buildSealedInvarianceBlock } from '../lib/turnaround-consistency';
import { buildSoloPlateExtractPrompt, buildIdentityCard } from '../lib/character-capture';
import { characterLockPromptBlock } from '../lib/editor/v2v-adapters';
import { characterLockSummary } from '../lib/editor/agent-targeter';
import { planGrok15References } from '../lib/reference-planner';
import type { Character, Project, Shot } from '../lib/types';

const CORE_ENV = ['MONGODB_URI', 'JWT_SECRET', 'XAI_API_KEY', 'BLOB_READ_WRITE_TOKEN'] as const;
const savedEnv: Record<string, string | undefined> = {};

function rememberEnv() {
  for (const key of CORE_ENV) savedEnv[key] = process.env[key];
}

function restoreEnv() {
  for (const key of CORE_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function assertSheetRules(text: string, label: string) {
  assert.match(text, /CHARACTER REFERENCE SHEET RULES:/, `${label} missing sheet-rules header`);
  assert.match(text, /Neutral face, lips closed/, `${label} missing neutral face / lips closed`);
  assert.match(text, /One large close-up of the face/, `${label} missing large face close-up`);
  assert.match(text, /Plain background/, `${label} missing plain background`);
  assert.match(text, /One sheet per look \(outfit, age, or style variant\)/, `${label} missing one sheet per look`);
  assert.match(text, /No emotion sheet/, `${label} missing no-emotion-sheet rule`);
  assert.match(text, /emotion goes in the shot text prompt instead/, `${label} missing emotion-in-shot-prompt rule`);
  assert.match(text, /Locked leads framed at medium shot or closer/, `${label} missing locked-lead framing`);
  assert.match(text, /Sheet quality and face size in frame matter more than the reference method/, `${label} missing 168-render finding`);
  assert.match(
    text,
    /Specify every asymmetric prop, accessory, and detail with its side/,
    `${label} missing side-specific detail rule`
  );
  assert.match(text, /earring on left ear/, `${label} missing earring-side example`);
  assert.match(text, /eye patch on right eye/, `${label} missing eye-patch-side example`);
  assert.match(text, /scar on left cheek/, `${label} missing scar-side example`);
  assert.match(text, /Most drift happens in details the sheet did not cover/, `${label} missing uncovered-detail drift finding`);
  assert.equal(text.includes(CHARACTER_REFERENCE_SHEET_RULES), true, `${label} missing canonical rules block`);
}

function assertSideDetails(text: string, label: string) {
  assert.match(text, /LOCKED SIDE DETAILS for "Mara Voss"/, `${label} missing side-detail restatement`);
  assert.match(text, /earring on left ear/, `${label} missing earring on left ear`);
  assert.match(text, /eye patch on right eye/, `${label} missing eye patch on right eye`);
  assert.match(text, /scar on left cheek/, `${label} missing scar on left cheek`);
  assert.match(text, /Restate these details and sides in this shot/, `${label} missing shot restatement instruction`);
}

const LOCKED_LEAD: Character = lockCharacter({
  id: 'c-mara',
  name: 'Mara Voss',
  role: 'Lead',
  description: 'Rain-black hair, cream coat',
  faceNotes: 'Sharp jaw, rain-black hair',
  wardrobe: 'Cream coat',
  referenceImageUrl: 'https://cdn.moviedirector.ai/mara.jpg',
});

const LOCKED_LEAD_WITH_SIDES: Character = lockCharacter({
  id: 'c-mara',
  name: 'Mara Voss',
  role: 'Lead',
  description: 'Rain-black hair, cream coat, scar on left cheek',
  faceNotes: 'Sharp jaw, rain-black hair, scar on left cheek, earring on left ear',
  wardrobe: 'Cream coat',
  signatureProp: 'eye patch on right eye',
  referenceImageUrl: 'https://cdn.moviedirector.ai/mara.jpg',
});

describe('health massOnboarding wording', () => {
  afterEach(() => {
    restoreEnv();
  });

  it('describes free signup as the $0 pre-rendered sample with 0 credits', async () => {
    rememberEnv();
    process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://health-wording-test';
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'health-wording-test-secret';
    process.env.XAI_API_KEY = process.env.XAI_API_KEY || 'health-wording-test-xai';
    process.env.BLOB_READ_WRITE_TOKEN = process.env.BLOB_READ_WRITE_TOKEN || 'health-wording-test-blob';

    assert.equal(PLANS.free.signupCredits, 0);

    const res = await healthGet();
    const body = (await res.json()) as { messages: { massOnboarding: string } };
    assert.equal(
      body.messages.massOnboarding,
      'Users can sign up, create projects, preview the $0 pre-rendered sample (free signups receive 0 credits), publish to feed.'
    );
    assert.equal(body.messages.massOnboarding.includes('free credits'), false);
    assert.equal(body.messages.massOnboarding.includes('generate (with free credits)'), false);
  });
});

describe('character-reference sheet rules reach lock and sheet prompts', () => {
  it('appends the sheet rules to the locked character consistency prompt', () => {
    const block = characterConsistencyBlock(LOCKED_LEAD);
    assert.match(block, /LOCKED CHARACTER "Mara Voss"/);
    assert.match(block, /Maintain exact likeness from reference/);
    assertSheetRules(block, 'characterConsistencyBlock');
  });

  it('injects the sheet rules into frame and video character-lock prompts', () => {
    const shot: Shot = {
      id: 's1',
      number: 1,
      description: 'Mara waits under the station clock',
      camera: 'Medium close-up',
      duration: 6,
      characterIds: ['c-mara'],
      emotion: 'guarded hope',
    };
    const project = {
      id: 'p1',
      title: 'Night Platform',
      type: 'film',
      logline: 'A lead waits.',
      berserker: false,
      characters: [LOCKED_LEAD],
      shots: [shot],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as Project;

    const frame = generateFramePrompt(project, shot);
    const video = generateVideoPrompt(project, shot);
    assert.match(frame, /CAST CONSISTENCY/);
    assert.match(video, /CAST CONSISTENCY/);
    assert.match(frame, /guarded hope/);
    assertSheetRules(frame, 'generateFramePrompt');
    assertSheetRules(video, 'generateVideoPrompt');
  });

  it('keeps existing unlocked character consistency wording without requiring a lock sheet', () => {
    const unlocked: Character = {
      id: 'c-extra',
      name: 'Jon Hale',
      role: 'Supporting',
      description: 'Denim jacket',
    };
    const block = characterConsistencyBlock(unlocked);
    assert.equal(block, 'Jon Hale (Supporting): Denim jacket');
  });

  it('reaches cast memory, sealed character lock, editor character lock, and sheet generation prompts', () => {
    const shot: Shot = {
      id: 's1',
      number: 1,
      description: 'Mara waits',
      camera: 'Medium shot',
      duration: 5,
      characterIds: ['c-mara'],
    };
    const project = {
      id: 'p1',
      title: 'Night Platform',
      type: 'film',
      logline: 'A lead waits.',
      characters: [LOCKED_LEAD],
      shots: [shot],
    } as Project;

    assertSheetRules(injectCastMemoryIntoPrompt(project, shot, 'Base prompt.'), 'cast memory');
    assertSheetRules(
      buildSealedInvarianceBlock({ name: 'Mara Voss', faceNotes: 'Sharp jaw' }),
      'sealed character lock'
    );
    assertSheetRules(
      characterLockPromptBlock([
        { id: 'c-mara', name: 'Mara Voss', wardrobe: 'cream coat', faceNotes: 'sharp jaw' },
      ]),
      'editor characterLockPromptBlock'
    );
    assertSheetRules(
      characterLockSummary([{ id: 'c-mara', name: 'Mara Voss', wardrobe: 'cream coat' }]),
      'editor characterLockSummary'
    );
    assertSheetRules(
      buildTurnaroundSheetPrompt({ name: 'Mara Voss', wardrobe: 'Cream coat' }),
      'turnaround sheet'
    );
    assertSheetRules(
      buildSoloPlateExtractPrompt({ name: 'Mara Voss', wardrobe: 'Cream coat' }),
      'solo plate'
    );
    assertSheetRules(buildIdentityCard({ name: 'Mara Voss', wardrobe: 'Cream coat' }), 'identity card');
    assertSheetRules(
      generateCharacterRefPrompt(project, LOCKED_LEAD),
      'generateCharacterRefPrompt'
    );

    const plan = planGrok15References({
      project,
      shot,
      prompt: 'Mara waits under the station clock',
    });
    assertSheetRules(plan.lockBlock, 'planGrok15References lockBlock');
  });
});

describe('locked character side-specific details reach each shot prompt', () => {
  it('extracts side-specific details from locked character fields', () => {
    assert.deepEqual(extractSideSpecificDetails(LOCKED_LEAD_WITH_SIDES).sort(), [
      'earring on left ear',
      'eye patch on right eye',
      'scar on left cheek',
    ]);
    const block = characterConsistencyBlock(LOCKED_LEAD_WITH_SIDES);
    assertSheetRules(block, 'characterConsistencyBlock with sides');
    assertSideDetails(block, 'characterConsistencyBlock with sides');
  });

  it('restates side-specific details on every locked-character shot prompt', () => {
    const shots: Shot[] = [
      {
        id: 's1',
        number: 1,
        description: 'Mara waits under the station clock',
        camera: 'Medium close-up',
        duration: 6,
        characterIds: ['c-mara'],
        emotion: 'guarded hope',
      },
      {
        id: 's2',
        number: 2,
        description: 'Mara turns toward the arriving train',
        camera: 'Medium shot',
        duration: 5,
        characterIds: ['c-mara'],
        emotion: 'alert',
      },
    ];
    const project = {
      id: 'p1',
      title: 'Night Platform',
      type: 'film',
      logline: 'A lead waits.',
      berserker: false,
      characters: [LOCKED_LEAD_WITH_SIDES],
      shots,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as Project;

    for (const shot of shots) {
      const frame = generateFramePrompt(project, shot);
      const video = generateVideoPrompt(project, shot);
      assertSheetRules(frame, `generateFramePrompt shot ${shot.number}`);
      assertSheetRules(video, `generateVideoPrompt shot ${shot.number}`);
      assertSideDetails(frame, `generateFramePrompt shot ${shot.number}`);
      assertSideDetails(video, `generateVideoPrompt shot ${shot.number}`);
    }
  });

  it('does not invent side details for a locked character whose sheet never named a side', () => {
    const shot: Shot = {
      id: 's1',
      number: 1,
      description: 'Mara waits',
      camera: 'Medium shot',
      duration: 5,
      characterIds: ['c-mara'],
    };
    const project = {
      id: 'p1',
      title: 'Night Platform',
      type: 'film',
      logline: 'A lead waits.',
      characters: [LOCKED_LEAD],
      shots: [shot],
    } as Project;
    const frame = generateFramePrompt(project, shot);
    assert.equal(frame.includes('LOCKED SIDE DETAILS for "Mara Voss"'), false);
  });
});
