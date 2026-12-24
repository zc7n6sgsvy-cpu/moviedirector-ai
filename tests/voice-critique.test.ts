import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';

import {
  XAI_TTS_INLINE_TAGS as CORE_INLINE,
  XAI_TTS_WRAPPING_TAGS,
  analyzeAudioPcm,
  critiqueAudioBuffer,
  critiqueScriptEmotion,
  parseWavPcm,
  sanitizeTtsText,
} from '../lib/voice-critique';
import { XAI_TTS_INLINE_TAGS } from '../lib/voice-library';
import { ttsCharCount } from '../lib/voice-lock';

process.env.VOICE_TEST_STUB = '1';

const SR = 16000;

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Deterministic PRNG for synthetic noise. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function flatSine(seconds = 3, freq = 180, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Speech-like: harmonic bursts with moving pitch + amplitude, separated by pauses. */
function speechLike(seconds = 4): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  const rand = rng(7);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    const cycle = t % 0.8; // 0.55 s voiced burst, 0.25 s pause
    if (cycle > 0.55) continue;
    const burst = Math.floor(t / 0.8);
    const base = [120, 170, 140, 210, 150][burst % 5];
    const f0 = base * (1 + 0.18 * Math.sin(2 * Math.PI * 2.3 * t) + 0.08 * Math.sin(2 * Math.PI * 5.1 * t));
    phase += (2 * Math.PI * f0) / SR;
    const env = Math.sin((Math.PI * cycle) / 0.55) * (0.25 + 0.35 * ((burst * 37) % 10) / 10);
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.sin(h * phase) / h;
    out[i] = env * v * 0.6 + (rand() - 0.5) * 0.01;
  }
  return out;
}

function encodeWav(samples: Float32Array, sampleRate = SR, bits: 16 | 24 | 32 = 16, float = false): Buffer {
  const bytes = bits / 8;
  const dataLen = samples.length * bytes;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(float ? 3 : 1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * bytes, 28);
  buf.writeUInt16LE(bytes, 32);
  buf.writeUInt16LE(bits, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    const o = 44 + i * bytes;
    if (float) buf.writeFloatLE(s, o);
    else if (bits === 16) buf.writeInt16LE(Math.round(s * 32767), o);
    else if (bits === 24) {
      const x = Math.round(s * 8388607);
      buf.writeUIntLE(x < 0 ? x + 0x1000000 : x, o, 3);
    } else buf.writeInt32LE(Math.round(s * 2147483647), o);
  }
  return buf;
}

describe('voice critique: tag allowlist + sanitizer', () => {
  it('exposes all 14 official inline tags and 12 wrapping tags', () => {
    assert.equal(CORE_INLINE.length, 14);
    assert.deepEqual([...XAI_TTS_INLINE_TAGS], [...CORE_INLINE]);
    for (const tag of [
      '[pause]', '[long-pause]', '[hum-tune]', '[laugh]', '[chuckle]', '[giggle]', '[cry]',
      '[tsk]', '[tongue-click]', '[lip-smack]', '[breath]', '[inhale]', '[exhale]', '[sigh]',
    ]) {
      assert.ok((XAI_TTS_INLINE_TAGS as readonly string[]).includes(tag), tag);
    }
    assert.deepEqual([...XAI_TTS_WRAPPING_TAGS], [
      'soft', 'whisper', 'loud', 'build-intensity', 'decrease-intensity', 'higher-pitch',
      'lower-pitch', 'slow', 'fast', 'sing-song', 'singing', 'emphasis',
    ]);
  });

  it('keeps every verified inline and wrapping tag', () => {
    const inline = XAI_TTS_INLINE_TAGS.join(' ');
    const r1 = sanitizeTtsText('Hello ' + inline + ' world.');
    for (const tag of XAI_TTS_INLINE_TAGS) assert.ok(r1.sanitized.includes(tag), tag);
    assert.equal(r1.strippedStages.length, 0);
    assert.equal(r1.keptInlineTags.length, 14);

    const wrapped = XAI_TTS_WRAPPING_TAGS.map((t) => '<' + t + '>words</' + t + '>').join(' ');
    const r2 = sanitizeTtsText(wrapped);
    for (const t of XAI_TTS_WRAPPING_TAGS) {
      assert.ok(r2.sanitized.includes('<' + t + '>words</' + t + '>'), t);
    }
    assert.equal(r2.strippedStages.length, 0);
    assert.equal(r2.keptWrappingTags.length, 24);
  });

  it('strips unspoken stage directions and preserves punctuation', () => {
    const r = sanitizeTtsText('(whispering) Don\'t move, *laughs* okay? [angrily] Fine! <angry>Go.</angry> _beat_ Now.');
    assert.deepEqual([...r.strippedStages].sort(), ['(whispering)', '*laughs*', '[angrily]', '<angry>', '</angry>', '_beat_'].sort());
    assert.equal(r.sanitized, 'Don\'t move, okay? Fine! Go. Now.');
    const p = sanitizeTtsText('Wait... "Really?" Yes; no: maybe — fine.');
    assert.equal(p.sanitized, 'Wait... "Really?" Yes; no: maybe — fine.');
  });

  it('normalizes tag case and whitespace', () => {
    const r = sanitizeTtsText('  Hi   [PAUSE]   there.  <WHISPER>secret</WHISPER> ');
    assert.equal(r.sanitized, 'Hi [pause] there. <whisper>secret</whisper>');
  });
});

