import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import {
  buildBrandWatermarkFfmpegArgs,
  buildBrandWatermarkFilter,
  mergeBrandWatermark,
  normalizeBrandWatermark,
  shouldApplyBrandWatermark,
  sniffWatermarkImageType,
  validateWatermarkUpload,
} from '../lib/brand-watermark';
import { applyBrandWatermarkToFile } from '../lib/master-render';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function authHeader(userId: string, username: string) {
  const token = jwt.sign({ userId, username }, process.env.JWT_SECRET || 'test-secret', {
    expiresIn: '1h',
    algorithm: 'HS256',
  });
  return { authorization: `Bearer ${token}` };
}

describe('brand watermark validation and overlay helpers', () => {
  it('accepts PNG, WebP, and JPEG under 2MB and rejects other files', () => {
    assert.equal(sniffWatermarkImageType(PNG_1X1), 'image/png');
    assert.equal(
      validateWatermarkUpload({ type: 'image/png', size: PNG_1X1.length, name: 'logo.png', bytes: PNG_1X1 }).ok,
      true
    );
    assert.equal(
      validateWatermarkUpload({ type: 'image/gif', size: 1200, name: 'logo.gif' }).ok,
      false
    );
    assert.equal(
      validateWatermarkUpload({ type: 'image/png', size: 2 * 1024 * 1024 + 1, name: 'logo.png' }).ok,
      false
    );
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    assert.equal(validateWatermarkUpload({ type: 'image/jpeg', size: jpeg.length, name: 'logo.jpg', bytes: jpeg }).ok, true);
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    assert.equal(validateWatermarkUpload({ type: 'image/webp', size: webp.length, name: 'logo.webp', bytes: webp }).ok, true);
  });

  it('builds corner overlay filters with scale, opacity, and safe margin', () => {
    const bottomRight = buildBrandWatermarkFilter({
      videoWidth: 1920,
      videoHeight: 1080,
      scale: 0.15,
      opacity: 0.75,
      position: 'bottom-right',
    });
    assert.equal(bottomRight.markWidth, 288);
    assert.match(bottomRight.filter, /scale=288:-1/);
    assert.match(bottomRight.filter, /colorchannelmixer=aa=0\.75/);
    assert.match(bottomRight.filter, /overlay=W-w-\d+:H-h-\d+/);

    const topLeft = buildBrandWatermarkFilter({
      videoWidth: 1080,
      videoHeight: 1920,
      scale: 0.2,
      opacity: 0.4,
      position: 'top-left',
    });
    assert.equal(topLeft.markWidth, 216);
    assert.match(topLeft.filter, /overlay=\d+:\d+/);
    assert.equal(topLeft.overlayX, String(topLeft.margin));
    assert.equal(topLeft.overlayY, String(topLeft.margin));
  });

  it('bypasses ffmpeg overlay args when the watermark is off', () => {
    const settings = normalizeBrandWatermark({
      enabled: true,
      imageUrl: 'https://cdn.example/logo.png',
      position: 'bottom-right',
      opacity: 0.75,
      scale: 0.15,
    });
    const onArgs = buildBrandWatermarkFfmpegArgs({
      inputPath: '/tmp/master.mp4',
      watermarkPath: '/tmp/logo.png',
      outputPath: '/tmp/marked.mp4',
      videoWidth: 1920,
      videoHeight: 1080,
      settings,
    });
    assert.ok(onArgs);
    assert.equal(onArgs?.includes('-filter_complex'), true);

    const offArgs = buildBrandWatermarkFfmpegArgs({
      inputPath: '/tmp/master.mp4',
      watermarkPath: '/tmp/logo.png',
      outputPath: '/tmp/marked.mp4',
      videoWidth: 1920,
      videoHeight: 1080,
      settings,
      override: 'off',
    });
    assert.equal(offArgs, null);
    assert.equal(shouldApplyBrandWatermark(settings, 'off'), false);
    assert.equal(shouldApplyBrandWatermark({ ...settings, enabled: false }), false);
  });

  it('falls back to the unmarked master when the watermark image cannot load', async () => {
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'md-wm-test-'));
    const inputPath = path.join(workDir, 'master.mp4');
    await writeFile(inputPath, Buffer.from('fake-mp4'));
    try {
      const result = await applyBrandWatermarkToFile({
        workDir,
        inputPath,
        plan: {
          title: 'Harbor',
          aspectRatio: '16:9',
          width: 1920,
          height: 1080,
          segments: [],
          loudness: { i: -16, tp: -1.5, lra: 11 },
        },
        settings: {
          enabled: true,
          imageUrl: 'https://127.0.0.1/missing-logo.png',
          position: 'bottom-right',
          opacity: 0.75,
          scale: 0.15,
        },
      });
      assert.equal(result.outputPath, inputPath);
      assert.equal(result.snapshot.watermarkApplied, false);
      assert.equal((await readFile(inputPath)).toString(), 'fake-mp4');
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe('brand watermark user preference persistence', () => {
  let mongod: MongoMemoryServer;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri('moviedirector');
    process.env.JWT_SECRET = 'test-secret';
    await mongoose.connect(process.env.MONGODB_URI);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  it('returns defaults, persists PATCH settings, and rejects unauthenticated watermark uploads', async () => {
    const User = (await import('../models/User')).default;
    const user = await User.create({
      username: 'markuser',
      passwordHash: await bcrypt.hash('secret1', 4),
      brandWatermark: {
        enabled: true,
        imageUrl: 'https://cdn.example/studio-logo.png',
        position: 'bottom-right',
        opacity: 0.75,
        scale: 0.15,
      },
    });
    const headers = { 'content-type': 'application/json', ...authHeader(user._id.toString(), user.username) };

    const { GET, PATCH } = await import('../app/api/users/me/route');
    const got = await GET(new NextRequest('http://localhost/api/users/me', { headers }));
    assert.equal(got.status, 200);
    const gotBody = await got.json();
    assert.equal(gotBody.brandWatermark.enabled, true);
    assert.equal(gotBody.brandWatermark.imageUrl, 'https://cdn.example/studio-logo.png');
    assert.equal(gotBody.brandWatermark.position, 'bottom-right');

    const patched = await PATCH(
      new NextRequest('http://localhost/api/users/me', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          brandWatermark: { enabled: false, position: 'top-left', opacity: 0.4, scale: 0.22 },
        }),
      })
    );
    assert.equal(patched.status, 200);
    const patchedBody = await patched.json();
    assert.equal(patchedBody.brandWatermark.enabled, false);
    assert.equal(patchedBody.brandWatermark.position, 'top-left');
    assert.equal(patchedBody.brandWatermark.opacity, 0.4);
    assert.equal(patchedBody.brandWatermark.scale, 0.22);
    assert.equal(patchedBody.brandWatermark.imageUrl, 'https://cdn.example/studio-logo.png');

    const stored = await User.findById(user._id);
    assert.equal(stored?.brandWatermark?.enabled, false);
    assert.equal(stored?.brandWatermark?.position, 'top-left');

    const { POST } = await import('../app/api/users/me/watermark/route');
    const unauth = await POST(new NextRequest('http://localhost/api/users/me/watermark', { method: 'POST' }));
    assert.equal(unauth.status, 401);

    const form = new FormData();
    form.append('file', new File([PNG_1X1], 'logo.png', { type: 'image/png' }));
    const missingBlob = await POST(
      new NextRequest('http://localhost/api/users/me/watermark', {
        method: 'POST',
        headers: authHeader(user._id.toString(), user.username),
        body: form,
      })
    );
    assert.equal(missingBlob.status, 503);

    const badForm = new FormData();
    badForm.append('file', new File([Buffer.from('not-an-image')], 'logo.gif', { type: 'image/gif' }));
    const rejected = await POST(
      new NextRequest('http://localhost/api/users/me/watermark', {
        method: 'POST',
        headers: authHeader(user._id.toString(), user.username),
        body: badForm,
      })
    );
    assert.equal(rejected.status, 400);
  });

  it('clears the stored logo and turns the mark off', async () => {
    const User = (await import('../models/User')).default;
    const user = await User.create({
      username: 'markclear',
      passwordHash: await bcrypt.hash('secret1', 4),
      brandWatermark: {
        enabled: true,
        imageUrl: 'https://cdn.example/studio-logo.png',
        position: 'top-right',
        opacity: 0.8,
        scale: 0.18,
      },
    });
    const { DELETE } = await import('../app/api/users/me/watermark/route');
    const res = await DELETE(
      new NextRequest('http://localhost/api/users/me/watermark', {
        method: 'DELETE',
        headers: authHeader(user._id.toString(), user.username),
      })
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.brandWatermark.enabled, false);
    assert.equal(body.brandWatermark.imageUrl, undefined);
    const stored = await User.findById(user._id);
    assert.equal(stored?.brandWatermark?.enabled, false);
    assert.equal(mergeBrandWatermark(stored?.brandWatermark, { enabled: true }).enabled, false);
  });
});
