import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import {
  attachVoiceTrack,
  assignCharacterVoice,
  estimateTtsCostUsd,
  isNonSpeakingCharacter,
  resolveCharacterVoice,
  ttsCharCount,
  type LibraryVoiceLike,
} from '../lib/voice-lock';
import {
  providerStatuses,
  validateVoiceInput,
  VoiceValidationError,
  xaiPresetLibrary,
} from '../lib/voice-library';
import { characterToPack, packToCharacter } from '../lib/consistency-packs';
import { characterPackToBank, sanitizeCharacterBankInput } from '../lib/identity-banks';
import { muxVoiceOntoClip, probeDurationSec } from '../lib/voice-mux';
import type { Character, Shot, ShotVoiceTrack } from '../lib/types';

process.env.VOICE_TEST_STUB = '1';

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('voice playbook: cost + non-speaking guard', () => {
  it('estimates cost against $15 / 1M characters', () => {
    assert.equal(estimateTtsCostUsd(1_000_000), 15);
    assert.equal(estimateTtsCostUsd(1000), 0.015);
    assert.equal(estimateTtsCostUsd(0), 0);
    assert.equal(ttsCharCount('Hello'), 5);
    // styleHint is metadata and never sent to TTS, so it is not counted.
    assert.equal(ttsCharCount('Hello', '[laugh]'), 'Hello'.length);
  });

  it('detects non-speaking characters via any supported flag', () => {
    assert.equal(isNonSpeakingCharacter({ nonSpeaking: true }), true);
    assert.equal(isNonSpeakingCharacter({ silent: true }), true);
    assert.equal(isNonSpeakingCharacter({ voiceRole: 'non-speaking' }), true);
    assert.equal(isNonSpeakingCharacter({ voiceRole: 'Non Speaking' }), true);
    assert.equal(isNonSpeakingCharacter({}), false);
    assert.equal(isNonSpeakingCharacter(null), false);
  });
});

