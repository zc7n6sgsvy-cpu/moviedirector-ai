import { copyFile } from 'fs/promises';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { renderLayerStackPreview } from '@/lib/editor/ffmpeg-finisher';
import { parseEditLayer, parseFinishing, parseVideoAnalysisIR, type EditLayer } from '@/lib/editor/types';
import { resolveExecution } from '@/lib/editor/v2v-adapters';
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
  fileToBase64,
} from '@/app/api/editor/shared';

export const maxDuration = 180;
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const limited = await editorRateLimit(req, 'apply', 20);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Rate limit exceeded', retryAfterSec: limited.retryAfterSec }, { status: 429 });
  }

  const workDir = await createEditorWorkDir('apply');
  try {
    const parsed = await readApplyRequest(req, workDir);
    const analysis = parseVideoAnalysisIR(parsed.analysis);
    if (!analysis.ok) return NextResponse.json({ error: analysis.error }, { status: 400 });
    // `layers` (optional) carries the full edit stack so the preview keeps every
    // enabled edit. Older clients that send only `layer` keep the single-layer path.
    const stackInput = Array.isArray(parsed.layers) ? parsed.layers.slice(0, 64) : null;
    const stack: EditLayer[] = [];
    if (stackInput) {
      for (const raw of stackInput) {
        const item = parseEditLayer(raw, analysis.value.durationSec);
        if (item.ok) stack.push(item.value);
      }
    }
    const layerRaw = parsed.layer ?? (stackInput ? stack[stack.length - 1] : undefined);
    const layer = parseEditLayer(layerRaw, analysis.value.durationSec);
    if (!layer.ok) return NextResponse.json({ error: layer.error }, { status: 400 });
    const renderStack = stackInput ? stack : [layer.value];

    const execution = resolveExecution(layer.value.operation, layer.value.prompt);
    if (execution.mode !== 'local_ffmpeg') {
      return NextResponse.json({
        status: execution.mode === 'preview_simulation' ? 'preview_simulation' : 'live_model_ready',
        executionMode: execution.mode,
        executionBadge: execution.badge,
        vendorPayload: execution.vendorPayload,
        message:
          execution.mode === 'preview_simulation'
            ? 'Generative swap is preview-only until the vendor API key is configured. No fake pixels were rendered.'
            : 'Live model is configured. Confirm spend to run the vendor V2V job. A keyframe preview plate is required before the full pass.',
        layer: layer.value,
      });
    }

    const preview = await ffmpegOrPreviewResponse();
    if (preview) return preview;

    const outputPath = await renderLayerStackPreview({
      sourcePath: parsed.filePath,
      workDir,
      analysis: analysis.value,
      layers: renderStack,
      finishing: parsed.finishing ? parseFinishing(parsed.finishing) : undefined,
    });
    return NextResponse.json({
      status: 'ok',
      executionMode: 'local_ffmpeg',
      executionBadge: execution.badge,
      mimeType: 'video/mp4',
      outputBase64: await fileToBase64(outputPath),
      layer: layer.value,
    });
  } catch (err) {
    return errorResponse(err);
  } finally {
    await cleanupWorkDir(workDir);
  }
}

async function readApplyRequest(
  req: NextRequest,
  workDir: string
): Promise<{ filePath: string; analysis: unknown; layer?: unknown; layers?: unknown; finishing?: unknown }> {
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
      filePath = await copyUrl(workDir, String(form.get('url') || form.get('clip') || ''));
    }
    return {
      filePath,
      analysis: JSON.parse(String(form.get('analysis') || '{}')),
      layer: form.get('layer') ? JSON.parse(String(form.get('layer'))) : undefined,
      layers: form.get('layers') ? JSON.parse(String(form.get('layers'))) : undefined,
      finishing: form.get('finishing') ? JSON.parse(String(form.get('finishing'))) : undefined,
    };
  }

  const body = (await req.json()) as Record<string, unknown>;
  const filePath =
    body.sample === true || body.sample === '1'
      ? await copySample(workDir)
      : await copyUrl(workDir, String(body.url || body.clip || body.sourceUrl || ''));
  return { filePath, analysis: body.analysis, layer: body.layer, layers: body.layers, finishing: body.finishing };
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