describe('voice critique: script emotion pre-check', () => {
  it('catches stage directions', () => {
    const r = critiqueScriptEmotion({ text: '(sighs) Fine, whatever.' });
    assert.equal(r.status, 'review');
    assert.ok(r.strippedStages.includes('(sighs)'));
    assert.equal(r.sanitized, 'Fine, whatever.');
  });

  it('flags a high-emotion cue without expressive tags', () => {
    const r = critiqueScriptEmotion({ text: 'Get out of my sight.', expectedEmotion: 'angry' });
    assert.equal(r.status, 'review');
    assert.ok(r.reasons.some((x) => /angry/.test(x)));
    const ok = critiqueScriptEmotion({ text: '<loud>Get out of my sight.</loud>', expectedEmotion: 'angry' });
    assert.equal(ok.status, 'pass');
  });

  it('does not flag flat delivery for robot characters', () => {
    const r = critiqueScriptEmotion({ text: 'Order received. Processing.', expectedEmotion: 'angry', isRobotCharacter: true });
    assert.equal(r.status, 'pass');
  });

  it('flags consecutive lines with identical pacing', () => {
    const r = critiqueScriptEmotion({
      text: 'I went home.',
      sceneLines: ['I went home.', 'She left town.', 'He came back.', 'We sat down.'],
    });
    assert.equal(r.status, 'review');
    assert.ok(r.reasons.some((x) => /consecutive/.test(x)));
  });
});

