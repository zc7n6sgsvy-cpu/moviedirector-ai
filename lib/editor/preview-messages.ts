/** User-facing copy for Browser Preview mode (never shows raw server errors). */
export const BROWSER_PREVIEW_BADGE = 'Browser Preview';
export const BROWSER_PREVIEW_MESSAGE =
  'Browser Preview mode is active while server video rendering is unavailable. Your edit plan is saved.';
export const EXPORT_UNAVAILABLE_MESSAGE =
  "Export rendering isn't available right now — your edit plan is saved.";
export const APPLY_PREVIEW_MESSAGE =
  'Browser Preview mode: this edit is saved in your Edit Stack and shown as a live preview. Full rendering resumes when server video rendering is available.';

const RAW_SERVER_ERROR = /ffmpeg|ffprobe|runtime|worker/i;

/** Replace developer-facing server errors with plain-English copy. */
export function friendlyEditorError(message: unknown, fallback: string): string {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || RAW_SERVER_ERROR.test(text)) return fallback;
  return text;
}
