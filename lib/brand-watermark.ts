/**
 * Per-user Brand Watermark settings, upload validation, and ffmpeg overlay helpers.
 * Overlay applies only when enabled and an image URL is present, unless a render
 * explicitly turns the mark off for a clean master.
 */

import { sanitizeHttpsUrl } from '@/lib/safe-url';

export const BRAND_WATERMARK_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type BrandWatermarkPosition = (typeof BRAND_WATERMARK_POSITIONS)[number];

export type BrandWatermarkSettings = {
  enabled: boolean;
  imageUrl?: string;
  position: BrandWatermarkPosition;
  opacity: number;
  scale: number;
};

export type BrandWatermarkSnapshot = {
  watermarkApplied: boolean;
  watermarkPosition?: BrandWatermarkPosition;
  watermarkImageUrl?: string;
  watermarkOpacity?: number;
  watermarkScale?: number;
};

export type BrandWatermarkOverride = 'on' | 'off' | boolean | null | undefined;

export const DEFAULT_BRAND_WATERMARK: BrandWatermarkSettings = {
  enabled: false,
  position: 'bottom-right',
  opacity: 0.75,
  scale: 0.15,
};

export const BRAND_WATERMARK_OPACITY_MIN = 0.15;
export const BRAND_WATERMARK_OPACITY_MAX = 1;
export const BRAND_WATERMARK_SCALE_MIN = 0.08;
export const BRAND_WATERMARK_SCALE_MAX = 0.3;
export const BRAND_WATERMARK_MAX_BYTES = 2 * 1024 * 1024;

const ALLOWED_MIME = new Set(['image/png', 'image/webp', 'image/jpeg']);
const ALLOWED_EXT = /\.(png|webp|jpe?g)$/i;

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function isBrandWatermarkPosition(value: unknown): value is BrandWatermarkPosition {
  return typeof value === 'string' && (BRAND_WATERMARK_POSITIONS as readonly string[]).includes(value);
}

export function normalizeBrandWatermark(raw: unknown): BrandWatermarkSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const imageUrl = sanitizeHttpsUrl(src.imageUrl, 2000);
  const enabled = imageUrl ? src.enabled !== false : Boolean(src.enabled) && Boolean(imageUrl);
  return {
    enabled: imageUrl ? enabled : false,
    imageUrl,
    position: isBrandWatermarkPosition(src.position) ? src.position : DEFAULT_BRAND_WATERMARK.position,
    opacity: clampNumber(Number(src.opacity), BRAND_WATERMARK_OPACITY_MIN, BRAND_WATERMARK_OPACITY_MAX, DEFAULT_BRAND_WATERMARK.opacity),
    scale: clampNumber(Number(src.scale), BRAND_WATERMARK_SCALE_MIN, BRAND_WATERMARK_SCALE_MAX, DEFAULT_BRAND_WATERMARK.scale),
  };
}

export function mergeBrandWatermark(current: unknown, patch: unknown): BrandWatermarkSettings {
  const base = normalizeBrandWatermark(current);
  if (!patch || typeof patch !== 'object') return base;
  const src = patch as Record<string, unknown>;
  const next: Record<string, unknown> = { ...base };
  if (src.enabled !== undefined) next.enabled = Boolean(src.enabled);
  if (src.position !== undefined) next.position = src.position;
  if (src.opacity !== undefined) next.opacity = src.opacity;
  if (src.scale !== undefined) next.scale = src.scale;
  if (src.imageUrl !== undefined) {
    if (src.imageUrl === '' || src.imageUrl == null) next.imageUrl = undefined;
    else next.imageUrl = src.imageUrl;
  }
  const merged = normalizeBrandWatermark(next);
  if (!merged.imageUrl) merged.enabled = false;
  return merged;
}

export function parseWatermarkOverride(value: unknown): BrandWatermarkOverride {
  if (value === 'off' || value === false || value === 'false' || value === 0) return 'off';
  if (value === 'on' || value === true || value === 'true' || value === 1) return 'on';
  return undefined;
}

export function shouldApplyBrandWatermark(
  settings: BrandWatermarkSettings | null | undefined,
  override?: BrandWatermarkOverride
): boolean {
  if (override === 'off' || override === false) return false;
  const normalized = normalizeBrandWatermark(settings);
  if (!normalized.imageUrl) return false;
  if (override === 'on' || override === true) return true;
  return Boolean(normalized.enabled);
}

export function watermarkSnapshot(
  settings: BrandWatermarkSettings | null | undefined,
  applied: boolean
): BrandWatermarkSnapshot {
  const normalized = normalizeBrandWatermark(settings);
  if (!applied || !normalized.imageUrl) {
    return { watermarkApplied: false };
  }
  return {
    watermarkApplied: true,
    watermarkPosition: normalized.position,
    watermarkImageUrl: normalized.imageUrl,
    watermarkOpacity: normalized.opacity,
    watermarkScale: normalized.scale,
  };
}

export function sniffWatermarkImageType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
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

