/**
 * Speech-to-text via the existing xAI key. No new vendor and no credit-math changes.
 */

import { isPublicHttpsUrl } from '@/lib/safe-url';

export const XAI_STT_URL = 'https://api.x.ai/v1/stt';
export const XAI_STT_MODEL = 'grok-voice-transcribe-2.0';
export const MAX_STT_BYTES = 25 * 1024 * 1024;

export type SttResult = {
  text: string;
  language?: string;
  duration?: number;
};

function apiKey(): string {
  const key = process.env.XAI_API_KEY;
  if (!key) throw new Error('XAI_API_KEY is not configured');
  return key;
}

export async function transcribeAudioFile(file: Blob, filename = 'speech.wav'): Promise<SttResult> {
  if (file.size > MAX_STT_BYTES) throw new Error('Audio file is larger than 25MB');
  const form = new FormData();
  form.append('model', XAI_STT_MODEL);
  form.append('language', 'en');
  form.append('format', 'true');
  form.append('file', file, filename);
  const response = await fetch(XAI_STT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}` },
    body: form,
  });
  const data = (await response.json().catch(() => ({}))) as { text?: string; language?: string; duration?: number; error?: string };
  if (!response.ok) throw new Error(data.error || `Speech-to-text failed (${response.status})`);
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (!text) throw new Error('Speech-to-text returned no transcript');
  return { text, language: data.language, duration: data.duration };
}

export async function transcribeAudioUrl(url: string): Promise<SttResult> {
  if (!isPublicHttpsUrl(url)) throw new Error('Speech-to-text needs a public https audio URL');
  const form = new FormData();
  form.append('model', XAI_STT_MODEL);
  form.append('language', 'en');
  form.append('format', 'true');
  form.append('url', url);
  const response = await fetch(XAI_STT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}` },
    body: form,
  });
  const data = (await response.json().catch(() => ({}))) as { text?: string; language?: string; duration?: number; error?: string };
  if (!response.ok) throw new Error(data.error || `Speech-to-text failed (${response.status})`);
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  if (!text) throw new Error('Speech-to-text returned no transcript');
  return { text, language: data.language, duration: data.duration };
}
