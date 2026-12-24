/**
 * Shared server helpers for /api/tts and /api/dub.
 * Billing reuses chargeCredits / refundCredits exactly like /api/generate/speech.
 */

import { put } from '@vercel/blob';
import { generateSpeech } from '@/lib/xai';

export type SynthResult = { buffer: Buffer; contentType: string };
export type SpeechSynth = (input: { text: string; voice?: string; styleHint?: string }) => Promise<SynthResult>;

let synthOverride: SpeechSynth | null = null;

/** Test-only: stub the xAI call so verification never spends live credits. */
export function __setSpeechSynthForTests(fn: SpeechSynth | null) {
  if (process.env.NODE_ENV !== 'test' && !process.env.VOICE_TEST_STUB) {
    throw new Error('Speech synth override is test-only');
  }
  synthOverride = fn;
}

export async function synthesizeSpeech(input: { text: string; voice?: string; styleHint?: string }) {
  return (synthOverride || generateSpeech)(input);
}

export async function persistVoiceAudio(
  buffer: Buffer,
  contentType: string,
  pathname: string
): Promise<{ audioUrl: string; persisted: boolean }> {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: contentType || 'audio/mpeg',
      addRandomSuffix: true,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    return { audioUrl: blob.url, persisted: true };
  }
  return { audioUrl: `data:${contentType || 'audio/mpeg'};base64,${buffer.toString('base64')}`, persisted: false };
}

export const NON_SPEAKING_MESSAGE =
  'This character is marked non-speaking, so no dialogue or dub was generated. Turn off the non-speaking lock to give them a voice.';