export function validateWatermarkUpload(file: {
  type?: string;
  size?: number;
  name?: string;
  bytes?: Uint8Array;
}): { ok: true; contentType: 'image/png' | 'image/jpeg' | 'image/webp' } | { ok: false; error: string } {
  const size = Number(file.size || 0);
  if (!size) return { ok: false, error: 'Watermark file is required' };
  if (size > BRAND_WATERMARK_MAX_BYTES) return { ok: false, error: 'Watermark must be 2MB or smaller' };

  const mime = String(file.type || '').toLowerCase();
  const name = String(file.name || '');
  if (mime && !ALLOWED_MIME.has(mime) && mime !== 'image/jpg') {
    return { ok: false, error: 'Watermark must be a PNG, WebP, or JPEG image' };
  }
  if (name && !ALLOWED_EXT.test(name)) {
    return { ok: false, error: 'Watermark must be a PNG, WebP, or JPEG image' };
  }

  if (file.bytes) {
    const sniffed = sniffWatermarkImageType(file.bytes);
    if (!sniffed) return { ok: false, error: 'Watermark must be a PNG, WebP, or JPEG image' };
    return { ok: true, contentType: sniffed };
  }

  if (mime === 'image/png' || /\.png$/i.test(name)) return { ok: true, contentType: 'image/png' };
  if (mime === 'image/webp' || /\.webp$/i.test(name)) return { ok: true, contentType: 'image/webp' };
  if (mime === 'image/jpeg' || mime === 'image/jpg' || /\.jpe?g$/i.test(name)) {
    return { ok: true, contentType: 'image/jpeg' };
  }
  return { ok: false, error: 'Watermark must be a PNG, WebP, or JPEG image' };
}

export function brandWatermarkMargin(videoWidth: number, videoHeight: number): number {
  return Math.max(16, Math.round(Math.min(videoWidth, videoHeight) * 0.03));
}

export function overlayAnchor(
  position: BrandWatermarkPosition,
  margin: number
): { x: string; y: string } {
  const x = position.endsWith('right') ? `W-w-${margin}` : String(margin);
  const y = position.startsWith('bottom') ? `H-h-${margin}` : String(margin);
  return { x, y };
}

export function buildBrandWatermarkFilter(opts: {
  videoWidth: number;
  videoHeight: number;
  scale: number;
  opacity: number;
  position: BrandWatermarkPosition;
}): { filter: string; markWidth: number; margin: number; overlayX: string; overlayY: string } {
  const scale = clampNumber(opts.scale, BRAND_WATERMARK_SCALE_MIN, BRAND_WATERMARK_SCALE_MAX, DEFAULT_BRAND_WATERMARK.scale);
  const opacity = clampNumber(opts.opacity, BRAND_WATERMARK_OPACITY_MIN, BRAND_WATERMARK_OPACITY_MAX, DEFAULT_BRAND_WATERMARK.opacity);
  const position = isBrandWatermarkPosition(opts.position) ? opts.position : DEFAULT_BRAND_WATERMARK.position;
  const markWidth = Math.max(8, Math.round(opts.videoWidth * scale));
  const margin = brandWatermarkMargin(opts.videoWidth, opts.videoHeight);
  const { x, y } = overlayAnchor(position, margin);
  const filter =
    `[1:v]scale=${markWidth}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[wm];` +
    `[0:v][wm]overlay=${x}:${y}:format=auto`;
  return { filter, markWidth, margin, overlayX: x, overlayY: y };
}

export function buildBrandWatermarkFfmpegArgs(opts: {
  inputPath: string;
  watermarkPath: string;
  outputPath: string;
  videoWidth: number;
  videoHeight: number;
  settings: BrandWatermarkSettings;
  override?: BrandWatermarkOverride;
}): string[] | null {
  if (!shouldApplyBrandWatermark(opts.settings, opts.override)) return null;
  const settings = normalizeBrandWatermark(opts.settings);
  const { filter } = buildBrandWatermarkFilter({
    videoWidth: opts.videoWidth,
    videoHeight: opts.videoHeight,
    scale: settings.scale,
    opacity: settings.opacity,
    position: settings.position,
  });
  return [
    '-y',
    '-i',
    opts.inputPath,
    '-i',
    opts.watermarkPath,
    '-filter_complex',
    filter,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    opts.outputPath,
  ];
}

export function brandWatermarkOverlayStyle(settings: BrandWatermarkSettings): {
  width: string;
  opacity: number;
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
} {
  const normalized = normalizeBrandWatermark(settings);
  const margin = '3%';
  const style: {
    width: string;
    opacity: number;
    top?: string;
    right?: string;
    bottom?: string;
    left?: string;
  } = {
    width: `${normalized.scale * 100}%`,
    opacity: normalized.opacity,
  };
  if (normalized.position.startsWith('top')) style.top = margin;
  else style.bottom = margin;
  if (normalized.position.endsWith('left')) style.left = margin;
  else style.right = margin;
  return style;
}
