export type AspectRatio = '16:9' | '9:16';

export const ASPECT_RATIOS: Array<{
  value: AspectRatio;
  label: string;
  hint: string;
}> = [
  { value: '16:9', label: '16:9 Cinema', hint: 'Widescreen features, festivals, living-room screens.' },
  { value: '9:16', label: '9:16 Vertical Series', hint: 'Phone-first episodes, shorts, and social drops.' },
];

export function normalizeAspectRatio(value: unknown): AspectRatio {
  return value === '9:16' ? '9:16' : '16:9';
}

export function aspectFrameClass(value: unknown): string {
  return normalizeAspectRatio(value) === '9:16' ? 'aspect-[9/16]' : 'aspect-video';
}

export function canvasSize(value: unknown): { width: number; height: number } {
  return normalizeAspectRatio(value) === '9:16'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 };
}

export function projectAspectRatio(project: {
  generationSettings?: { aspectRatio?: string } | null;
}): AspectRatio {
  return normalizeAspectRatio(project.generationSettings?.aspectRatio);
}
