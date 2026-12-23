'use client';

import React from 'react';
import {
  brandWatermarkOverlayStyle,
  normalizeBrandWatermark,
  shouldApplyBrandWatermark,
  type BrandWatermarkSettings,
} from '@/lib/brand-watermark';

type BrandWatermarkOverlayProps = {
  settings?: BrandWatermarkSettings | null;
  enabled?: boolean;
};

export default function BrandWatermarkOverlay({ settings, enabled }: BrandWatermarkOverlayProps) {
  const watermark = normalizeBrandWatermark(settings);
  const show = enabled === undefined ? shouldApplyBrandWatermark(watermark) : Boolean(enabled && watermark.imageUrl);
  if (!show || !watermark.imageUrl) return null;

  return (
    <img
      src={watermark.imageUrl}
      alt=""
      aria-hidden="true"
      className="pointer-events-none absolute z-10 object-contain"
      style={brandWatermarkOverlayStyle({ ...watermark, enabled: true })}
    />
  );
}
