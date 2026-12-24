/**
 * Render.com worker — stitches Grok clips into one MP4 via FFmpeg.
 * Set env: MONGODB_URI, RENDER_WORKER_SECRET, BLOB_READ_WRITE_TOKEN, MOVIEDIRECTOR_API_URL
 */
import http from 'http';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { put } from '@vercel/blob';
import { downloadFile, stitchClips } from './stitch.mjs';
import { buildWorkerTimeline, mixWorkerSoundtrack } from './soundtrack-mix.mjs';

const execFileAsync = promisify(execFile);
const PORT = process.env.PORT || 10000;
const SECRET = process.env.RENDER_WORKER_SECRET || '';

if (!SECRET) {
  console.error('RENDER_WORKER_SECRET must be set — refusing to start');
  process.exit(1);
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function shouldApplyWatermark(settings, override) {
  if (override === 'off' || override === false) return false;
  if (!settings?.imageUrl || typeof settings.imageUrl !== 'string' || !settings.imageUrl.startsWith('https://')) {
    return false;
  }
  if (override === 'on' || override === true) return true;
  return settings.enabled !== false;
}

function watermarkFilter(settings, width, height) {
  const scale = clamp(settings.scale, 0.08, 0.3, 0.15);
  const opacity = clamp(settings.opacity, 0.15, 1, 0.75);
  const position = ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(settings.position)
    ? settings.position
    : 'bottom-right';
  const markWidth = Math.max(8, Math.round(width * scale));
  const margin = Math.max(16, Math.round(Math.min(width, height) * 0.03));
  const x = position.endsWith('right') ? `W-w-${margin}` : String(margin);
  const y = position.startsWith('bottom') ? `H-h-${margin}` : String(margin);
  return `[1:v]scale=${markWidth}:-1,format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}[wm];[0:v][wm]overlay=${x}:${y}:format=auto`;
}

async function applyBrandWatermark(workDir, inputPath, settings, override, plan) {
  const snapshot = { watermarkApplied: false };
  if (!shouldApplyWatermark(settings, override)) {
    return { outputPath: inputPath, snapshot };
  }
  const width = Number(plan?.width) || 1920;
  const height = Number(plan?.height) || 1080;
  const watermarkPath = path.join(workDir, 'brand-watermark');
  const markedPath = path.join(workDir, 'final-watermarked.mp4');
  try {
    await downloadFile(settings.imageUrl, watermarkPath);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-i',
      watermarkPath,
      '-filter_complex',
      watermarkFilter(settings, width, height),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'copy',
      markedPath,
    ]);
    return {
      outputPath: markedPath,
      snapshot: {
        watermarkApplied: true,
        watermarkPosition: settings.position || 'bottom-right',
        watermarkImageUrl: settings.imageUrl,
        watermarkOpacity: clamp(settings.opacity, 0.15, 1, 0.75),
        watermarkScale: clamp(settings.scale, 0.08, 0.3, 0.15),
      },
    };
  } catch (err) {
    console.warn('Brand watermark overlay skipped; finishing the episode render without the mark.', err?.message || err);
    return { outputPath: inputPath, snapshot };
  }
}

async function updateJob(jobId, payload) {
  const api = process.env.MOVIEDIRECTOR_API_URL;
  if (!api) return;
  await fetch(`${api.replace(/\/$/, '')}/api/render/${jobId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SECRET}`,
    },
    body: JSON.stringify(payload),
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method !== 'POST' || req.url !== '/render') {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const auth = req.headers.authorization || '';
  if (auth !== `Bearer ${SECRET}`) {
    res.writeHead(401);
    res.end('Unauthorized');
    return;
  }

  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', async () => {
    try {
      const parsed = JSON.parse(body);
      const { jobId, clipUrls, projectTitle, brandWatermark, watermark, assemblyPlan, masterEpisode, shots } = parsed;
      if (!jobId || !clipUrls?.length) throw new Error('jobId and clipUrls required');

      await updateJob(jobId, { status: 'processing', progress: 10 });

      const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'md-render-'));
      const outputPath = path.join(workDir, 'final.mp4');

      const stitched = await stitchClips(clipUrls, outputPath, workDir, {
        width: Number(assemblyPlan?.width) || 1920,
        height: Number(assemblyPlan?.height) || 1080,
        loudness: assemblyPlan?.loudness,
        segments: assemblyPlan?.segments,
        shots,
      });
      await updateJob(jobId, { status: 'processing', progress: 70 });

      let mixedPath = outputPath;
      if (assemblyPlan?.soundtrack) {
        const windows = buildWorkerTimeline(stitched.durations, assemblyPlan?.segments, shots);
        mixedPath = await mixWorkerSoundtrack({
          masterPath: outputPath,
          workDir,
          soundtrack: assemblyPlan.soundtrack,
          windows,
          fetchMedia: downloadFile,
        });
      }
      await updateJob(jobId, { status: 'processing', progress: 85 });

      const marked = masterEpisode
        ? await applyBrandWatermark(workDir, mixedPath, brandWatermark, watermark, assemblyPlan)
        : { outputPath: mixedPath, snapshot: { watermarkApplied: false } };

      const file = await fs.readFile(marked.outputPath);
      const blob = await put(`renders/${jobId}.mp4`, file, {
        access: 'public',
        contentType: 'video/mp4',
        addRandomSuffix: true,
      });

      await updateJob(jobId, {
        status: 'done',
        progress: 100,
        outputUrl: blob.url,
        ...marked.snapshot,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, outputUrl: blob.url, projectTitle, ...marked.snapshot }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Render failed';
      try {
        const parsed = JSON.parse(body || '{}');
        if (parsed.jobId) await updateJob(parsed.jobId, { status: 'failed', error: message, progress: 0 });
      } catch {}
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    }
  });
});

server.listen(PORT, () => {
  console.log(`MovieDirector render worker listening on ${PORT}`);
});