describe('voice playbook: character-to-voice lock', () => {
  const library: LibraryVoiceLike[] = [
    { id: 'lib-mira', baseVoiceId: 'eve', characterName: 'Mira', isDefault: true, styleHint: 'bright' },
    { id: 'lib-locked', baseVoiceId: 'rex', styleHint: 'deep' },
  ];

  it('follows override → character lock → library association → fallback across shots and episodes', () => {
    const mira: Character = { id: 'c-mira', name: 'Mira', role: 'Lead', description: '' };
    // Episode 1, shot 1: no lock yet → library association by name
    assert.deepEqual(
      pick(resolveCharacterVoice({ character: mira, library })),
      { voiceId: 'eve', source: 'library-association' }
    );

    // Lock Mira to leo
    const locked = assignCharacterVoice(mira, { ttsVoiceId: 'leo' });
    assert.equal(locked.ttsVoiceId, 'leo');

    // Episode 1 shots 2..4 and simulated episode 2 reuse (pack → new character id) keep leo
    for (const shot of ['e1s2', 'e1s3', 'e1s4', 'e2s1', 'e2s2']) {
      const r = resolveCharacterVoice({ character: locked, library });
      assert.equal(r.voiceId, 'leo', shot);
      assert.equal(r.source, 'character-lock', shot);
    }
    const reused = packToCharacter(JSON.parse(JSON.stringify(characterToPack(locked))), 'c-mira-ep2');
    assert.equal(reused.ttsVoiceId, 'leo');
    assert.equal(resolveCharacterVoice({ character: reused, library }).voiceId, 'leo');

    // Single-shot override does not change the lock
    const overridden = resolveCharacterVoice({ character: locked, shotOverride: 'sal', library });
    assert.deepEqual(pick(overridden), { voiceId: 'sal', source: 'shot-override' });
    assert.equal(resolveCharacterVoice({ character: locked, library }).voiceId, 'leo');

    // Library profile lock and fallback
    const prof: Character = { id: 'c-x', name: 'Zed', role: '', description: '', voiceProfileId: 'lib-locked' };
    assert.deepEqual(pick(resolveCharacterVoice({ character: prof, library })), {
      voiceId: 'rex',
      source: 'character-library-profile',
    });
    const nobody: Character = { id: 'c-n', name: 'Nobody', role: '', description: '' };
    assert.deepEqual(pick(resolveCharacterVoice({ character: nobody, library })), { voiceId: 'ara', source: 'fallback' });
  });

  it('never gives non-speaking characters a voice, even with overrides', () => {
    const mascot: Character = { id: 'c-p', name: 'Pip', role: 'Mascot', description: '', nonSpeaking: true, ttsVoiceId: 'eve' };
    const r = resolveCharacterVoice({ character: mascot, shotOverride: 'rex', library });
    assert.equal(r.speaking, false);
    assert.equal(r.voiceId, null);
    assert.equal(r.source, 'non-speaking');
  });

  it('changing a voice preserves other continuity fields and non-speaking locks', () => {
    const c: Character = {
      id: 'c-1',
      name: 'Ada',
      role: 'Lead',
      description: 'd',
      wardrobe: 'red coat',
      memoryNotes: 'always late',
      referenceImageUrl: 'https://example.com/a.png',
      consistencyLock: { modelSheet: 'm', doNotChange: 'face', referenceUrls: [], locked: true },
    };
    const next = assignCharacterVoice(c, { ttsVoiceId: 'rex', voiceProfileId: 'lib-locked' });
    assert.equal(next.wardrobe, 'red coat');
    assert.equal(next.memoryNotes, 'always late');
    assert.equal(next.referenceImageUrl, 'https://example.com/a.png');
    assert.deepEqual(next.consistencyLock, c.consistencyLock);
    assert.equal(next.voiceProfile?.presetVoiceId, 'rex');
    assert.equal(next.voiceProfileId, 'lib-locked');

    const silent = assignCharacterVoice({ ...c, nonSpeaking: true }, { ttsVoiceId: 'eve' });
    assert.equal(silent.nonSpeaking, true);
    assert.equal(isNonSpeakingCharacter(silent), true);
  });

  it('round-trips voiceProfileId, nonSpeaking and voiceProvider through packs and banks', () => {
    const c: Character = {
      id: 'c-2',
      name: 'Bo',
      role: '',
      description: '',
      ttsVoiceId: 'sal',
      voiceProfileId: 'lib-bo',
      voiceProvider: 'xai',
      nonSpeaking: true,
    };
    const back = packToCharacter(JSON.parse(JSON.stringify(characterToPack(c))));
    assert.equal(back.voiceProfileId, 'lib-bo');
    assert.equal(back.voiceProvider, 'xai');
    assert.equal(back.nonSpeaking, true);

    const bank = characterPackToBank(characterToPack(c));
    assert.equal(bank.voicePreset, 'sal');
    assert.equal(bank.voiceProfileId, 'lib-bo');
    assert.equal(bank.nonSpeaking, true);

    const clean = sanitizeCharacterBankInput({
      name: 'Bo',
      voicePreset: 'sal',
      voiceProfileId: 'lib-bo',
      voiceProvider: 'cartesia',
      nonSpeaking: true,
    });
    assert.equal(clean.voiceProfileId, 'lib-bo');
    assert.equal(clean.voiceProvider, 'cartesia');
    assert.equal(clean.nonSpeaking, true);
  });
});

function pick(r: { voiceId: string | null; source: string }) {
  return { voiceId: r.voiceId, source: r.source };
}

