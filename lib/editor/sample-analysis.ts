import sampleAnalysis from '@/public/editor/sample-analysis.json';
import { parseVideoAnalysisIR, type VideoAnalysisIR } from '@/lib/editor/types';

/** Public path of the bundled sample clip used by "Try Sample Clip". */
export const SAMPLE_CLIP_URL = '/editor/sample-clip.mp4';

/**
 * Precomputed VideoAnalysisIR for the bundled sample clip (9.0s, 1280x720,
 * 24fps, audio present, 3 shots: 0-3s, 3-6s, 6-9s). Lets "Try Sample Clip"
 * open instantly even when server-side video rendering is unavailable.
 */
export function getSampleAnalysis(): VideoAnalysisIR {
  const parsed = parseVideoAnalysisIR(sampleAnalysis);
  if (!parsed.ok) throw new Error(parsed.error);
  return structuredClone(parsed.value);
}

export const SAMPLE_SOURCE = {
  clipId: 'sample-clip',
  title: 'Sample Clip',
  url: SAMPLE_CLIP_URL,
} as const;
