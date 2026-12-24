import { copyFile, readFile, rm } from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/rate-limit';
import { ffmpegAvailable } from '@/lib/editor/ffmpeg-runtime';
import {
  SAMPLE_CLIP_PUBLIC_PATH,
  createEditorWorkDir,
  downloadHttpsToWorkDir,
  isAllowedEditorUrl,
  resolvePublicMediaPath,
  validateEditorUpload,
  writeUploadToWorkDir,
} from '@/lib/editor/safe-io';
import { parseVideoAnalysisIR, type VideoAnalysisIR } from '@/lib/editor/types';

export const EDITOR_WORKER_NOTE =
  'Server video rendering is not available on this host right now. Browser Preview mode can still load clips, detect shots, and plan edits.';

export const CLIENT_PREVIEW_MESSAGE =
  'Browser Preview mode is active while server video rendering is unavailable. Your edit plan is saved.';

export async function editorRateLimit(req: NextRequest, bucket: string, limit = 30) {
  return rateLimit(`editor:${bucket}:${clientIp(req)}`, limit, 10 * 60 * 1000);
}

export async function ffmpegOrPreviewResponse(): Promise<NextResponse | null> {
  const ok = await ffmpegAvailable();
  if (ok) return null;
  // HTTP 200 on purpose: the editor handles this as a graceful Browser Preview
  // fallback, so the browser never logs a failed request.
  return NextResponse.json(
    {
      ok: false,
      status: 'client_preview_only',
      ffmpeg: false,
      previewFallback: true,
      message: CLIENT_PREVIEW_MESSAGE,
      workerNote: EDITOR_WORKER_NOTE,
    },
    { status: 200 }
  );
}

export async function resolveEditorSource(opts: {
  req: NextRequest;
  workDir: string;
}): Promise<{ filePath: string; clipId: string; title: string; sourceUrl: string }> {
  const contentType = opts.req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    const form = await opts.req.formData();
    const file = form.get('file');
    const sample = String(form.get('sample') || '') === '1';
    const url = String(form.get('url') || form.get('clip') || '');
    if (file instanceof File) {
      const check = validateEditorUpload(file);
      if (!check.ok) throw Object.assign(new Error(check.error), { status: 400 });
      const bytes = Buffer.from(await file.arrayBuffer());
      const filePath = await writeUploadToWorkDir(opts.workDir, bytes, file.name || 'upload.mp4');
      return { filePath, clipId: 'upload', title: file.name || 'Uploaded clip', sourceUrl: '' };
    }
    if (sample) {
      return copyPublicSample(opts.workDir);
    }
    if (url) return copyAllowedUrl(opts.workDir, url);
    throw Object.assign(new Error('Provide a video file, sample=1, or an allowlisted clip URL'), { status: 400 });
  }

  const body = (await opts.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.sample === true || body.sample === '1') return copyPublicSample(opts.workDir);
  const url = String(body.url || body.clip || body.sourceUrl || '');
  if (url) return copyAllowedUrl(opts.workDir, url);
  throw Object.assign(new Error('Provide sample, url, or a multipart video upload'), { status: 400 });
}

async function copyPublicSample(workDir: string) {
  const publicDir = path.join(process.cwd(), 'public');
  const src = resolvePublicMediaPath(SAMPLE_CLIP_PUBLIC_PATH, publicDir);
  if (!src) throw Object.assign(new Error('Sample clip is not allowlisted'), { status: 500 });
  const dest = path.join(workDir, 'sample-clip.mp4');
  await copyFile(src, dest);
  return { filePath: dest, clipId: 'sample-clip', title: 'Sample Clip', sourceUrl: SAMPLE_CLIP_PUBLIC_PATH };
}

async function copyAllowedUrl(workDir: string, url: string) {
  if (!isAllowedEditorUrl(url)) {
    throw Object.assign(new Error('Clip URL must be https or an allowlisted studio sample path'), { status: 400 });
  }
  if (url.startsWith('/')) {
    const publicDir = path.join(process.cwd(), 'public');
    const src = resolvePublicMediaPath(url.split('?')[0], publicDir) || safeGeneratedPath(publicDir, url);
    if (!src) throw Object.assign(new Error('Local clip path is not allowlisted'), { status: 400 });
    const dest = path.join(workDir, 'source.mp4');
    await copyFile(src, dest);
    return { filePath: dest, clipId: 'local-clip', title: path.basename(src), sourceUrl: url };
  }
  const dest = path.join(workDir, 'source.mp4');
  await downloadHttpsToWorkDir(url, dest);
  return { filePath: dest, clipId: 'remote-clip', title: 'Project clip', sourceUrl: url };
}

function safeGeneratedPath(publicDir: string, url: string): string | null {
  const clean = url.split('?')[0];
  if (!clean.startsWith('/generated/') || clean.includes('..')) return null;
  const resolved = path.resolve(publicDir, `.${clean}`);
  if (!resolved.startsWith(path.resolve(publicDir) + path.sep)) return null;
  return resolved;
}

export function parseAnalysisField(raw: unknown): VideoAnalysisIR {
  const parsed = parseVideoAnalysisIR(typeof raw === 'string' ? JSON.parse(raw) : raw);
  if (!parsed.ok) throw Object.assign(new Error(parsed.error), { status: 400 });
  return parsed.value;
}

export async function fileToBase64(filePath: string): Promise<string> {
  const buf = await readFile(/*turbopackIgnore: true*/ filePath);
  return buf.toString('base64');
}

export async function cleanupWorkDir(workDir: string) {
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
}

export function errorResponse(err: unknown) {
  const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) || 500 : 500;
  if (status >= 500) {
    console.error('[editor] unexpected error:', err);
    return NextResponse.json({ error: 'Editor request failed' }, { status });
  }
  const message = err instanceof Error ? err.message : 'Editor request failed';
  return NextResponse.json({ error: message }, { status });
}

export { createEditorWorkDir };