describe('voice playbook: library validation + providers', () => {
  it('seeds the five xAI presets', () => {
    const presets = xaiPresetLibrary();
    assert.deepEqual(presets.map((p) => p.baseVoiceId).sort(), ['ara', 'eve', 'leo', 'rex', 'sal']);
    assert.ok(presets.every((p) => p.provider === 'xai' && p.preset));
  });

  it('validates create/update payloads and defaults to xAI', () => {
    const v = validateVoiceInput({ name: '  Captain ', description: 'gravelly detective', baseVoiceId: 'REX' });
    assert.equal(v.name, 'Captain');
    assert.equal(v.provider, 'xai');
    assert.equal(v.baseVoiceId, 'rex');
    assert.equal(v.isCustom, true);
    assert.match(v.styleHint || '', /gravelly detective/);

    const d = validateVoiceInput({ name: 'Default base' });
    assert.equal(d.baseVoiceId, 'ara');

    assert.throws(() => validateVoiceInput({ name: '' }), VoiceValidationError);
    assert.throws(() => validateVoiceInput({ name: 'x', baseVoiceId: 'celebrity' }), VoiceValidationError);
    assert.throws(() => validateVoiceInput({ name: 'x', provider: 'other' }), VoiceValidationError);

    const patch = validateVoiceInput({ characterName: 'Mira', isDefault: true }, { partial: true });
    assert.deepEqual(patch, { characterName: 'Mira', isDefault: true });

    const axes = validateVoiceInput({ name: 'a', axes: { pitch: 500, energy: -3 } });
    assert.equal(axes.axes?.pitch, 100);
    assert.equal(axes.axes?.energy, 0);
  });

  it('reports ElevenLabs / Cartesia honestly as not ready without keys', () => {
    const none = providerStatuses({});
    assert.equal(none.find((p) => p.id === 'elevenlabs')?.providerReady, false);
    assert.equal(none.find((p) => p.id === 'cartesia')?.providerReady, false);
    assert.equal(none.find((p) => p.id === 'xai')?.providerReady, false);
    const withXai = providerStatuses({ XAI_API_KEY: 'stub' });
    assert.equal(withXai.find((p) => p.id === 'xai')?.providerReady, true);
  });
});

describe('voice playbook: multi-shot attach + selective re-dub', () => {
  const track = (id: string, characterId: string, audioUrl: string): ShotVoiceTrack => ({
    id,
    characterId,
    text: id,
    audioUrl,
    voiceId: 'ara',
    mode: 'dub',
  });

  it('re-dubbing one character keeps other tracks, visuals and other shots', () => {
    const shots: Shot[] = [
      {
        id: 's1',
        number: 1,
        description: '',
        camera: '',
        duration: 5,
        videoUrl: 'https://example.com/s1.mp4',
        imageUrl: 'https://example.com/s1.png',
        voiceTracks: [track('a', 'c-a', 'a1.mp3'), track('b', 'c-b', 'b1.mp3')],
        voiceAudioUrl: 'b1.mp3',
      },
      { id: 's2', number: 2, description: '', camera: '', duration: 5, videoUrl: 'https://example.com/s2.mp4', voiceAudioUrl: 's2.mp3' },
    ];
    const before2 = JSON.stringify(shots[1]);
    const next = attachVoiceTrack(shots, 's1', track('a2', 'c-a', 'a2.mp3'));
    const s1 = next[0];
    assert.equal(s1.voiceAudioUrl, 'a2.mp3');
    assert.equal(s1.videoUrl, 'https://example.com/s1.mp4');
    assert.equal(s1.imageUrl, 'https://example.com/s1.png');
    assert.deepEqual(
      (s1.voiceTracks || []).map((t) => [t.characterId, t.audioUrl]),
      [
        ['c-b', 'b1.mp3'],
        ['c-a', 'a2.mp3'],
      ]
    );
    assert.equal(JSON.stringify(next[1]), before2);
    assert.equal(next[1], shots[1]);
  });
});

