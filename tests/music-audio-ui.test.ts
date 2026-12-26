import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';

function read(rel: string) {
  return readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
}

describe('music and audio UI surfaces', () => {
  it('studio soundtrack panel exposes custom music, themes, cast titles, scenes, music video, ads, and sponsor lines', () => {
    const panel = read('components/SoundtrackPanel.tsx');
    for (const label of [
      'Title sequence with locked cast',
      'Episode / mid-episode music',
      'Music video',
      'Commercial ad music',
      'Sponsor line inside this theme',
      'Generate music video theme',
      'Export music video',
      'Generate ad music',
      'Export commercial ad',
      'Download latest episode package',
    ]) {
      assert.match(panel, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    assert.match(panel, /\['opening', 'closing', 'trailer', 'ending'\]/);
    assert.match(read('lib/custom-music.ts'), /Opening theme/);
    assert.match(read('lib/custom-music.ts'), /Closing theme/);
    assert.match(read('app/page.tsx'), /<SoundtrackPanel /);
    assert.match(read('app/page.tsx'), /<VoiceLabPanel /);
  });

  it('voice lab and commercials page expose library voices, speech-to-text, and ad music', () => {
    const voice = read('components/VoiceLabPanel.tsx');
    assert.match(voice, /Speech to text/);
    assert.match(voice, /\/api\/stt/);
    assert.match(voice, /Voice Library/);
    const commercials = read('app/commercials/page.tsx');
    assert.match(commercials, /CommercialMusicDesk/);
    const desk = read('components/CommercialMusicDesk.tsx');
    assert.match(desk, /Generate ad music/);
    assert.match(desk, /Export commercial ad/);
    assert.match(desk, /Sponsor line inside the ad/);
    assert.match(desk, /spots\[0\]\?\.videoUrl/);
    assert.match(desk, /selectedVideoUrl/);
    assert.match(read('components/SoundtrackPanel.tsx'), /videoUrl: musicVideoUrl/);
  });
});

describe('speech-to-text route', () => {
  it('requires auth and transcribes with the existing xAI key without touching credits', async () => {
    process.env.JWT_SECRET = 'test-secret';
    const token = jwt.sign({ userId: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'stt' }, 'test-secret');
    const route = await import('../app/api/stt/route');
    const unauth = await route.POST(new NextRequest('http://localhost/api/stt', { method: 'POST', body: JSON.stringify({ audioUrl: 'https://cdn.example/line.wav' }) }));
    assert.equal(unauth.status, 401);

    const prevKey = process.env.XAI_API_KEY;
    const prevFetch = globalThis.fetch;
    process.env.XAI_API_KEY = 'test-xai-key';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      assert.match(String(input), /api\.x\.ai\/v1\/stt/);
      return new Response(JSON.stringify({ text: 'You kept the letters.', language: 'en', duration: 1.4 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    try {
      const res = await route.POST(
        new NextRequest('http://localhost/api/stt', {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ audioUrl: 'https://cdn.example/line.wav' }),
        })
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.text, 'You kept the letters.');
      assert.equal(body.creditsCharged, undefined);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = prevKey;
    }
  });
});
