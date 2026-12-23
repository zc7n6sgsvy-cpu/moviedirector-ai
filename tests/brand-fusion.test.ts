import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BRAND_FUSION_EDIT_REF_CAP,
  BRAND_FUSION_VIDEO_REF_CAP,
  appendBrandFusionDirective,
  brandFusionReady,
  buildBrandFusionPromptDirective,
  collectCombinedReferenceImageUrls,
  mergeBrandFusionReferenceUrls,
  normalizeBrandFusion,
  sniffBrandFusionImageType,
  validateBrandFusionUpload,
} from '../lib/brand-fusion';
import { generateFramePrompt, generateVideoPrompt } from '../lib/prompts';
import type { Project, Shot } from '../lib/types';

const ROOT = join(__dirname, '..');
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const FUSION = {
  brandA: {
    name: 'Northline',
    notes: 'brushed steel, cold cyan',
    assets: [
      { url: 'https://cdn.example/a1.png', label: 'A logo' },
      { url: 'https://cdn.example/a2.png', label: 'A pack' },
    ],
  },
  brandB: {
    name: 'Solara',
    notes: 'warm glass, amber',
    assets: [
      { url: 'https://cdn.example/b1.png', label: 'B mark' },
      { url: 'https://cdn.example/a1.png', label: 'dup' },
      { url: 'https://cdn.example/b2.webp', label: 'B bottle' },
    ],
  },
  fusionStyle: 'steel lattice through amber glass',
};

describe('brand fusion helpers, upload validation, and generation wiring', () => {
  it('normalizes dual-brand settings and drops unsafe URLs', () => {
    const normalized = normalizeBrandFusion({
      brandA: { name: '  Northline  ', assets: [{ url: 'https://cdn.example/a1.png', label: 'Logo' }, { url: 'javascript:alert(1)' }] },
      brandB: { name: 'Solara', assets: ['https://cdn.example/b1.png'] },
      fusionStyle: '  collide palettes  ',
    });
    assert.equal(normalized.brandA.name, 'Northline');
    assert.equal(normalized.brandA.assets.length, 1);
    assert.equal(normalized.brandB.assets[0].url, 'https://cdn.example/b1.png');
    assert.equal(normalized.fusionStyle, 'collide palettes');
    assert.equal(brandFusionReady(normalized), true);
    assert.equal(normalizeBrandFusion(null).brandA.assets.length, 0);
  });

  it('accepts PNG/WebP/JPEG up to 5MB and rejects other files or magic-byte mismatches', () => {
    assert.equal(sniffBrandFusionImageType(PNG_1X1), 'image/png');
    assert.equal(
      validateBrandFusionUpload({ type: 'image/png', size: PNG_1X1.length, name: 'logo.png', bytes: PNG_1X1 }).ok,
      true
    );
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    assert.equal(validateBrandFusionUpload({ type: 'image/jpeg', size: jpeg.length, name: 'pack.jpg', bytes: jpeg }).ok, true);
    const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    assert.equal(validateBrandFusionUpload({ type: 'image/webp', size: webp.length, name: 'mark.webp', bytes: webp }).ok, true);
    assert.equal(validateBrandFusionUpload({ type: 'image/gif', size: 1200, name: 'logo.gif' }).ok, false);
    assert.equal(validateBrandFusionUpload({ type: 'image/png', size: 5 * 1024 * 1024 + 1, name: 'logo.png' }).ok, false);
    assert.equal(
      validateBrandFusionUpload({ type: 'image/png', size: 12, name: 'logo.png', bytes: Uint8Array.from([0, 1, 2, 3]) }).ok,
      false
    );
  });

  it('collects interleaved Brand A + Brand B refs, deduped and capped for edit and video', () => {
    const frameRefs = collectCombinedReferenceImageUrls(FUSION, BRAND_FUSION_EDIT_REF_CAP);
    const videoRefs = collectCombinedReferenceImageUrls(FUSION, BRAND_FUSION_VIDEO_REF_CAP);
    assert.deepEqual(frameRefs, [
      'https://cdn.example/a1.png',
      'https://cdn.example/b1.png',
      'https://cdn.example/a2.png',
    ]);
    assert.equal(videoRefs.length, 4);
    assert.equal(videoRefs.includes('https://cdn.example/b2.webp'), true);
    const merged = mergeBrandFusionReferenceUrls(
      ['https://cdn.example/cast.png', 'https://cdn.example/set.png', 'https://cdn.example/prior.png'],
      FUSION,
      3
    );
    assert.equal(merged.length, 3);
    assert.equal(merged[0], 'https://cdn.example/cast.png');
    assert.equal(merged.includes('https://cdn.example/a1.png'), true);
    assert.equal(merged.includes('https://cdn.example/b1.png'), true);
  });

  it('builds a crisp fusion directive and injects it into frame and video prompts', () => {
    const directive = buildBrandFusionPromptDirective(FUSION);
    assert.match(directive, /Brand fusion lock/);
    assert.match(directive, /Northline/);
    assert.match(directive, /Solara/);
    assert.match(directive, /steel lattice through amber glass/);
    assert.equal(appendBrandFusionDirective('Hero still.', FUSION).includes('Brand fusion lock'), true);

    const shot: Shot = {
      id: 's1',
      number: 1,
      description: 'Two products meet on a rain-soaked roof',
      camera: 'Slow push-in',
      duration: 6,
    };
    const project = {
      id: 'p1',
      title: 'STEEL & AMBER',
      type: 'brand-fusion',
      logline: 'Two brands, one roof.',
      berserker: false,
      shots: [shot],
      brandFusion: FUSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as Project;
    assert.match(generateFramePrompt(project, shot), /Brand fusion lock/);
    assert.match(generateVideoPrompt(project, shot), /Northline/);
  });

  it('wires upload, UI, persistence, and generation routes without banned copy', () => {
    const files = [
      'lib/brand-fusion.ts',
      'components/BrandFusionUploader.tsx',
      'app/api/projects/brand-fusion/upload/route.ts',
      'app/api/generate/image/route.ts',
      'app/api/generate/video/route.ts',
      'app/page.tsx',
      'models/Project.ts',
      'lib/types.ts',
    ];
    const banned = ['in', 'die'].join('');
    const bannedStudio = ['mint', 'anime'].join('');
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(text.toLowerCase().includes(banned), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudio), false, file);
    }
    const upload = readFileSync(join(ROOT, 'app/api/projects/brand-fusion/upload/route.ts'), 'utf8');
    assert.match(upload, /validateBrandFusionUpload/);
    assert.match(upload, /BLOB_READ_WRITE_TOKEN/);
    assert.match(upload, /requireAuth/);
    const imageRoute = readFileSync(join(ROOT, 'app/api/generate/image/route.ts'), 'utf8');
    assert.match(imageRoute, /mergeBrandFusionReferenceUrls/);
    assert.match(imageRoute, /appendBrandFusionDirective/);
    const videoRoute = readFileSync(join(ROOT, 'app/api/generate/video/route.ts'), 'utf8');
    assert.match(videoRoute, /mergeBrandFusionReferenceUrls/);
    const ui = readFileSync(join(ROOT, 'components/BrandFusionUploader.tsx'), 'utf8');
    assert.match(ui, /Combined Reference Strip/);
    assert.match(ui, /Brand A/);
    assert.match(ui, /Brand B/);
    const page = readFileSync(join(ROOT, 'app/page.tsx'), 'utf8');
    assert.match(page, /BrandFusionUploader/);
    assert.match(page, /brandFusion: project.brandFusion/);
  });
});