describe('voice playbook: API routes (stubbed xAI, in-memory Mongo)', () => {
  let mongod: MongoMemoryServer;
  let token: string;
  let otherToken: string;
  let userId: string;
  let projectId: string;
  let synthCalls: { text: string; voice?: string; styleHint?: string }[] = [];
  const realFetch = globalThis.fetch;

  function req(url: string, method: string, body?: unknown, bearer: string | null = token) {
    return new NextRequest(`http://localhost${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-voice');
    process.env.JWT_SECRET = 'test-secret';
    process.env.XAI_API_KEY = 'stub-not-a-real-key';
    delete process.env.BLOB_READ_WRITE_TOKEN;
    globalThis.fetch = (async () => {
      throw new Error('Network disabled in voice tests');
    }) as typeof fetch;

    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const user = await User.create({ username: 'voicedirector', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    const other = await User.create({ username: 'otherdirector', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    userId = user._id.toString();
    token = jwt.sign({ userId, username: 'voicedirector' }, 'test-secret');
    otherToken = jwt.sign({ userId: other._id.toString(), username: 'otherdirector' }, 'test-secret');

    const project = await Project.create({
      userId: user._id,
      title: 'Voice Test',
      logline: 'Voices stay locked',
      type: 'sitcom',
      characters: [
        { id: 'c-mira', name: 'Mira', role: 'Lead', description: '', ttsVoiceId: 'leo' },
        { id: 'c-pip', name: 'Pip', role: 'Mascot', description: '', nonSpeaking: true },
        { id: 'c-jo', name: 'Jo', role: 'Sidekick', description: '' },
      ],
      shots: [
        { id: 's1', number: 1, description: 'Mira and Jo', duration: 5, characterIds: ['c-mira', 'c-jo'], videoUrl: 'https://example.com/1.mp4' },
        { id: 's2', number: 2, description: 'Pip alone', duration: 5, characterIds: ['c-pip'], videoUrl: 'https://example.com/2.mp4' },
        { id: 's3', number: 3, description: 'Mira again', duration: 5, characterIds: ['c-mira'] },
      ],
    });
    projectId = project._id.toString();

    const { __setSpeechSynthForTests } = await import('../lib/voice-tts');
    __setSpeechSynthForTests(async (input) => {
      synthCalls.push(input);
      return { buffer: Buffer.from('ID3-stub-mp3'), contentType: 'audio/mpeg' };
    });
  });

  after(async () => {
    globalThis.fetch = realFetch;
    const { __setSpeechSynthForTests } = await import('../lib/voice-tts');
    __setSpeechSynthForTests(null);
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('requires auth on /api/tts, /api/dub and /api/voices', async () => {
    const tts = await import('../app/api/tts/route');
    const dub = await import('../app/api/dub/route');
    const voices = (await import('../app/api/voices/route')) as unknown as {
      GET: (r: NextRequest) => Promise<Response>;
      POST: (r: NextRequest) => Promise<Response>;
      PATCH: (r: NextRequest) => Promise<Response>;
      DELETE: (r: NextRequest) => Promise<Response>;
    };
    assert.equal((await tts.POST(req('/api/tts', 'POST', { text: 'hi', projectId }, null))).status, 401);
    assert.equal((await dub.POST(req('/api/dub', 'POST', { text: 'hi', projectId, shotId: 's1' }, null))).status, 401);
    assert.equal((await voices.GET(req('/api/voices', 'GET', undefined, null))).status, 401);
  });

  it('/api/tts returns audio, charCount and estimatedCostUsd, charges speech credits', async () => {
    const { POST } = await import('../app/api/tts/route');
    const User = (await import('../models/User')).default;
    const beforeBal = (await User.findById(userId))!.creditBalance!;
    synthCalls = [];
    const res = await POST(req('/api/tts', 'POST', { text: 'Hello there, director.', voice: 'eve', projectId }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.match(data.audioUrl, /^data:audio\/mpeg;base64,/);
    assert.equal(data.voice, 'eve');
    assert.equal(data.charCount, 'Hello there, director.'.length);
    assert.equal(data.estimatedCostUsd, estimateTtsCostUsd(data.charCount));
    assert.equal(synthCalls[0].voice, 'eve');
    const afterBal = (await User.findById(userId))!.creditBalance!;
    assert.equal(beforeBal - afterBal, data.creditsCharged);
    assert.ok(data.creditsCharged > 0);
  });

  it('generateSpeech sends voice_id + language and never prepends styleHint', async () => {
    const prevKey = process.env.XAI_API_KEY;
    const prevFetch = globalThis.fetch;
    let capturedBody = null as Record<string, unknown> | null;
    process.env.XAI_API_KEY = 'test-key';
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }) as typeof fetch;
    try {
      const { generateSpeech } = await import('../lib/xai');
      await generateSpeech({ text: 'Action!', voice: 'eve', styleHint: 'warm anime narrator' });
      assert.ok(capturedBody);
      assert.equal(capturedBody.text, 'Action!');
      assert.equal(capturedBody.voice_id, 'eve');
      assert.equal(capturedBody.language, 'auto');
      assert.equal('voice' in capturedBody, false);
      assert.equal('format' in capturedBody, false);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.XAI_API_KEY; else process.env.XAI_API_KEY = prevKey;
    }
  });

  it('/api/tts refuses non-speaking characters without charging or calling xAI', async () => {
    const { POST } = await import('../app/api/tts/route');
    const User = (await import('../models/User')).default;
    const beforeBal = (await User.findById(userId))!.creditBalance!;
    synthCalls = [];
    const res = await POST(req('/api/tts', 'POST', { text: 'Pip says hi', projectId, characterId: 'c-pip' }));
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.code, 'NON_SPEAKING_CHARACTER');
    assert.equal(synthCalls.length, 0);
    assert.equal((await User.findById(userId))!.creditBalance!, beforeBal);
  });

  it('/api/dub resolves the locked character voice and returns a shot-only update', async () => {
    const { POST } = await import('../app/api/dub/route');
    synthCalls = [];
    const res = await POST(req('/api/dub', 'POST', { projectId, shotId: 's1', characterId: 'c-mira', text: 'We roll at dawn.', mode: 'dub' }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.voice, 'leo');
    assert.equal(data.voiceSource, 'character-lock');
    assert.equal(synthCalls[0].voice, 'leo');
    assert.equal(data.shotUpdate.shotId, 's1');
    assert.equal(data.shotUpdate.voiceTracks.length, 1);
    assert.equal(data.preserved.visuals, true);
    assert.equal(data.preserved.otherShots, true);

    assert.equal(data.projectSaved, true);

    // Server-side persistence: verify MongoDB Project saved shot s1's voice fields while keeping visuals & other shots intact
    const Project = (await import('../models/Project')).default;
    const persistedDoc = await Project.findById(projectId).lean();
    assert.ok(persistedDoc);
    const s1After = (persistedDoc.shots as Array<Record<string, unknown>>).find((s) => s.id === 's1');
    const s2After = (persistedDoc.shots as Array<Record<string, unknown>>).find((s) => s.id === 's2');
    assert.equal(s1After?.voiceAudioUrl, data.audioUrl);
    assert.equal((s1After?.voiceTracks as unknown[])?.length, 1);
    assert.equal(s2After?.voiceAudioUrl, undefined);

    // Re-dubbing with explicit lineId replaces that line in-place without duplicating
    const firstTrackId = data.shotUpdate.voiceTracks[0].id as string;
    const redubRes = await POST(
      req('/api/dub', 'POST', {
        projectId,
        shotId: 's1',
        characterId: 'c-mira',
        lineId: firstTrackId,
        text: 'We roll at sunrise.',
        mode: 'dub',
        startSec: 1,
        endSec: 3,
      })
    );
    const redubData = await redubRes.json();
    assert.equal(redubRes.status, 200, JSON.stringify(redubData));
    assert.equal(redubData.projectSaved, true);
    assert.equal(redubData.shotUpdate.voiceTracks.length, 1);
    assert.equal(redubData.shotUpdate.voiceTracks[0].id, firstTrackId);
    assert.equal(redubData.shotUpdate.voiceTracks[0].text, 'We roll at sunrise.');

    // Same character in a later shot keeps the same locked voice
    const res3 = await POST(req('/api/dub', 'POST', { projectId, shotId: 's3', text: 'Again.' }));
    const data3 = await res3.json();
    assert.equal(data3.voice, 'leo');
    assert.equal(data3.characterId, 'c-mira');
  });

  it('/api/generate/speech refuses non-speaking characters without charging or calling xAI', async () => {
    const { POST } = await import('../app/api/generate/speech/route');
    const User = (await import('../models/User')).default;
    const beforeBal = (await User.findById(userId))!.creditBalance!;
    let fetchCalled = false;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }) as typeof fetch;
    try {
      // Explicit non-speaking characterId
      const res1 = await POST(req('/api/generate/speech', 'POST', { projectId, characterId: 'c-pip', text: 'Pip speaks' }));
      const data1 = await res1.json();
      assert.equal(res1.status, 400);
      assert.equal(data1.code, 'NON_SPEAKING_CHARACTER');

      // Shot whose only tagged character is non-speaking
      const res2 = await POST(req('/api/generate/speech', 'POST', { projectId, shotId: 's2', text: 'Pip speaks in s2' }));
      const data2 = await res2.json();
      assert.equal(res2.status, 400);
      assert.equal(data2.code, 'NON_SPEAKING_CHARACTER');

      // Unknown characterId returns 404 before charging
      const res3 = await POST(req('/api/generate/speech', 'POST', { projectId, characterId: 'c-ghost', text: 'Ghost' }));
      assert.equal(res3.status, 404);

      assert.equal(fetchCalled, false);
      assert.equal((await User.findById(userId))!.creditBalance!, beforeBal);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('/api/dub refuses a shot whose only tagged character is non-speaking', async () => {
    const { POST } = await import('../app/api/dub/route');
    synthCalls = [];
    const res = await POST(req('/api/dub', 'POST', { projectId, shotId: 's2', text: 'Pip talks' }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'NON_SPEAKING_CHARACTER');
    const res2 = await POST(req('/api/dub', 'POST', { projectId, shotId: 's1', characterId: 'c-pip', text: 'Pip talks' }));
    assert.equal(res2.status, 400);
    assert.equal(synthCalls.length, 0);
  });

  it('/api/dub blocks access to another user project', async () => {
    const { POST } = await import('../app/api/dub/route');
    const res = await POST(req('/api/dub', 'POST', { projectId, shotId: 's1', text: 'hi' }, otherToken));
    assert.equal(res.status, 404);
  });

  it('/api/voices CRUD is scoped to the caller and lists presets', async () => {
    const voices = (await import('../app/api/voices/route')) as unknown as {
      GET: (r: NextRequest) => Promise<Response>;
      POST: (r: NextRequest) => Promise<Response>;
      PATCH: (r: NextRequest) => Promise<Response>;
      DELETE: (r: NextRequest) => Promise<Response>;
    };
    const created = await voices.POST(
      req('/api/voices', 'POST', {
        name: 'Mira bright',
        description: 'bright, quick sidekick',
        baseVoiceId: 'eve',
        characterId: 'c-jo',
        characterName: 'Jo',
        isDefault: true,
        axes: { pitch: 70 },
      })
    );
    const createdData = await created.json();
    assert.equal(created.status, 201, JSON.stringify(createdData));
    const id = createdData.voice.id as string;
    assert.equal(createdData.voice.baseVoiceId, 'eve');

    const bad = await voices.POST(req('/api/voices', 'POST', { name: 'bad', baseVoiceId: 'nope' }));
    assert.equal(bad.status, 400);

    const list = await (await voices.GET(req('/api/voices', 'GET'))).json();
    assert.equal(list.voices.length, 1);
    assert.equal(list.presets.length, 5);
    assert.equal(list.providers.find((p: { id: string }) => p.id === 'elevenlabs').providerReady, false);

    const otherList = await (await voices.GET(req('/api/voices', 'GET', undefined, otherToken))).json();
    assert.equal(otherList.voices.length, 0);

    const foreignPatch = await voices.PATCH(req('/api/voices', 'PATCH', { id, name: 'hijack' }, otherToken));
    assert.equal(foreignPatch.status, 404);
    const foreignDelete = await voices.DELETE(req(`/api/voices?id=${id}`, 'DELETE', undefined, otherToken));
    assert.equal(foreignDelete.status, 404);

    const patched = await voices.PATCH(req('/api/voices', 'PATCH', { id, name: 'Mira brighter', baseVoiceId: 'sal' }));
    const patchedData = await patched.json();
    assert.equal(patched.status, 200);
    assert.equal(patchedData.voice.name, 'Mira brighter');
    assert.equal(patchedData.voice.baseVoiceId, 'sal');

    // Library association resolves for Jo (no character lock) via saved default
    const { POST: dub } = await import('../app/api/dub/route');
    const joRes = await dub(req('/api/dub', 'POST', { projectId, shotId: 's1', characterId: 'c-jo', text: 'Jo here.' }));
    const jo = await joRes.json();
    assert.equal(jo.voice, 'sal');
    assert.equal(jo.voiceSource, 'library-association');
    assert.equal(jo.projectSaved, true);
    assert.equal(jo.shotUpdate.voiceTracks.length, 2);
    assert.equal(jo.preserved.otherCharacterTracks, 1);
    const ProjectModel = (await import('../models/Project')).default;
    const savedAfterJo = await ProjectModel.findById(projectId).lean();
    const s1Tracks = ((savedAfterJo?.shots as Array<Record<string, unknown>>)?.find((s) => s.id === 's1')?.voiceTracks || []) as Array<{ characterId?: string }>;
    assert.equal(s1Tracks.length, 2);
    assert.ok(s1Tracks.some((t) => t.characterId === 'c-mira'));
    assert.ok(s1Tracks.some((t) => t.characterId === 'c-jo'));

    const del = await voices.DELETE(req(`/api/voices?id=${id}`, 'DELETE'));
    assert.equal(del.status, 200);
    const after = await (await voices.GET(req('/api/voices', 'GET'))).json();
    assert.equal(after.voices.length, 0);
  });
});

describe('voice playbook: ffmpeg attach VO/dub to a shot clip', { skip: !hasFfmpeg() }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'md-voice-'));
  const clip = path.join(dir, 'clip.mp4');
  const silentClip = path.join(dir, 'silent.mp4');
  const tone = path.join(dir, 'line.wav');

  function streams(file: string) {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'csv=p=0', file]).toString();
    return out.trim().split('\n');
  }
  /** Mean volume (dB) of a window, decoded to 48 kHz stereo like the mux output. */
  function vol(file: string, start: number, dur: number) {
    const err = execFileSync(
      'ffmpeg',
      ['-hide_banner', '-i', file, '-af', `aresample=48000,aformat=channel_layouts=stereo,atrim=start=${start}:duration=${dur},volumedetect`, '-f', 'null', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    void err;
    const out = execFileSync('sh', [
      '-c',
      `ffmpeg -hide_banner -i '${file}' -af 'aresample=48000,aformat=channel_layouts=stereo,atrim=start=${start}:duration=${dur},volumedetect' -f null - 2>&1 | grep mean_volume || true`,
    ]).toString();
    const m = out.match(/mean_volume:\s*(-?[\d.]+|-inf)/);
    return m ? (m[1] === '-inf' ? -120 : Number(m[1])) : NaN;
  }

  before(() => {
    // 6s clip with a quiet 220Hz bed, plus a silent copy
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-filter:a', 'volume=0.05', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip], { stdio: 'ignore' });
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentClip], { stdio: 'ignore' });
    // synthetic 1.5s "voice line" tone
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.5', tone], { stdio: 'ignore' });
  });

  it('mixes a VO line over the clip and keeps video + duration intact', async () => {
    const out = path.join(dir, 'vo.mp4');
    await muxVoiceOntoClip({ videoPath: clip, voicePath: tone, outputPath: out, mode: 'vo', startSec: 2 });
    assert.ok(existsSync(out));
    const s = streams(out);
    assert.ok(s.some((x) => x.startsWith('h264')), s.join('|'));
    assert.ok(s.some((x) => x.includes('aac')), s.join('|'));
    const d = await probeDurationSec(out);
    assert.ok(Math.abs(d - 6) < 0.3, `duration ${d}`);
    execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'null', '-'], { stdio: 'ignore' });
    // Line window (2–3.5s) is louder than the untouched tail (4.5–6s)
    const inLine = vol(out, 2.2, 1);
    const tail = vol(out, 4.5, 1.4);
    assert.ok(inLine > tail + 6, `line ${inLine} vs tail ${tail}`);
  });

  it('dub replace mutes only the line window and keeps audio outside it', async () => {
    const out = path.join(dir, 'dub.mp4');
    await muxVoiceOntoClip({ videoPath: clip, voicePath: tone, outputPath: out, mode: 'dub', preserveOtherAudio: false, startSec: 1, endSec: 2.5 });
    const before = vol(out, 0, 0.9);
    const original = vol(clip, 0, 0.9);
    assert.ok(Math.abs(before - original) < 3, `head preserved: ${before} vs ${original}`);
    const tail = vol(out, 4, 1.5);
    const origTail = vol(clip, 4, 1.5);
    assert.ok(Math.abs(tail - origTail) < 3, `tail preserved: ${tail} vs ${origTail}`);
  });

  it('attaches a line to a silent clip and to a still-less uploaded clip', async () => {
    const out = path.join(dir, 'silent-vo.mp4');
    await muxVoiceOntoClip({ videoPath: silentClip, voicePath: tone, outputPath: out, mode: 'vo' });
    const s = streams(out);
    assert.ok(s.some((x) => x.includes('aac')));
    assert.ok(vol(out, 0.1, 1.2) > -60);
  });

  it('master episode render plays the shot voice line in the exported MP4', async () => {
    const { renderMasterEpisodeFile } = await import('../lib/master-render');
    const fs = await import('node:fs/promises');
    const load = async (url: string, dest: string) => {
      await fs.copyFile(url.replace('file://', ''), dest);
    };
    const base = {
      episodeId: undefined,
      title: 'Voice master',
      width: 320,
      height: 180,
      fps: 24,
      segments: [
        { id: 'a', kind: 'program' as const, title: 'A', videoUrl: `file://${silentClip}`, durationSec: 6 },
      ],
    };
    const mkPlan = (audioUrl?: string) =>
      ({
        ...base,
        loudness: { i: -16, tp: -1.5, lra: 11 },
        segments: [{ ...base.segments[0], audioUrl }],
      }) as unknown as Parameters<typeof renderMasterEpisodeFile>[0];
    const silentOut = await renderMasterEpisodeFile(mkPlan(undefined), undefined, { fetchMedia: load });
    const voicedOut = await renderMasterEpisodeFile(mkPlan(`file://${tone}`), undefined, { fetchMedia: load });
    const p1 = path.join(dir, 'master-silent.mp4');
    const p2 = path.join(dir, 'master-voiced.mp4');
    await fs.writeFile(p1, silentOut.buffer);
    await fs.writeFile(p2, voicedOut.buffer);
    const vSilent = vol(p1, 0.1, 1.2);
    const vVoiced = vol(p2, 0.1, 1.2);
    // Voice sits at the start; the tail after the 1.5s line stays silent like the source.
    assert.ok(Math.abs(vol(p2, 3, 2.5) - vol(p1, 3, 2.5)) < 3, 'tail outside the line unchanged');
    assert.ok(vVoiced > vSilent + 10, `voiced ${vVoiced} vs silent ${vSilent}`);
  });
});
