import { sanitizeTtsText } from '@/lib/voice-critique';
export type VideoMode = 'text-to-video' | 'image-to-video' | 'reference-to-video' | 'extend-video';

/** xAI Imagine Video 1.5 — Continuity Lock / Multi-Plate Asset Rig cap */
export const MAX_VIDEO_REFERENCE_IMAGES = 14;
/** Preset voices per request on grok-imagine-video-1.5 */
export const MAX_VIDEO_REFERENCE_VOICES = 3;
export const MAX_VIDEO_KEYFRAMES = 4;

export type GenerateVideoInput = {
  prompt: string;
  mode?: VideoMode;
  imageUrl?: string;
  imageFileId?: string;
  lastFrameUrl?: string;
  lastFrameFileId?: string;
  videoUrl?: string;
  /** Up to 14 public HTTPS image URLs for reference-to-video on 1.5 */
  referenceImageUrls?: string[];
  referenceImages?: Array<{ url?: string; fileId?: string }>;
  /**
   * Preset TTS voice ids (ara, eve, leo, rex, sal…) for reference-to-video.
   * xAI maps these as <AUDIO_0>… in the prompt. Custom clip upload is partner-only.
   */
  referenceVoiceIds?: string[];
  keyframes?: Array<{ imageUrl: string; timestampSec: number }>;
  duration?: number;
  aspectRatio?: string;
  resolution?: string;
  model?: string;
  quality?: 'draft' | 'final';
};

type VideoJobResult = {
  url: string;
  duration?: number;
  model?: string;
};

function getApiKey() {
  const key = process.env.XAI_API_KEY;
  if (!key) throw new Error('XAI_API_KEY is not configured');
  return key;
}

export async function generateVideo(input: GenerateVideoInput): Promise<VideoJobResult> {
  const { generateVideoWithProvider } = await import('@/lib/video');
  const result = await generateVideoWithProvider({
    prompt: input.prompt,
    mode: input.mode,
    imageUrl: input.imageUrl,
    imageFileId: input.imageFileId,
    lastFrameUrl: input.lastFrameUrl,
    lastFrameFileId: input.lastFrameFileId,
    videoUrl: input.videoUrl,
    referenceImageUrls: input.referenceImageUrls,
    referenceImages: input.referenceImages,
    referenceVoiceIds: input.referenceVoiceIds,
    keyframes: input.keyframes,
    duration: input.duration,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    model: input.model,
    quality: input.quality,
  });
  return { url: result.url, duration: result.duration, model: result.model };
}

export async function generateImage(prompt: string, aspectRatio = '16:9'): Promise<{ url: string }> {
  const response = await fetch('https://api.x.ai/v1/images/generations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model: process.env.XAI_IMAGE_MODEL || 'grok-imagine-image',
      prompt,
      n: 1,
      aspect_ratio: aspectRatio,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.error || 'Image generation failed');
  }

  const url = data.data?.[0]?.url || data.url;
  if (!url) throw new Error('No image URL returned from xAI');
  return { url };
}

export type EditImageOptions = {
  aspectRatio?: string;
  /**
   * continuity: single-image edit FIRST (best for "don't invent extras").
   * multi: try multi-ref first (bridges / compositing).
   * auto: multi if 2+ urls else single.
   */
  strategy?: 'continuity' | 'multi' | 'auto';
};

/**
 * Image edit / multi-image edit — critical for continuity bridges.
 * NEVER falls back to text-to-image (that invents unrelated scenes).
 * @see https://docs.x.ai/developers/model-capabilities/images/editing
 */
export async function editImage(
  prompt: string,
  imageUrls: string[],
  aspectRatioOrOpts: string | EditImageOptions = '16:9'
): Promise<{ url: string; mode: string }> {
  const opts: EditImageOptions =
    typeof aspectRatioOrOpts === 'string'
      ? { aspectRatio: aspectRatioOrOpts, strategy: 'auto' }
      : aspectRatioOrOpts;
  const aspectRatio = opts.aspectRatio || '16:9';
  const strategy = opts.strategy || 'auto';

  // Hard cap 3 per xAI docs — extra refs increase remix/invention
  const urls = [
    ...new Set(imageUrls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))),
  ].slice(0, 3);
  if (!urls.length) {
    throw new Error('editImage requires at least one public image URL (neighbor frames)');
  }

  const model =
    process.env.XAI_IMAGE_EDIT_MODEL ||
    process.env.XAI_IMAGE_MODEL ||
    'grok-imagine-image';

  const imgObj = (url: string) => ({ url, type: 'image_url' as const });

  const singleA = {
    mode: 'single-from-A',
    body: {
      model,
      prompt,
      image: imgObj(urls[0]),
      n: 1,
      aspect_ratio: aspectRatio,
    },
  };
  const multiArray =
    urls.length >= 2
      ? {
          mode: 'multi-image-array',
          body: {
            model,
            prompt,
            image: urls.map(imgObj),
            n: 1,
            aspect_ratio: aspectRatio,
          },
        }
      : null;
  const multiKey =
    urls.length >= 2
      ? {
          mode: 'multi-images-key',
          body: {
            model,
            prompt,
            images: urls.map(imgObj),
            n: 1,
            aspect_ratio: aspectRatio,
          },
        }
      : null;
  const singleB =
    urls.length >= 2
      ? {
          mode: 'single-from-B',
          body: {
            model,
            prompt: `Ground this edit in the provided frame. ${prompt}`,
            image: imgObj(urls[1]),
            n: 1,
            aspect_ratio: aspectRatio,
          },
        }
      : null;

  // Continuity: surgical single-base edit first — multi-ref often invents extras
  const preferSingle = strategy === 'continuity' || (strategy === 'auto' && urls.length === 1);
  const attempts: { mode: string; body: Record<string, unknown> }[] = [];
  if (preferSingle) {
    attempts.push(singleA);
    if (multiArray) attempts.push(multiArray);
    if (multiKey) attempts.push(multiKey);
    if (singleB) attempts.push(singleB);
  } else {
    if (multiArray) attempts.push(multiArray);
    if (multiKey) attempts.push(multiKey);
    attempts.push(singleA);
    if (singleB) attempts.push(singleB);
  }

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const response = await fetch('https://api.x.ai/v1/images/edits', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${getApiKey()}`,
        },
        body: JSON.stringify(attempt.body),
      });
      const data = await response.json();
      if (!response.ok) {
        const msg = data?.error?.message || data?.error || response.statusText;
        errors.push(`${attempt.mode}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
        continue;
      }
      const url = data.data?.[0]?.url || data.url;
      if (!url) {
        errors.push(`${attempt.mode}: no url in response`);
        continue;
      }
      return { url, mode: attempt.mode };
    } catch (e) {
      errors.push(`${attempt.mode}: ${e instanceof Error ? e.message : 'network'}`);
    }
  }

  throw new Error(
    `Image edit failed for all modes (will NOT invent a new scene via text-only). ${errors.join(' · ')}`
  );
}

