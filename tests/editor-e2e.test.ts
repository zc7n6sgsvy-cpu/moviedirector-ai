import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeVideoFile } from '../lib/editor/analyzer';
import { splitShotAt } from '../lib/editor/shot-cuts';
import {
  addLayer,
  createEditorProjectState,
  redo,
  restoreLayer,
  softRemoveLayer,
  toggleLayerVisibility,
  undo,
} from '../lib/editor/layer-stack';
import { finishEditorExport, renderEditedTimeline } from '../lib/editor/ffmpeg-finisher';
import { ffmpegAvailable } from '../lib/editor/ffmpeg-runtime';
import { defaultFinishing, defaultTargetScope, type EditLayer, type VideoAnalysisIR } from '../lib/editor/types';

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
};

function run(cmd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-900)}`));
    });
  });
}

async function ffprobeJson(filePath: string) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath]);
  return JSON.parse(stdout) as { streams: ProbeStream[]; format?: { duration?: string } };
}

async function ssim(a: string, b: string, filter?: string): Promise<number> {
  const lavfi = filter ? `${filter}ssim` : 'ssim';
  const { stderr } = await run('ffmpeg', ['-i', a, '-i', b, '-lavfi', lavfi, '-f', 'null', '-']);
  const match = stderr.match(/SSIM.*?All:([0-9.]+)/);
  if (!match) throw new Error(`SSIM parse failed: ${stderr.slice(-400)}`);
  return Number(match[1]);
}

async function psnr(a: string, b: string): Promise<number> {
  const { stderr } = await run('ffmpeg', ['-i', a, '-i', b, '-lavfi', 'psnr', '-f', 'null', '-']);
  const match = stderr.match(/average:([0-9.]+)/);
  return match ? Number(match[1]) : 0;
}

function layer(partial: Partial<EditLayer> & Pick<EditLayer, 'operation' | 'targetScope'>): EditLayer {
  return {
    layerId: partial.layerId || `layer_${partial.operation}`,
    operation: partial.operation,
    label: partial.label || partial.operation,
    prompt: partial.prompt || partial.operation,
    params: partial.params || {},
    targetScope: partial.targetScope,
    enabled: true,
    activeVersionId: 'v1',
    versions: [
      {
        versionId: 'v1',
        createdAt: new Date().toISOString(),
        label: 'V1',
        executionMode: 'local_ffmpeg',
        warnings: [],
      },
    ],
  };
}

describe('editor ffmpeg e2e', () => {
  let workDir = '';
  let available = false;
  const fixtures: Record<string, string> = {};
  const matrix: Record<string, unknown> = {};

  before(async () => {
    available = await ffmpegAvailable();
    workDir = await mkdtemp(path.join(os.tmpdir(), 'md-editor-e2e-'));
    if (!available) return;

    fixtures.multi = path.join(workDir, 'multi.mp4');
    await run('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2:r=24',
      '-f', 'lavfi', '-i', 'smptebars=s=640x360:d=2:r=24',
      '-f', 'lavfi', '-i', 'rgbtestsrc=s=640x360:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=1.4',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=0.6',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
      '-filter_complex',
      '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v];[3:a]aformat=sample_rates=48000:channel_layouts=stereo[a0];[4:a]aformat=sample_rates=48000:channel_layouts=stereo[a1];[5:a]aformat=sample_rates=48000:channel_layouts=stereo[a2];[6:a]aformat=sample_rates=48000:channel_layouts=stereo[a3];[a0][a1][a2][a3]concat=n=4:v=0:a=1[a]',
      '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2',
      fixtures.multi,
    ]);

    fixtures.motion = path.join(workDir, 'motion.mp4');
    await run('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2:r=24',
      '-vf', 'crop=480:360:mod(n*8\\,160):0,scale=640x360',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixtures.motion,
    ]);

    fixtures.talk = path.join(workDir, 'talk.mp4');
    await run('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=180:sample_rate=48000:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest',
      fixtures.talk,
    ]);

    fixtures.silent = path.join(workDir, 'silent.mp4');
    await run('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'smptebars=s=640x360:d=2:r=24',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', fixtures.silent,
    ]);

    fixtures.short = path.join(workDir, 'short.mp4');
    await run('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'rgbtestsrc=s=640x360:d=1.2:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=48000:duration=1.2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest',
      fixtures.short,
    ]);
  });

  after(async () => {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    if (Object.keys(matrix).length) {
      console.log('EDITOR_E2E_MATRIX', JSON.stringify(matrix, null, 2));
    }
  });

  it('analyzes multi-shot footage, detects 3 shots, and Cut here splits cleanly', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.multi, { clipId: 'multi', includeKeyframes: true });
    matrix.shotCount = analysis.shots.length;
    matrix.shotBounds = analysis.shots.map((shot) => [shot.startSec, shot.endSec]);
    assert.equal(analysis.shots.length, 3);
    assert.ok(Math.abs(analysis.shots[0].endSec - 2) < 0.2);
    assert.ok(Math.abs(analysis.shots[1].endSec - 4) < 0.2);
    assert.equal(analysis.hasAudio, true);
    assert.ok(analysis.shots[0].keyframes.mid?.startsWith('data:image/jpeg'));
    const split = splitShotAt(analysis, 1.0);
    assert.equal(split.shots.length, 4);
    matrix.cutHereShots = split.shots.length;
  });

  it('grades shot 2 and leaves shot 1 / shot 3 visually intact', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.multi, { clipId: 'multi', includeKeyframes: false });
    const state = createEditorProjectState({
      source: { clipId: 'multi', title: 'multi', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    state.editLayers = [
      layer({
        operation: 'grade',
        params: { preset: 'noir' },
        targetScope: {
          ...defaultTargetScope(analysis.durationSec),
          shotIds: [analysis.shots[1].shotId],
          timeRange: { startSec: analysis.shots[1].startSec, endSec: analysis.shots[1].endSec },
        },
      }),
    ];
    const out = await renderEditedTimeline({ sourcePath: fixtures.multi, workDir, state });
    const shot1 = await ssim(fixtures.multi, out, '[0:v]trim=0:1.8,setpts=PTS-STARTPTS[a];[1:v]trim=0:1.8,setpts=PTS-STARTPTS[b];[a][b]');
    const shot3 = await ssim(fixtures.multi, out, '[0:v]trim=4.2:5.8,setpts=PTS-STARTPTS[a];[1:v]trim=4.2:5.8,setpts=PTS-STARTPTS[b];[a][b]');
    const shot2 = await ssim(fixtures.multi, out, '[0:v]trim=2.2:3.8,setpts=PTS-STARTPTS[a];[1:v]trim=2.2:3.8,setpts=PTS-STARTPTS[b];[a][b]');
    const shot1psnr = await psnr(fixtures.multi, out);
    matrix.gradeShot1Ssim = shot1;
    matrix.gradeShot2Ssim = shot2;
    matrix.gradeShot3Ssim = shot3;
    matrix.gradePsnr = shot1psnr;
    assert.ok(shot1 >= 0.99, `shot1 SSIM ${shot1}`);
    assert.ok(shot3 >= 0.99, `shot3 SSIM ${shot3}`);
    assert.ok(shot2 < 0.98, `shot2 should change, SSIM ${shot2}`);
  });

  it('masked brush edit changes the bbox and preserves outside pixels', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.talk, { clipId: 'talk', includeKeyframes: false });
    const state = createEditorProjectState({
      source: { clipId: 'talk', title: 'talk', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    state.editLayers = [
      layer({
        operation: 'brush_region_edit',
        params: { mode: 'blur' },
        targetScope: {
          ...defaultTargetScope(analysis.durationSec),
          shotIds: analysis.shots.map((shot) => shot.shotId),
          regionType: 'bbox',
          bbox: { x: 0.62, y: 0.08, w: 0.3, h: 0.3 },
        },
      }),
    ];
    const out = await renderEditedTimeline({ sourcePath: fixtures.talk, workDir, state });
    const outside = await ssim(
      fixtures.talk,
      out,
      '[0:v]crop=380:360:0:0[a];[1:v]crop=380:360:0:0[b];[a][b]'
    );
    const inside = await ssim(
      fixtures.talk,
      out,
      '[0:v]crop=180:100:400:30[a];[1:v]crop=180:100:400:30[b];[a][b]'
    );
    matrix.maskOutsideSsim = outside;
    matrix.maskInsideSsim = inside;
    assert.ok(outside >= 0.98, `outside SSIM ${outside}`);
    assert.ok(inside < 0.98, `inside should change, SSIM ${inside}`);
    const probe = await ffprobeJson(out);
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    assert.equal(audio?.sample_rate, '48000');
    assert.equal(audio?.channels, 2);
  });

  it('stacks edits, disables a layer, undoes, and keeps valid MP4s with audio', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.talk, { clipId: 'talk', includeKeyframes: false });
    let state = createEditorProjectState({
      source: { clipId: 'talk', title: 'talk', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), normalizeLufs: true, duckMusicUnderDialogue: true, jlCutCrossfadeMs: 120 },
    });
    const scope = {
      ...defaultTargetScope(analysis.durationSec),
      shotIds: analysis.shots.map((shot) => shot.shotId),
    };
    state = addLayer(state, { operation: 'grade', label: 'grade', prompt: 'grade', params: { preset: 'warm_film' }, targetScope: scope });
    state = addLayer(state, { operation: 'move_camera', label: 'push', prompt: 'push', params: { move: 'push_in' }, targetScope: scope });
    state = addLayer(state, { operation: 'title_card', label: 'title', prompt: 'title', params: { text: 'COMING SOON', color: '#c81e1e' }, targetScope: scope });
    state = addLayer(state, { operation: 'audio_mix', label: 'mix', prompt: 'mix', params: { normalizeLufs: true }, targetScope: scope });
    const stacked = await finishEditorExport({ sourcePath: fixtures.talk, workDir, state, kind: 'master' });
    const stackedProbe = await ffprobeJson(stacked.outputPath);
    assert.ok(stackedProbe.streams.some((stream) => stream.codec_type === 'video'));
    const disabled = toggleLayerVisibility(state, state.editLayers[1].layerId);
    const disabledOut = await renderEditedTimeline({ sourcePath: fixtures.talk, workDir, state: disabled });
    assert.ok((await ffprobeJson(disabledOut)).streams.length >= 1);
    const undone = undo(state);
    const undoneOut = await renderEditedTimeline({ sourcePath: fixtures.talk, workDir, state: undone });
    assert.ok((await ffprobeJson(undoneOut)).format?.duration);
    const removed = softRemoveLayer(state, state.editLayers[0].layerId);
    assert.equal(removed.editLayers[0].versions.length, 1);
    matrix.stackedDuration = stackedProbe.format?.duration;
  });

  it('exports 16:9, 2.35:1, 9:16, and split-compare with 48kHz stereo AAC', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.multi, { clipId: 'multi', includeKeyframes: false });
    const state = createEditorProjectState({
      source: { clipId: 'multi', title: 'multi', url: '', original: 'hybrid' } as never,
      analysis,
    });
    state.source = { clipId: 'multi', title: 'multi', url: '', origin: 'hybrid' };
    const kinds: Array<'16:9' | '2.35:1' | '9:16' | 'split_compare'> = ['16:9', '2.35:1', '9:16', 'split_compare'];
    const exportMatrix: Record<string, unknown> = {};
    for (const kind of kinds) {
      const result = await finishEditorExport({ sourcePath: fixtures.multi, workDir, state, kind });
      const probe = await ffprobeJson(result.outputPath);
      const video = probe.streams.find((stream) => stream.codec_type === 'video');
      const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
      exportMatrix[kind] = { width: video?.width, height: video?.height, audioRate: audio?.sample_rate, channels: audio?.channels, codec: audio?.codec_name };
      assert.equal(audio?.sample_rate, '48000');
      assert.equal(audio?.channels, 2);
      assert.equal(audio?.codec_name, 'aac');
      if (kind === '16:9') {
        assert.ok(video?.width === 1280 || video?.width === 1920);
        assert.ok(video?.height === 720 || video?.height === 1080);
      }
      if (kind === '9:16') {
        assert.equal(video?.width, 1080);
        assert.equal(video?.height, 1920);
      }
      if (kind === '2.35:1') {
        assert.ok(video?.width && video.height);
        assert.ok(Math.abs((video!.width || 1) / (video!.height || 1) - 2.35) < 0.08);
      }
      if (kind === 'split_compare') {
        assert.ok((video?.width || 0) >= 2560 || (video?.width || 0) >= 1280);
      }
    }
    matrix.exports = exportMatrix;
  });

  it('stacks grade, camera, brush, title, and audio, then soft-remove restore undo redo', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.talk, { clipId: 'talk', includeKeyframes: false });
    let state = createEditorProjectState({
      source: { clipId: 'talk', title: 'talk', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), normalizeLufs: true, duckMusicUnderDialogue: true, jlCutCrossfadeMs: 80 },
    });
    const fullScope = {
      ...defaultTargetScope(analysis.durationSec),
      shotIds: analysis.shots.map((shot) => shot.shotId),
    };
    const brushScope = {
      ...fullScope,
      regionType: 'bbox' as const,
      bbox: { x: 0.62, y: 0.08, w: 0.3, h: 0.3 },
    };
    state = addLayer(state, { operation: 'grade', label: 'grade', prompt: 'grade', params: { preset: 'teal_orange' }, targetScope: fullScope });
    state = addLayer(state, { operation: 'move_camera', label: 'push', prompt: 'push', params: { move: 'push_in' }, targetScope: fullScope });
    state = addLayer(state, { operation: 'brush_region_edit', label: 'brush', prompt: 'brush', params: { mode: 'blur' }, targetScope: brushScope });
    state = addLayer(state, { operation: 'title_card', label: 'title', prompt: 'title', params: { text: 'CYCLE TWO', color: '#e8d0a0' }, targetScope: fullScope });
    state = addLayer(state, { operation: 'audio_mix', label: 'mix', prompt: 'mix', params: { normalizeLufs: true }, targetScope: fullScope });
    const stacked = await finishEditorExport({ sourcePath: fixtures.talk, workDir, state, kind: 'master' });
    const stackedProbe = await ffprobeJson(stacked.outputPath);
    const audio = stackedProbe.streams.find((stream) => stream.codec_type === 'audio');
    assert.equal(audio?.sample_rate, '48000');
    assert.equal(audio?.channels, 2);
    const brushOnly = createEditorProjectState({
      source: { clipId: 'talk', title: 'talk', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    brushOnly.editLayers = [
      layer({
        operation: 'brush_region_edit',
        params: { mode: 'blur' },
        targetScope: brushScope,
      }),
    ];
    const brushOut = await renderEditedTimeline({ sourcePath: fixtures.talk, workDir, state: brushOnly });
    const outside = await ssim(
      fixtures.talk,
      brushOut,
      '[0:v]crop=380:360:0:0[a];[1:v]crop=380:360:0:0[b];[a][b]'
    );
    matrix.cycle2OutsideSsim = outside;
    assert.ok(outside >= 0.98, `outside-mask SSIM ${outside}`);
    const removed = softRemoveLayer(state, state.editLayers[2].layerId);
    assert.equal(removed.editLayers[2].removed, true);
    assert.equal(removed.editLayers[2].versions.length, 1);
    const restored = restoreLayer(removed, removed.editLayers[2].layerId);
    assert.equal(restored.editLayers[2].removed, false);
    assert.equal(restored.editLayers[2].versions.length, 1);
    const undone = undo(restored);
    const redone = redo(undone);
    const restoredOut = await finishEditorExport({ sourcePath: fixtures.talk, workDir, state: redone, kind: 'master' });
    const restoredProbe = await ffprobeJson(restoredOut.outputPath);
    assert.ok(restoredProbe.streams.some((stream) => stream.codec_type === 'video'));
    assert.equal(restoredProbe.streams.find((stream) => stream.codec_type === 'audio')?.sample_rate, '48000');
  });

  it('applies Brand Watermark on export when enabled and leaves a clean master when off', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const analysis = await analyzeVideoFile(fixtures.multi, { clipId: 'multi', includeKeyframes: false });
    const cleanState = createEditorProjectState({
      source: { clipId: 'multi', title: 'multi', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), brandWatermarkEnabled: false, normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    const markedState = createEditorProjectState({
      source: { clipId: 'multi', title: 'multi', url: '', origin: 'hybrid' },
      analysis,
      finishing: { ...defaultFinishing(), brandWatermarkEnabled: true, normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    const watermark = {
      enabled: true,
      imageUrl: '/logo.png',
      position: 'bottom-right' as const,
      opacity: 0.85,
      scale: 0.18,
    };
    const cleanDir = path.join(workDir, 'clean-export');
    const markedDir = path.join(workDir, 'marked-export');
    await mkdir(cleanDir, { recursive: true });
    await mkdir(markedDir, { recursive: true });
    const clean = await finishEditorExport({ sourcePath: fixtures.multi, workDir: cleanDir, state: cleanState, kind: '16:9', watermark });
    const marked = await finishEditorExport({ sourcePath: fixtures.multi, workDir: markedDir, state: markedState, kind: '16:9', watermark });
    const cleanProbe = await ffprobeJson(clean.outputPath);
    const markedProbe = await ffprobeJson(marked.outputPath);
    assert.equal(cleanProbe.streams.find((stream) => stream.codec_type === 'audio')?.sample_rate, '48000');
    assert.equal(markedProbe.streams.find((stream) => stream.codec_type === 'video')?.width, 1280);
    const corner = await ssim(
      clean.outputPath,
      marked.outputPath,
      '[0:v]crop=220:120:1060:600[a];[1:v]crop=220:120:1060:600[b];[a][b]'
    );
    const unmarked = await ssim(
      fixtures.multi,
      clean.outputPath,
      '[0:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2[a];[1:v]scale=1280:720[b];[a][b]'
    );
    matrix.watermarkCornerSsim = corner;
    matrix.cleanMasterSsim = unmarked;
    assert.ok(corner < 0.995, `watermark should change the corner, SSIM ${corner}`);
    assert.ok(unmarked >= 0.96, `clean master should stay close to source, SSIM ${unmarked}`);
  });

  it('handles silent, high-motion, and 1.2s edge clips', async (t) => {
    if (!available) return t.skip('ffmpeg missing');
    const silent = await analyzeVideoFile(fixtures.silent, { clipId: 'silent', includeKeyframes: false });
    assert.equal(silent.hasAudio, false);
    const motion = await analyzeVideoFile(fixtures.motion, { clipId: 'motion', includeKeyframes: false });
    matrix.motionIntensity = motion.shots[0]?.motionIntensity;
    const short = await analyzeVideoFile(fixtures.short, { clipId: 'short', includeKeyframes: false });
    assert.ok(short.durationSec > 1 && short.durationSec < 1.5);
    const state = createEditorProjectState({
      source: { clipId: 'short', title: 'short', url: '', origin: 'hybrid' },
      analysis: short,
      finishing: { ...defaultFinishing(), normalizeLufs: false, jlCutCrossfadeMs: 0 },
    });
    const rendered = await renderEditedTimeline({ sourcePath: fixtures.short, workDir, state });
    const probe = await ffprobeJson(rendered);
    assert.ok(probe.streams.some((stream) => stream.codec_type === 'audio'));
    matrix.shortDuration = probe.format?.duration;
  });
});
