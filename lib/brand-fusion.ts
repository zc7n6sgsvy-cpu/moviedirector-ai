/**
 * Dual-brand visual fusion helpers for brand-fusion (and optional commercial) projects.
 * Pure functions: normalize settings, validate uploads, collect generation refs, build prompt directives.
 */

import { sanitizeHttpsUrl } from '@/lib/safe-url';

export const BRAND_FUSION_MAX_BYTES = 5 * 1024 * 1024;
export const BRAND_FUSION_EDIT_REF_CAP = 3;
export const BRAND_FUSION_VIDEO_REF_CAP = 14;
export const BRAND_FUSION_MAX_ASSETS_PER_BRAND = 8;

export type BrandFusionAsset = {
  url: string;
  label?: string;
};

export type BrandFusionBrand = {
  name: string;
  assets: BrandFusionAsset[];
  notes?: string;
};

export type BrandFusionSettings = {
  brandA: BrandFusionBrand;
  brandB: BrandFusionBrand;
  fusionStyle?: string;
};

export type BrandFusionSide = 'A' | 'B';

const ALLOWED_MIME = new Set(['image/png', 'image/webp', 'image/jpeg']);
const ALLOWED_EXT = /\.(png|webp|jpe?g)$/i;
const LOCAL_PREVIEW_PATH = /^\/generated\/[A-Za-z0-9._-]+$/;

export function emptyBrandFusion(): BrandFusionSettings {
  return {
    brandA: { name: '', assets: [] },
    brandB: { name: '', assets: [] },
  };
}

function clipText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, max);
}

/** Persistable asset URL: public https, or a same-origin /generated preview path. */
export function sanitizeBrandFusionAssetUrl(value: unknown): string | undefined {
  const https = sanitizeHttpsUrl(value, 2000);
  if (https) return https;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return LOCAL_PREVIEW_PATH.test(trimmed) ? trimmed : undefined;
}

function normalizeAsset(raw: unknown): BrandFusionAsset | null {
  if (!raw || typeof raw !== 'object') {
    const url = sanitizeBrandFusionAssetUrl(raw);
    return url ? { url } : null;
  }
  const src = raw as Record<string, unknown>;
  const url = sanitizeBrandFusionAssetUrl(src.url);
  if (!url) return null;
  const label = clipText(src.label, 80);
  return label ? { url, label } : { url };
}

function normalizeBrand(raw: unknown): BrandFusionBrand {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const assets: BrandFusionAsset[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(src.assets) ? src.assets : [];
  for (const item of list) {
    const asset = normalizeAsset(item);
    if (!asset || seen.has(asset.url)) continue;
    seen.add(asset.url);
    assets.push(asset);
    if (assets.length >= BRAND_FUSION_MAX_ASSETS_PER_BRAND) break;
  }
  const notes = clipText(src.notes, 400);
  return {
    name: clipText(src.name, 80),
    assets,
    ...(notes ? { notes } : {}),
  };
}

export function normalizeBrandFusion(raw: unknown): BrandFusionSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const fusionStyle = clipText(src.fusionStyle, 280);
  return {
    brandA: normalizeBrand(src.brandA),
    brandB: normalizeBrand(src.brandB),
    ...(fusionStyle ? { fusionStyle } : {}),
  };
}

export function isBrandFusionSide(value: unknown): value is BrandFusionSide {
  return value === 'A' || value === 'B' || value === 'a' || value === 'b';
}

export function normalizeBrandFusionSide(value: unknown): BrandFusionSide | null {
  if (value === 'A' || value === 'a' || value === 'brandA') return 'A';
  if (value === 'B' || value === 'b' || value === 'brandB') return 'B';
  return null;
}

export function sniffBrandFusionImageType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateBrandFusionUpload(file: {
  type?: string;
  size?: number;
  name?: string;
  bytes?: Uint8Array;
}): { ok: true; contentType: 'image/png' | 'image/jpeg' | 'image/webp' } | { ok: false; error: string } {
  const size = Number(file.size || 0);
  if (!size) return { ok: false, error: 'Brand asset file is required' };
  if (size > BRAND_FUSION_MAX_BYTES) return { ok: false, error: 'Brand asset must be 5MB or smaller' };

  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '');
  if (mime && !ALLOWED_MIME.has(mime) && mime !== 'image/jpg') {
    return { ok: false, error: 'Brand asset must be a PNG, WebP, or JPEG image' };
  }
  if (name && !ALLOWED_EXT.test(name)) {
    return { ok: false, error: 'Brand asset must be a PNG, WebP, or JPEG image' };
  }

  if (file.bytes) {
    const sniffed = sniffBrandFusionImageType(file.bytes);
    if (!sniffed) return { ok: false, error: 'Brand asset must be a PNG, WebP, or JPEG image' };
    return { ok: true, contentType: sniffed };
  }

  if (mime === 'image/png' || /\.png$/i.test(name)) return { ok: true, contentType: 'image/png' };
  if (mime === 'image/webp' || /\.webp$/i.test(name)) return { ok: true, contentType: 'image/webp' };
  if (mime === 'image/jpeg' || mime === 'image/jpg' || /\.jpe?g$/i.test(name)) {
    return { ok: true, contentType: 'image/jpeg' };
  }
  return { ok: false, error: 'Brand asset must be a PNG, WebP, or JPEG image' };
}

function uniqueUrls(urls: string[]): string[] {
  const out: string[] = [];
  for (const url of urls) {
    if (!url || out.includes(url)) continue;
    out.push(url);
  }
  return out;
}

