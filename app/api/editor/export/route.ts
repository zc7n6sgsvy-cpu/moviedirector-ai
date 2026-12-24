import { copyFile } from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security-log';
import { finishEditorExport, type ExportKind } from '@/lib/editor/ffmpeg-finisher';
import { parseEditorProjectState } from '@/lib/editor/types';
import { deliverEditorOutput, streamEditorFileResponse, wantsStreamDelivery } from '@/lib/editor/media-delivery';
import { normalizeBrandWatermark } from '@/lib/brand-watermark';
import {
  SAMPLE_CLIP_PUBLIC_PATH,
  downloadHttpsToWorkDir,
  isAllowedEditorUrl,
  resolvePublicMediaPath,
  validateEditorUpload,
  writeUploadToWorkDir,
} from '@/lib/editor/safe-io';
import {
  cleanupWorkDir,
  createEditorWorkDir,
  editorRateLimit,
  errorResponse,
  ffmpegOrPreviewResponse,
} from '@/app/api/editor/shared';

export const maxDuration = 300;
export const runtime = 'nodejs';

const KINDS = new Set(['master', '16:9', '2.35:1', '9:16', 'split_compare']);

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) {
    logSecurityEvent('auth_missing', { route: '/api/editor/export', reason: 'unauthorized' });
    return NextResponse.json({ error: 'Sign in required to use the Native Editor.' }, { status: auth.status });
  }
  const limited = await editorRateLimit(req, 'export', 12);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }
  const preview = await ffmpegOrPreviewResponse();
  if (preview) return preview;

  const workDir = await createEditorWorkDir('export');
  // When the MP4 is streamed, the work dir is removed only after the stream ends.
  let deferCleanup = false;
  try {
    const parsed = await readExportRequest(req, workDir);
    const state = parseEditorProjectState(parsed.state);
    if (!state.ok) return NextResponse.json({ error: state.error }, { status: 400 });
    const kind = (KINDS.has(parsed.kind) ? parsed.kind : 'master') as ExportKind;
    const result = await finishEditorExport({
      sourcePath: parsed.filePath,
      workDir,
      state: state.value,
      kind,
      watermark: parsed.watermark ? normalizeBrandWatermark(parsed.watermark) : null,
    });
    const delivery = await deliverEditorOutput({
      filePath: result.outputPath,
      filenamePrefix: `editor-export-${String(result.kind).replace(':', 'x')}`,
      mimeType: 'video/mp4',
      preferStream: wantsStreamDelivery(req),
    });
    const base = {
      status: 'ok',
      kind: result.kind,
      width: result.width,
      height: result.height,
      mimeType: 'video/mp4',
      sizeBytes: delivery.sizeBytes,
    };
    if (delivery.mode === 'stream') {
      deferCleanup = true;
      return streamEditorFileResponse({
        filePath: delivery.filePath,
        sizeBytes: delivery.sizeBytes,
        mimeType: delivery.mimeType,
        filename: `moviedirector-edit-${String(result.kind).replace(':', 'x')}.mp4`,
        meta: { ...base, delivery: 'stream' },
        onDone: () => cleanupWorkDir(workDir),
      });
    }
    return NextResponse.json({
      ...base,
      delivery: delivery.mode,
      ...(delivery.mode === 'blob' ? { outputUrl: delivery.outputUrl } : { outputBase64: delivery.outputBase64 }),
    });
  } catch (err) {
    return errorResponse(err);
  } finally {
    if (!deferCleanup) await cleanupWorkDir(workDir);
  }
}

async function readExportRequest(req: NextRequest, workDir: string) {
  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    let filePath = '';
    if (file instanceof File) {
      const check = validateEditorUpload(file);
      if (!check.ok) throw Object.assign(new Error(check.error), { status: 400 });
      filePath = await writeUploadToWorkDir(workDir, Buffer.from(await file.arrayBuffer()), file.name || 'upload.mp4');
    } else if (String(form.get('sample') || '') === '1') {
      filePath = await copySample(workDir);
    } else {
      filePath = await copyUrl(workDir, String(form.get('url') || ''));
    }
    return {
      filePath,
      kind: String(form.get('kind') || 'master'),
      state: JSON.parse(String(form.get('state') || '{}')),
      watermark: form.get('watermark') ? JSON.parse(String(form.get('watermark'))) : undefined,
    };
  }
  const body = (await req.json()) as Record<string, unknown>;
  const filePath =
    body.sample === true || body.sample === '1'
      ? await copySample(workDir)
      : await copyUrl(workDir, String(body.url || body.clip || body.sourceUrl || ''));
  return {
    filePath,
    kind: String(body.kind || 'master'),
    state: body.state || body,
    watermark: body.watermark,
  };
}

async function copySample(workDir: string) {
  const src = resolvePublicMediaPath(SAMPLE_CLIP_PUBLIC_PATH, path.join(process.cwd(), 'public'));
  if (!src) throw Object.assign(new Error('Sample clip missing'), { status: 500 });
  const dest = path.join(workDir, 'sample-clip.mp4');
  await copyFile(src, dest);
  return dest;
}

async function copyUrl(workDir: string, url: string) {
  if (!url) throw Object.assign(new Error('Provide a video file, sample, or clip URL'), { status: 400 });
  if (!isAllowedEditorUrl(url)) throw Object.assign(new Error('Clip URL is not allowlisted'), { status: 400 });
  const dest = path.join(workDir, 'source.mp4');
  if (url.startsWith('/')) {
    const src = resolvePublicMediaPath(url.split('?')[0], path.join(process.cwd(), 'public'));
    if (!src) throw Object.assign(new Error('Local clip path is not allowlisted'), { status: 400 });
    await copyFile(src, dest);
    return dest;
  }
  await downloadHttpsToWorkDir(url, dest);
  return dest;
}