describe('voice critique: PCM analysis', () => {
  it('flags a flat monotone sine as robotic and recommends a TTS re-dub', () => {
    const r = analyzeAudioPcm(flatSine(), SR, { source: 'tts_dub' });
    assert.ok(r.roboticScore >= 70, JSON.stringify(r));
    assert.equal(r.status, 'regen_recommended');
    assert.equal(r.recommendedAction, 'redub_tts');
  });

  it('recommends regenerating the video (or re-dub) when native video audio is robotic', () => {
    const r = analyzeAudioPcm(flatSine(), SR, { source: 'video_audio' });
    assert.equal(r.status, 'regen_recommended');
    assert.equal(r.recommendedAction, 'regen_video_audio');
    assert.match(r.nextStep, /Regenerate video/);
  });

  it('does not flag the same monotone for robot / deadpan characters', () => {
    const a = analyzeAudioPcm(flatSine(), SR, { isRobotCharacter: true });
    assert.equal(a.status, 'pass', JSON.stringify(a));
    assert.equal(a.recommendedAction, 'keep');
    const b = analyzeAudioPcm(flatSine(), SR, { expectedEmotion: 'robot' });
    assert.equal(b.status, 'pass', JSON.stringify(b));
    const c = analyzeAudioPcm(flatSine(), SR, { expectedEmotion: 'deadpan' });
    assert.equal(c.status, 'pass', JSON.stringify(c));
  });

  it('passes dynamic speech-like audio with pauses', () => {
    const r = analyzeAudioPcm(speechLike(), SR, {});
    assert.ok(r.roboticScore < 50, JSON.stringify(r.metrics) + ' score ' + r.roboticScore);
    assert.equal(r.status, 'pass', JSON.stringify(r));
  });

  it('flags clipping', () => {
    const s = speechLike();
    for (let i = 0; i < s.length; i++) s[i] = Math.max(-1, Math.min(1, s[i] * 4));
    const r = analyzeAudioPcm(s, SR, {});
    assert.ok(r.metrics.clippingRatio > 0.001, String(r.metrics.clippingRatio));
    assert.ok(r.reasons.some((x) => /Clipping/.test(x)));
  });

  it('flags silence / empty audio', () => {
    const quiet = new Float32Array(SR * 2);
    for (let i = 0; i < quiet.length; i++) quiet[i] = 0.0005 * Math.sin(i / 10);
    const r = analyzeAudioPcm(quiet, SR, { source: 'video_audio' });
    assert.equal(r.status, 'regen_recommended');
    assert.equal(r.recommendedAction, 'regen_video_audio');
    assert.ok(r.reasons.some((x) => /silent/.test(x)));
    const empty = analyzeAudioPcm(new Float32Array(0), SR, {});
    assert.equal(empty.status, 'regen_recommended');
    assert.equal(empty.recommendedAction, 'redub_tts');
  });

  it('flags emotion mismatch for quiet flat audio against angry / excited', () => {
    for (const emo of ['angry', 'excited']) {
      const r = analyzeAudioPcm(flatSine(3, 180, 0.08), SR, { expectedEmotion: emo });
      assert.equal(r.status, 'regen_recommended', emo + ' ' + JSON.stringify(r));
      assert.ok(r.emotionMatchScore < 45, emo + ' ' + r.emotionMatchScore);
      assert.ok(r.reasons.some((x) => /robotic|mismatch/.test(x)));
    }
  });
});

describe('voice critique: buffer decoding', () => {
  it('parses synthetic WAV (PCM16, PCM24, float32) end-to-end', async () => {
    const speech = speechLike();
    for (const [bits, float] of [[16, false], [24, false], [32, true]] as const) {
      const wav = encodeWav(speech, SR, bits, float);
      const decoded = parseWavPcm(wav);
      assert.equal(decoded.sampleRate, SR);
      assert.equal(decoded.samples.length, speech.length);
      const r = await critiqueAudioBuffer(wav, {});
      assert.equal(r.available, true);
      if (r.available) {
        assert.equal(r.decodedVia, 'wav');
        assert.equal(r.status, 'pass', JSON.stringify(r));
      }
    }
    const mono = await critiqueAudioBuffer(encodeWav(flatSine()), { source: 'video_audio' });
    assert.ok(mono.available && mono.recommendedAction === 'regen_video_audio');
  });

  it('decodes MP3 via ffmpeg when available', { skip: !hasFfmpeg() }, async () => {
    const mp3 = execFileSync(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', '-f', 'mp3', 'pipe:1'],
      { input: encodeWav(flatSine()), maxBuffer: 10 * 1024 * 1024 }
    );
    const r = await critiqueAudioBuffer(mp3, {});
    assert.equal(r.available, true, JSON.stringify(r));
    if (r.available) {
      assert.equal(r.decodedVia, 'ffmpeg');
      assert.equal(r.status, 'regen_recommended');
    }
  });

  it('returns available:false for undecodable bytes', async () => {
    const r = await critiqueAudioBuffer(new Uint8Array([1, 2, 3, 4, 5, 6]), {});
    assert.equal(r.available, false);
  });
});

