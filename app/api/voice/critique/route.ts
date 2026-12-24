import { NextRequest, NextResponse } from 'next/server';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { requireAuth } from '@/lib/auth';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import {
  critiqueAudioBuffer,
  critiqueScriptEmotion,
  NEXT_STEP_TEXT,
  type CritiqueStatus,
  type VoiceAudioSource,
} from '@/lib/voice-critique';

export const runtime = 'nodejs';
export const maxDuration = 30;

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const MAX_TEXT_CHARS = 5_000;

function isPrivateIpv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return true;
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind !== 6) return true;
  const v6 = ip.toLowerCase();
  if (v6 === '::' || v6 === '::1') return true;
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  const hexMapped = v6.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return isPrivateIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
  }
  if (/^f[cd]/.test(v6)) return true; // unique local
  if (/^fe[89ab]/.test(v6)) return true; // link-local
  if (/^ff/.test(v6)) return true; // multicast
  if (v6.startsWith('64:ff9b:')) return true;
  return false;
}

/** Strict public-HTTPS check: scheme, credentials, localhost names, IP literals, then DNS. */
export async function assertPublicHttpsUrl(raw: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  if (typeof raw !== 'string' || raw.length > 2000) return { ok: false, error: 'Invalid audioUrl' };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'Invalid audioUrl' };
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'audioUrl must be a public https URL' };
  if (url.username || url.password) return { ok: false, error: 'audioUrl must not contain credentials' };
  if (url.port && url.port !== '443') return { ok: false, error: 'audioUrl must use the default https port' };
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'audioUrl host is not allowed' };
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) return { ok: false, error: 'audioUrl host is not allowed' };
    return { ok: true, url };
  }
  try {
    const addrs = await lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
      return { ok: false, error: 'audioUrl host is not allowed' };
    }
  } catch {
    return { ok: false, error: 'audioUrl host could not be resolved' };
  }
  return { ok: true, url };
}

async function readCapped(res: Response): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_AUDIO_BYTES) throw new Error('AUDIO_TOO_LARGE');
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_AUDIO_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error('AUDIO_TOO_LARGE');
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/** Download audio with manual redirect following; every hop is re-validated. */
async function fetchAudio(rawUrl: string): Promise<Uint8Array> {
  let current = rawUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await assertPublicHttpsUrl(current);
      if (!check.ok) throw new Error('UNSAFE_URL:' + check.error);
      const res = await fetch(check.url, { redirect: 'manual', signal: controller.signal });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('FETCH_FAILED');
        current = new URL(loc, check.url).toString();
        continue;
      }
      if (!res.ok) throw new Error('FETCH_FAILED');
      return await readCapped(res);
    }
    throw new Error('TOO_MANY_REDIRECTS');
  } finally {
    clearTimeout(timer);
  }
}

function decodeDataAudioUrl(raw: string): Uint8Array | null {
  const m = raw.match(/^data:audio\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i);
  if (!m) return null;
  if (m[1].length > Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 4) throw new Error('AUDIO_TOO_LARGE');
  return new Uint8Array(Buffer.from(m[1], 'base64'));
}

const STATUS_RANK: Record<CritiqueStatus, number> = { pass: 0, review: 1, regen_recommended: 2 };

function str(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

/**
 * POST /api/voice/critique — zero-cost voice critique (no paid API calls, no credit charges).
 * Body (audio): { audioUrl, source?: 'tts_dub' | 'video_audio', text?, expectedEmotion?, isRobotCharacter?, projectId?, shotId? }
 * Body (script-only pre-render check): { text, expectedEmotion?, isRobotCharacter?, sceneLines? }
 */
export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const limited = await rateLimit('voice-critique:' + auth.userId + ':' + clientIp(req), 120, 60 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const audioUrl = str(body.audioUrl, 30 * 1024 * 1024);
  const text = str(body.text, MAX_TEXT_CHARS);
  const expectedEmotion = str(body.expectedEmotion, 40);
  const isRobotCharacter = body.isRobotCharacter === true;
  const source: VoiceAudioSource = body.source === 'video_audio' ? 'video_audio' : 'tts_dub';
  const projectId = str(body.projectId, 40);
  const shotId = str(body.shotId, 80);
  const sceneLines = Array.isArray(body.sceneLines)
    ? body.sceneLines.filter((l): l is string => typeof l === 'string').slice(0, 50).map((l) => l.slice(0, 1000))
    : undefined;

  if (!audioUrl && !text) {
    return NextResponse.json({ error: 'audioUrl or text required' }, { status: 400 });
  }

  if (projectId) {
    const { default: dbConnect } = await import('@/lib/mongodb');
    const { verifyProjectAccess } = await import('@/lib/project-auth');
    await dbConnect();
    const access = await verifyProjectAccess(auth.userId, projectId);
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const scriptCheck = text ? critiqueScriptEmotion({ text, expectedEmotion, isRobotCharacter, sceneLines }) : null;

  if (!audioUrl) {
    const status = scriptCheck!.status;
    return NextResponse.json({
      available: true,
      mode: 'script',
      status,
      verdict: status,
      roboticScore: null,
      emotionMatchScore: null,
      recommendedAction: status === 'pass' ? 'keep' : 'adjust_tags',
      nextStep: status === 'pass' ? NEXT_STEP_TEXT.keep : 'Fix the line text or add expressive speech tags before generating.',
      reasons: scriptCheck!.reasons,
      metrics: null,
      scriptCheck,
      projectId: projectId || null,
      shotId: shotId || null,
    });
  }

  let bytes: Uint8Array;
  try {
    if (/^data:/i.test(audioUrl)) {
      const decoded = decodeDataAudioUrl(audioUrl);
      if (!decoded) return NextResponse.json({ error: 'audioUrl data URL must be base64 audio' }, { status: 400 });
      bytes = decoded;
    } else {
      const check = await assertPublicHttpsUrl(audioUrl);
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });
      bytes = await fetchAudio(audioUrl);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'AUDIO_TOO_LARGE') return NextResponse.json({ error: 'Audio exceeds 25 MB limit' }, { status: 413 });
    if (msg.startsWith('UNSAFE_URL:')) return NextResponse.json({ error: msg.slice('UNSAFE_URL:'.length) }, { status: 400 });
    return NextResponse.json({ error: 'Could not download audio for critique' }, { status: 422 });
  }

  const audio = await critiqueAudioBuffer(bytes, { expectedEmotion, isRobotCharacter, source });
  if (!audio.available) {
    return NextResponse.json({
      available: false,
      mode: 'audio',
      reason: audio.reason,
      status: scriptCheck?.status ?? null,
      verdict: scriptCheck?.status ?? null,
      scriptCheck,
      source,
    });
  }

  let status = audio.status;
  if (scriptCheck && STATUS_RANK[scriptCheck.status] > STATUS_RANK[status]) status = scriptCheck.status;
  const reasons = [...audio.reasons, ...(scriptCheck?.reasons || [])];
  return NextResponse.json({
    available: true,
    mode: 'audio',
    decodedVia: audio.decodedVia,
    status,
    verdict: status,
    roboticScore: audio.roboticScore,
    emotionMatchScore: audio.emotionMatchScore,
    recommendedAction: audio.recommendedAction,
    nextStep: audio.nextStep,
    reasons,
    metrics: audio.metrics,
    expectedEmotion: audio.expectedEmotion,
    source,
    scriptCheck,
    projectId: projectId || null,
    shotId: shotId || null,
  });
}
