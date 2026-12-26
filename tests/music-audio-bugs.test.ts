import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { exportMusicVideoFile } from '../lib/music-export';
import { composeInstrumental } from '../lib/custom-music-render';
import { parseMusicDescription } from '../lib/custom-music';

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (chunk) => {
      err += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${err.slice(-600)}`));
    });
  });
}

describe('music and audio bug hunt', () => {
  let mongod: MongoMemoryServer;
  let tokenA: string;
  let tokenB: string;
  let projectId: string;

  const req = (url: string, method: string, token?: string, body?: unknown) =>
    new NextRequest('http://localhost' + url, {
      method,
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const dbConnect = (await import('../lib/mongodb')).default;
    await dbConnect();
    const User = (await import('../models/User')).default;
    const Project = (await import('../models/Project')).default;
    const a = await User.create({ username: 'alpha-music', email: 'alpha-music@example.com', passwordHash: 'h', plan: 'free' });
    const b = await User.create({ username: 'beta-music', email: 'beta-music@example.com', passwordHash: 'h', plan: 'free' });
    tokenA = jwt.sign({ userId: a._id.toString(), username: 'alpha-music' }, 'test-secret');
    tokenB = jwt.sign({ userId: b._id.toString(), username: 'beta-music' }, 'test-secret');
    const project = await Project.create({
      userId: a._id,
      title: 'Harbor Letters',
      type: 'show',
      logline: 'A romance in the rain.',
      shots: [{ id: 's1', number: 1, description: 'Rain on the harbor', duration: 4 }],
    });
    project.set('soundtrack', {
      opening: {
        id: 'opening',
        enabled: true,
        presetId: 'soft-romance',
        intensity: 0.6,
        duckUnderDialogue: false,
        sponsorMention: 'Presented by Harbor Tea',
      },
      mid: [],
    });
    await project.save();
    projectId = project._id.toString();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('generate requires auth, stays owner-only, and keeps a saved sponsor line on the opening theme', async () => {
    const route = await import('../app/api/soundtrack/generate/route');
    assert.equal((await route.POST(req('/api/soundtrack/generate', 'POST', undefined, { projectId, role: 'opening' }))).status, 401);
    assert.equal((await route.POST(req('/api/soundtrack/generate', 'POST', tokenB, { projectId, role: 'opening' }))).status, 404);
    assert.equal((await route.POST(req('/api/soundtrack/generate', 'POST', tokenA, { projectId, role: 'nope' }))).status, 400);

    const generated = await route.POST(
      req('/api/soundtrack/generate', 'POST', tokenA, {
        projectId,
        role: 'opening',
        description: 'romance soap opera opening theme',
      })
    );
    assert.equal(generated.status, 200);
    const body = await generated.json();
    assert.equal(body.instrumental, true);
    assert.equal(body.vocals, false);
    assert.ok(String(body.audioUrl).startsWith('data:audio/wav;base64,') || String(body.audioUrl).startsWith('https://'));
    assert.equal(body.soundtrack.opening.sponsorMention, 'Presented by Harbor Tea');
    assert.equal(body.soundtrack.opening.source, 'custom');
  });

  it('generates closing, trailer, scene, ending, music-video, and commercial cues', async () => {
    const route = await import('../app/api/soundtrack/generate/route');
    for (const role of ['closing', 'trailer', 'ending', 'music-video', 'commercial'] as const) {
      const res = await route.POST(
        req('/api/soundtrack/generate', 'POST', tokenA, {
          projectId,
          role,
          description: `${role} theme`,
          tone: role === 'commercial' ? 'premium' : undefined,
        })
      );
      assert.equal(res.status, 200, role);
      const body = await res.json();
      assert.equal(body.role, role);
      assert.ok(body.audioUrl);
    }
    const mid = await route.POST(
      req('/api/soundtrack/generate', 'POST', tokenA, { projectId, role: 'mid', shotId: 's1', description: 'scene underscore' })
    );
    assert.equal(mid.status, 200);
    const midBody = await mid.json();
    assert.equal(midBody.soundtrack.mid[0].shotId, 's1');
    assert.ok(midBody.soundtrack.closing?.audioUrl);
    assert.ok(midBody.soundtrack.musicVideo?.audioUrl);
    assert.ok(midBody.soundtrack.commercialMusic?.audioUrl);
  });

  it('export refuses private https picture URLs and missing picture', async () => {
    const route = await import('../app/api/soundtrack/export/route');
    assert.equal((await route.POST(req('/api/soundtrack/export', 'POST', undefined, { projectId, kind: 'music-video' }))).status, 401);
    const missing = await route.POST(req('/api/soundtrack/export', 'POST', tokenA, { projectId, kind: 'music-video', videoUrl: '' }));
    assert.equal(missing.status, 400);
    const privateUrl = await route.POST(
      req('/api/soundtrack/export', 'POST', tokenA, {
        projectId,
        kind: 'commercial',
        videoUrl: 'https://10.1.2.3/spot.mp4',
      })
    );
    assert.equal(privateUrl.status, 400);
    const payload = await privateUrl.json();
    assert.match(String(payload.error), /https|public|refused|picture/i);
  });

  it('exports a commercial ad through the API using stored generated audio', async () => {
    const generate = await import('../app/api/soundtrack/generate/route');
    const generated = await generate.POST(
      req('/api/soundtrack/generate', 'POST', tokenA, { projectId, role: 'commercial', tone: 'upbeat', description: 'upbeat ad' })
    );
    assert.equal(generated.status, 200);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'md-ad-export-'));
    try {
      const clip = path.join(dir, 'spot.mp4');
      await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=1', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
      const videoUrl = `data:video/mp4;base64,${(await readFile(clip)).toString('base64')}`;
      const route = await import('../app/api/soundtrack/export/route');
      const exported = await route.POST(
        req('/api/soundtrack/export', 'POST', tokenA, {
          projectId,
          kind: 'commercial',
          videoUrl,
          sponsorMention: 'Harbor Tea, tonight',
        })
      );
      assert.equal(exported.status, 200);
      const body = await exported.json();
      assert.ok(body.exportUrl);
      assert.equal(body.soundtrack.commercialMusic.sponsorMention, 'Harbor Tea, tonight');
      const Project = (await import('../models/Project')).default;
      const doc = await Project.findById(projectId);
      const stored = doc?.get('soundtrack') as { commercialMusic?: { audioUrl?: string; exportUrl?: string } };
      assert.match(String(stored.commercialMusic?.audioUrl), /^(https:\/\/|soundtrack-asset:)/);
      assert.doesNotMatch(String(stored.commercialMusic?.audioUrl), /^data:/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exports a music video from a still plate plus generated theme', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'md-still-mv-'));
    try {
      const still = path.join(dir, 'plate.jpg');
      const wav = path.join(dir, 'theme.wav');
      await run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:d=1', '-frames:v', '1', still]);
      await writeFile(wav, composeInstrumental(parseMusicDescription('romance music video theme', 'music-video', { durationSec: 2 })));
      const buffer = await exportMusicVideoFile({
        videoUrl: still,
        audioUrl: wav,
        durationSec: 2,
        sponsorMention: 'Presented by Harbor Tea',
        fetchMedia: async (url, dest) => {
          await writeFile(dest, await readFile(url));
        },
      });
      assert.ok(buffer.length > 1000);
      const out = path.join(dir, 'out.mp4');
      await writeFile(out, buffer);
      await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('speech-to-text rejects a private audio URL and a missing key without charging credits', async () => {
    const route = await import('../app/api/stt/route');
    const prev = process.env.XAI_API_KEY;
    delete process.env.XAI_API_KEY;
    const noKey = await route.POST(req('/api/stt', 'POST', tokenA, { audioUrl: 'https://cdn.example/line.wav' }));
    assert.equal(noKey.status, 503);
    process.env.XAI_API_KEY = 'test-xai-key';
    try {
      const blocked = await route.POST(req('/api/stt', 'POST', tokenA, { audioUrl: 'https://192.168.0.9/line.wav' }));
      assert.equal(blocked.status, 400);
      const body = await blocked.json();
      assert.equal(body.creditsCharged, undefined);
    } finally {
      if (prev === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = prev;
    }
  });
});