function httpsOnly(urls: string[]): string[] {
  return urls.filter((url) => Boolean(sanitizeHttpsUrl(url, 2000)));
}

/** Interleave Brand A and Brand B so both visual languages appear in the ref pack. */
export function collectCombinedReferenceAssets(raw: unknown): BrandFusionAsset[] {
  const settings = normalizeBrandFusion(raw);
  const a = settings.brandA.assets;
  const b = settings.brandB.assets;
  const combined: BrandFusionAsset[] = [];
  const seen = new Set<string>();
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    for (const asset of [a[i], b[i]]) {
      if (!asset || seen.has(asset.url)) continue;
      seen.add(asset.url);
      combined.push(asset);
    }
  }
  return combined;
}

export function collectCombinedReferenceImageUrls(raw: unknown, cap: number): string[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  if (!limit) return [];
  return httpsOnly(collectCombinedReferenceAssets(raw).map((asset) => asset.url)).slice(0, limit);
}

/**
 * Merge continuity / cast refs with Brand A + Brand B plates.
 * Reserves slots so both brands still reach editImage (3) and generateVideo (14).
 */
export function mergeBrandFusionReferenceUrls(
  existing: unknown,
  rawFusion: unknown,
  cap: number
): string[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 0;
  if (!limit) return [];
  const existingUrls = httpsOnly(
    uniqueUrls(
      (Array.isArray(existing) ? existing : [])
        .map((item) => sanitizeHttpsUrl(item, 2000))
        .filter((url): url is string => Boolean(url))
    )
  );
  const fusionUrls = collectCombinedReferenceImageUrls(rawFusion, limit);
  if (!fusionUrls.length) return existingUrls.slice(0, limit);
  if (!existingUrls.length) return fusionUrls.slice(0, limit);

  const reserve = Math.min(fusionUrls.length, limit <= 3 ? Math.min(2, limit) : Math.min(4, limit));
  const keepExisting = existingUrls.slice(0, Math.max(0, limit - reserve));
  const out = [...keepExisting];
  for (const url of fusionUrls) {
    if (out.length >= limit) break;
    if (!out.includes(url)) out.push(url);
  }
  for (const url of existingUrls) {
    if (out.length >= limit) break;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export function brandFusionHasAssets(raw: unknown): boolean {
  const settings = normalizeBrandFusion(raw);
  return settings.brandA.assets.length > 0 || settings.brandB.assets.length > 0;
}

export function brandFusionReady(raw: unknown): boolean {
  const settings = normalizeBrandFusion(raw);
  return settings.brandA.assets.length > 0 && settings.brandB.assets.length > 0;
}

export function shouldOfferBrandFusion(projectType: unknown): boolean {
  return projectType === 'brand-fusion' || projectType === 'commercial';
}

export function buildBrandFusionPromptDirective(raw: unknown): string {
  const settings = normalizeBrandFusion(raw);
  if (!brandFusionHasAssets(settings) && !settings.brandA.name && !settings.brandB.name && !settings.fusionStyle) {
    return '';
  }
  const nameA = settings.brandA.name || 'Brand A';
  const nameB = settings.brandB.name || 'Brand B';
  const parts = [
    `Brand fusion lock: fuse ${nameA} and ${nameB} into one coherent on-screen world.`,
    'Keep both brand identities readable — logos, palette, materials, and signature shapes from the uploaded plates.',
    'Do not drop either brand, and do not invent a third unrelated brand.',
  ];
  if (settings.brandA.notes) parts.push(`${nameA} notes: ${settings.brandA.notes}.`);
  if (settings.brandB.notes) parts.push(`${nameB} notes: ${settings.brandB.notes}.`);
  if (settings.fusionStyle) parts.push(`Fusion direction: ${settings.fusionStyle}.`);
  const labels = collectCombinedReferenceAssets(settings)
    .map((asset, idx) => asset.label || `plate ${idx + 1}`)
    .slice(0, 8);
  if (labels.length) parts.push(`Reference plates in order: ${labels.join(', ')}.`);
  return parts.join(' ');
}

export function appendBrandFusionDirective(prompt: string, raw: unknown): string {
  const directive = buildBrandFusionPromptDirective(raw);
  if (!directive) return prompt;
  if (prompt.includes('Brand fusion lock:')) return prompt;
  const next = `${prompt.trim()} ${directive}`.trim();
  return next.slice(0, 8000);
}

export function applyBrandFusionAsset(
  raw: unknown,
  side: BrandFusionSide,
  asset: BrandFusionAsset
): BrandFusionSettings {
  const settings = normalizeBrandFusion(raw);
  const key = side === 'A' ? 'brandA' : 'brandB';
  const brand = settings[key];
  const nextAssets = [...brand.assets.filter((item) => item.url !== asset.url), asset].slice(
    0,
    BRAND_FUSION_MAX_ASSETS_PER_BRAND
  );
  return normalizeBrandFusion({
    ...settings,
    [key]: { ...brand, assets: nextAssets },
  });
}

export function removeBrandFusionAsset(raw: unknown, side: BrandFusionSide, url: string): BrandFusionSettings {
  const settings = normalizeBrandFusion(raw);
  const key = side === 'A' ? 'brandA' : 'brandB';
  const brand = settings[key];
  return normalizeBrandFusion({
    ...settings,
    [key]: { ...brand, assets: brand.assets.filter((item) => item.url !== url) },
  });
}