/** Built-in xAI TTS voice ids (original performers — not celebrity clones). */
export const XAI_TTS_VOICES = [
  { id: 'ara', label: 'Ara', hint: 'Warm, clear' },
  { id: 'eve', label: 'Eve', hint: 'Bright, expressive' },
  { id: 'leo', label: 'Leo', hint: 'Grounded, male-leaning' },
  { id: 'rex', label: 'Rex', hint: 'Deep, steady' },
  { id: 'sal', label: 'Sal', hint: 'Soft, intimate' },
] as const;

/**
 * Vision / image understanding — used to discover cast & sets from a generated frame.
 * @see https://docs.x.ai/developers/model-capabilities/images/understanding
 */
export async function analyzeImage(
  imageUrl: string,
  textPrompt: string,
  model = process.env.XAI_VISION_MODEL || 'grok-4'
): Promise<string> {
  const response = await fetch('https://api.x.ai/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_image', image_url: imageUrl, detail: 'high' },
            { type: 'input_text', text: textPrompt },
          ],
        },
      ],
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    // Fallback: chat completions style some deployments use
    const chatRes = await fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${getApiKey()}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: imageUrl } },
              { type: 'text', text: textPrompt },
            ],
          },
        ],
        temperature: 0.3,
      }),
    });
    const chatData = await chatRes.json();
    if (!chatRes.ok) {
      throw new Error(
        data?.error?.message ||
          chatData?.error?.message ||
          'Image analysis failed'
      );
    }
    return chatData.choices?.[0]?.message?.content || '';
  }

  // Responses API: output text can be nested
  if (typeof data.output_text === 'string') return data.output_text;
  if (Array.isArray(data.output)) {
    const parts: string[] = [];
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if (c?.type === 'output_text' && c.text) parts.push(c.text);
          if (c?.text) parts.push(c.text);
        }
      }
      if (typeof item?.text === 'string') parts.push(item.text);
    }
    if (parts.length) return parts.join('\n');
  }
  if (data.choices?.[0]?.message?.content) return data.choices[0].message.content;
  return JSON.stringify(data);
}

/** Cheap text completion for scene expand from script (no image). */
export async function completeText(
  system: string,
  user: string,
  model = process.env.XAI_TEXT_MODEL || 'grok-4'
): Promise<string> {
  const response = await fetch('https://api.x.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.7,
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.error || 'Text completion failed');
  }
  return data.choices?.[0]?.message?.content || '';
}

export type GenerateSpeechInput = {
  text: string;
  voice?: string;
  /** BCP-47 language code or "auto" (defaults to "auto") */
  language?: string;
  /** Optional speech speed multiplier (0.7 to 1.5, defaults to 1.0) */
  speed?: number;
  /** Metadata only — never prepended to spoken text (xAI TTS reads non-tag prose aloud). */
  styleHint?: string;
};

/**
 * xAI Text-to-Speech → audio bytes (mp3).
 * @see https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
 */
export async function generateSpeech(input: GenerateSpeechInput): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  // Strip unspoken stage directions like (whispering) or *sighs* (xAI reads them aloud)
  // while keeping the verified xAI inline/wrapping speech tags. styleHint is never prepended.
  const text = sanitizeTtsText(input.text).sanitized;
  if (!text) throw new Error('text required for speech');

  const voice = input.voice || 'ara';
  const body: Record<string, unknown> = {
    text,
    voice_id: voice,
    language: input.language || 'auto',
  };
  if (typeof input.speed === 'number' && Number.isFinite(input.speed)) {
    body.speed = Math.min(1.5, Math.max(0.7, input.speed));
  }

  const response = await fetch('https://api.x.ai/v1/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let message = 'Speech generation failed';
    try {
      const err = await response.json();
      message = err?.error?.message || err?.error || message;
    } catch {
      message = (await response.text()) || message;
    }
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type') || 'audio/mpeg';
  const arrayBuffer = await response.arrayBuffer();
  return { buffer: Buffer.from(arrayBuffer), contentType };
}