describe('voice critique: ttsCharCount ignores styleHint', () => {
  it('counts sanitized spoken text only', () => {
    assert.equal(ttsCharCount('Hello'), 5);
    assert.equal(ttsCharCount('Hello', 'warm anime narrator'), 5);
    assert.equal(ttsCharCount('(sighs) Hello [pause] there', 'angry'), 'Hello [pause] there'.length);
  });

  it('generateSpeech strips stage directions and keeps tags without prepending styleHint', async () => {
    const prevKey = process.env.XAI_API_KEY;
    const prevFetch = globalThis.fetch;
    let captured: Record<string, unknown> | null = null;
    process.env.XAI_API_KEY = 'test-key';
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
      captured = JSON.parse(String(init?.body || '{}'));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }) as typeof fetch;
    try {
      const { generateSpeech } = await import('../lib/xai');
      await generateSpeech({ text: '(whispering) It is <whisper>a secret</whisper>. [sigh]', styleHint: 'warm' });
      assert.ok(captured);
      assert.equal((captured as Record<string, unknown>).text, 'It is <whisper>a secret</whisper>. [sigh]');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = prevKey;
    }
  });
});

describe('voice critique: API route', () => {
  let mongod: MongoMemoryServer;
  let token: string;
  let otherToken: string;
  let projectId: string;
  const realFetch = globalThis.fetch;
  let networkCalls = 0;

  function req(body?: unknown, bearer: string | null = token) {
    return new NextRequest('http://localhost/api/voice/critique', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector-critique');
    process.env.JWT_SECRET = 'test-secret';
    globalThis.fetch = (async () => {
      networkCalls++;
      throw new Error('Network disabled in voice critique tests');
    }) as typeof fetch;
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const user = await User.create({ username: 'critiquedir', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    const other = await User.create({ username: 'critiquother', passwordHash: 'hash', plan: 'free', creditBalance: 50 });
    token = jwt.sign({ userId: user._id.toString(), username: 'critiquedir' }, 'test-secret');
    otherToken = jwt.sign({ userId: other._id.toString(), username: 'critiquother' }, 'test-secret');
    const project = await Project.create({ userId: user._id, title: 'Critique test', logline: 'Critique', type: 'sitcom' });
    projectId = project._id.toString();
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('requires auth', async () => {
    const { POST } = await import('../app/api/voice/critique/route');
    const res = await POST(req({ text: 'Hello' }, null));
    assert.equal(res.status, 401);
  });

  it('script-only pre-render mode works without network calls', async () => {
    const { POST } = await import('../app/api/voice/critique/route');
    const before = networkCalls;
    const res = await POST(req({ text: '(sighs) Fine.', expectedEmotion: 'sad' }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.mode, 'script');
    assert.equal(data.status, 'review');
    assert.equal(data.scriptCheck.sanitized, 'Fine.');
    assert.equal(networkCalls, before);
  });

  it('rejects SSRF / non-public audio URLs', async () => {
    const { POST } = await import('../app/api/voice/critique/route');
    for (const url of [
      'http://example.com/a.mp3',
      'https://localhost/a.mp3',
      'https://127.0.0.1/a.mp3',
      'https://10.0.0.5/a.mp3',
      'https://192.168.1.10/a.mp3',
      'https://172.16.0.1/a.mp3',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/a.mp3',
      'https://0.0.0.0/a.mp3',
      'https://user:pw@example.com/a.mp3',
      'file:///etc/passwd',
    ]) {
      const res = await POST(req({ audioUrl: url }));
      assert.equal(res.status, 400, url + ' -> ' + res.status);
    }
  });

  it('critiques a data: WAV URL and enforces project ownership', async () => {
    const { POST } = await import('../app/api/voice/critique/route');
    const wav = encodeWav(flatSine());
    const audioUrl = 'data:audio/wav;base64,' + wav.toString('base64');
    const res = await POST(req({ audioUrl, source: 'video_audio', projectId }));
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.status, 'regen_recommended');
    assert.equal(data.recommendedAction, 'regen_video_audio');
    const denied = await POST(req({ audioUrl, projectId }, otherToken));
    assert.equal(denied.status, 404);
  });
});
