import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planEditDeterministic } from '../lib/editor/agent-targeter';
import { addLayer, computeActiveStack, createEditorProjectState } from '../lib/editor/layer-stack';
import { applySingleLayerPreview, renderLayerStackPreview } from '../lib/editor/ffmpeg-finisher';
import { analyzeVideoFile } from '../lib/editor/analyzer';
import { ffmpegAvailable } from '../lib/editor/ffmpeg-runtime';
import { getSampleAnalysis } from '../lib/editor/sample-analysis';
import { GENRE_LOOKS } from '../lib/editor/genre-looks';
import { friendlyEditorError, EXPORT_UNAVAILABLE_MESSAGE } from '../lib/editor/preview-messages';
import {
  STUDIO_EDITOR_GENRES,
  defaultStudioEditorProfile,
  parseAgentEditPlan,
  parseVideoAnalysisIR,
  type EditLayer,
  type VideoAnalysisIR,
} from '../lib/editor/types';

function run(cmd: string, args: string[]): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve({ stderr }) : reject(new Error(stderr.slice(-600)))));
  });
}

async function ssim(a: string, b: string, start: number, end: number): Promise<number> {
  const filter = `[0:v]trim=${start}:${end},setpts=PTS-STARTPTS[x];[1:v]trim=${start}:${end},setpts=PTS-STARTPTS[y];[x][y]ssim`;
  const { stderr } = await run('ffmpeg', ['-i', a, '-i', b, '-lavfi', filter, '-f', 'null', '-']);
  const match = stderr.match(/SSIM.*?All:([0-9.]+)/);
  if (!match) throw new Error('SSIM parse failed');
  return Number(match[1]);
}

function analysisFixture(styleProfile = 'anime cel'): VideoAnalysisIR {
  const shot = (index: number, startSec: number, endSec: number) => ({
    shotId: `c-shot-${index + 1}`,
    index,
    startSec,
    endSec,
    keyframes: {},
    characters: [],
    objects: [],
    actions: [],
    lighting: 'day',
    cameraMotion: 'locked',
    motionIntensity: 0.2,
    dialogueText: '',
  });
  return {
    clipId: 'c',
    durationSec: 12,
    width: 1280,
    height: 720,
    fps: 24,
    hasAudio: true,
    footageOrigin: 'ai_generated',
    styleProfile,
    audioProfile: { lufs: -18, peakDb: -2, speechSegments: [], silenceRanges: [], musicCues: [] },
    shots: [shot(0, 0, 3), shot(1, 3, 6), shot(2, 6, 9), shot(3, 9, 12)],
  };
}

const uiSelection = {
  shotIds: ['c-shot-1'],
  regionType: 'full_frame' as const,
  preserveAudio: true,
  timeRange: { startSec: 0, endSec: 3 },
};

const shotNumbers = (plan: { targetScope: { shotIds: string[] } }) =>
  plan.targetScope.shotIds.map((id) => Number(id.replace('c-shot-', ''))).sort((a, b) => a - b);

describe('editor QA: multi-shot targeting', () => {
  const analysis = analysisFixture();
  it('parses shot ranges like "shots 1-3", "shots 2–4", and "shots 1 through 3"', () => {
    assert.deepEqual(shotNumbers(planEditDeterministic({ prompt: 'grade shots 1-3 noir', analysis })), [1, 2, 3]);
    assert.deepEqual(shotNumbers(planEditDeterministic({ prompt: 'grade shots 2–4 noir', analysis })), [2, 3, 4]);
    assert.deepEqual(shotNumbers(planEditDeterministic({ prompt: 'relight shots 1 through 3', analysis })), [1, 2, 3]);
    assert.deepEqual(shotNumbers(planEditDeterministic({ prompt: 'grade shots 1, 2 and 4 noir', analysis })), [1, 2, 4]);
  });

  it('targets every shot for "all shots" / "every shot" even when one shot is selected', () => {
    assert.deepEqual(
      shotNumbers(planEditDeterministic({ prompt: 'relight all shots warm golden hour', analysis, currentSelection: uiSelection })),
      [1, 2, 3, 4]
    );
    assert.deepEqual(
      shotNumbers(planEditDeterministic({ prompt: 'grade every shot noir', analysis, currentSelection: uiSelection })),
      [1, 2, 3, 4]
    );
  });

  it('still asks for clarification on vague requests', () => {
    assert.equal(planEditDeterministic({ prompt: 'make it better', analysis, currentSelection: uiSelection }).needsClarification, true);
    assert.equal(planEditDeterministic({ prompt: 'fix that', analysis }).needsClarification, true);
  });
});

describe('editor QA: style and character lock relative to the active style', () => {
  it('keeps character identity on "keep the character consistent and relight shot 2"', () => {
    const plan = planEditDeterministic({ prompt: 'keep the character consistent and relight shot 2 warm', analysis: analysisFixture() });
    assert.equal(plan.needsClarification, undefined);
    assert.equal(plan.operation, 'relight');
    assert.equal(plan.preserveCharacter, true);
    assert.equal(plan.activeStyleProfile, 'anime cel');
    assert.match(plan.styleConsistencyNote || '', /character identity/);
  });

  it('recognizes "keep the anime cel style" and stays relative to the active style', () => {
    const plan = planEditDeterministic({
      prompt: 'change the outfit but keep the anime cel style',
      analysis: analysisFixture('anime cel'),
      currentSelection: uiSelection,
    });
    assert.equal(plan.preserveStyle, true);
    assert.equal(plan.activeStyleProfile, 'anime cel');
    assert.match(plan.styleConsistencyNote || '', /anime cel/);
    assert.doesNotMatch(JSON.stringify(plan).toLowerCase(), /pastel/);
  });

  it('uses a non-anime active style when that is what is active', () => {
    const plan = planEditDeterministic({
      prompt: 'keep the style and grade shot 3 noir',
      analysis: analysisFixture('noir realism'),
    });
    assert.equal(plan.operation, 'grade');
    assert.equal(plan.preserveStyle, true);
    assert.equal(plan.activeStyleProfile, 'noir realism');
    assert.match(plan.styleConsistencyNote || '', /noir realism/);
  });

  it('falls back to the selected genre when the clip style is unspecified', () => {
    const plan = planEditDeterministic({
      prompt: 'keep the style and relight shot 1',
      analysis: analysisFixture('unspecified'),
      genre: 'fantasy',
    });
    assert.equal(plan.activeStyleProfile, 'fantasy');
  });
});

describe('editor QA: honest unsupported edits', () => {
  for (const prompt of ['add explosions', 'delete shot 2', 'remove the watermark']) {
    it(`explains what is supported instead of guessing: ${prompt}`, () => {
      const plan = planEditDeterministic({ prompt, analysis: analysisFixture(), currentSelection: uiSelection });
      assert.equal(plan.needsClarification, true);
      assert.equal(plan.unsupported, true);
      assert.match(plan.clarificationQuestion || '', /supports color grade, relight, camera move/);
      const parsed = parseAgentEditPlan(plan, 12);
      assert.equal(parsed.ok, true);
      if (parsed.ok) assert.equal(parsed.value.unsupported, true);
    });
  }
});

describe('editor QA: multi-genre profiles stay contract-safe', () => {
  it('adds realistic, action, fantasy, and anime genres additively', () => {
    for (const genre of ['drama', 'thriller', 'comedy', 'documentary', 'commercial', 'trailer', 'series']) {
      assert.ok((STUDIO_EDITOR_GENRES as readonly string[]).includes(genre), genre);
    }
    for (const genre of ['realistic', 'action', 'fantasy', 'anime']) {
      assert.ok((STUDIO_EDITOR_GENRES as readonly string[]).includes(genre), genre);
    }
    assert.ok(GENRE_LOOKS.some((look) => look.id === 'cinematic'));
  });

  it('keeps the default MovieDirector.ai profile non-anime', () => {
    const blob = JSON.stringify(defaultStudioEditorProfile()).toLowerCase();
    assert.equal(blob.includes('anime'), false);
    assert.equal(defaultStudioEditorProfile('trailer').defaultAspect, '2.35:1');
  });
});

describe('editor QA: browser preview fallback data', () => {
  it('ships a precomputed sample analysis: 9s, 1280x720, 24fps, audio, 3 shots', () => {
    const sample = getSampleAnalysis();
    assert.equal(parseVideoAnalysisIR(sample).ok, true);
    assert.equal(sample.durationSec, 9);
    assert.equal(sample.width, 1280);
    assert.equal(sample.height, 720);
    assert.equal(sample.fps, 24);
    assert.equal(sample.hasAudio, true);
    assert.deepEqual(sample.shots.map((shot) => [shot.startSec, shot.endSec]), [[0, 3], [3, 6], [6, 9]]);
    assert.ok(sample.shots.every((shot) => Boolean(shot.keyframes.mid)));
  });

  it('returns client_preview_only with HTTP 200 and no raw runtime error', async () => {
    const source = await readFile(path.join(process.cwd(), 'app/api/editor/shared.ts'), 'utf8');
    const block = source.slice(source.indexOf('export async function ffmpegOrPreviewResponse'));
    const body = block.slice(0, block.indexOf('\n}\n'));
    assert.match(body, /status: 'client_preview_only'/);
    assert.match(body, /previewFallback: true/);
    assert.match(body, /ok: false/);
    assert.match(body, /\{ status: 200 \}/);
    assert.doesNotMatch(body, /503/);
    assert.doesNotMatch(body, /FFmpeg is not available on this runtime/);
  });

  it('never surfaces raw server runtime errors to users', () => {
    assert.equal(friendlyEditorError('FFmpeg is not available on this runtime.', 'Could not open this clip.'), 'Could not open this clip.');
    assert.equal(friendlyEditorError('Video must be 80MB or smaller', 'fallback'), 'Video must be 80MB or smaller');
    assert.match(EXPORT_UNAVAILABLE_MESSAGE, /edit plan is saved/);
  });
});

describe('editor QA: stacked apply preview', () => {
  it('keeps shot 1 edit when shot 3 is graded afterwards', async (t) => {
    if (!(await ffmpegAvailable())) return t.skip('ffmpeg missing');
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'editor-qa-'));
    try {
      const src = path.join(process.cwd(), 'public/editor/sample-clip.mp4');
      const analysis = await analyzeVideoFile(src, { clipId: 'sample-clip', includeKeyframes: false });
      let state = createEditorProjectState({
        source: { clipId: 'sample-clip', title: 'Sample Clip', url: '', origin: 'hybrid' },
        analysis,
      });
      const scope = (i: number) => ({
        shotIds: [analysis.shots[i].shotId],
        timeRange: { startSec: analysis.shots[i].startSec, endSec: analysis.shots[i].endSec },
        regionType: 'full_frame' as const,
        preserveAudio: true,
      });
      state = addLayer(state, { operation: 'grade', label: 'noir 1', prompt: '', params: { preset: 'noir' }, targetScope: scope(0) });
      const first = computeActiveStack(state)[0] as EditLayer;
      const firstPreview = await applySingleLayerPreview({ sourcePath: src, workDir, analysis, layer: first });
      state = addLayer(state, { operation: 'grade', label: 'teal 3', prompt: '', params: { preset: 'teal_orange' }, targetScope: scope(2) });

      const singleDir = await mkdtemp(path.join(workDir, 'single-'));
      const stack = computeActiveStack(state);
      const oldBehavior = await applySingleLayerPreview({ sourcePath: src, workDir: singleDir, analysis, layer: stack[stack.length - 1] });
      const stacked = await renderLayerStackPreview({ sourcePath: src, workDir, analysis, layers: state.editLayers });

      const shot1First = await ssim(src, firstPreview, 0.2, 2.8);
      const shot1Stacked = await ssim(firstPreview, stacked, 0.2, 2.8);
      const shot3Stacked = await ssim(src, stacked, 6.2, 8.8);
      const shot2Stacked = await ssim(src, stacked, 3.2, 5.8);
      assert.ok(shot1Stacked > 0.98, `shot 1 should keep its noir grade, SSIM vs first preview ${shot1Stacked}`);
      assert.ok(shot3Stacked < 0.995, `shot 3 should be graded, SSIM vs source ${shot3Stacked}`);
      assert.ok(shot2Stacked > 0.98, `shot 2 should stay untouched, SSIM ${shot2Stacked}`);
      assert.ok(shot1First < 0.9, `first preview should change shot 1, SSIM vs source ${shot1First}`);
      // The old single-layer preview dropped shot 1's edit; the stacked preview must not.
      const shot1Old = await ssim(firstPreview, oldBehavior, 0.2, 2.8);
      assert.ok(shot1Old < 0.9, `single-layer preview lost shot 1 edit, SSIM ${shot1Old}`);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('renders titles with the bundled ffmpeg even without drawtext', async (t) => {
    if (!(await ffmpegAvailable())) return t.skip('ffmpeg missing');
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'editor-qa-title-'));
    try {
      const src = path.join(process.cwd(), 'public/editor/sample-clip.mp4');
      const analysis = await analyzeVideoFile(src, { clipId: 'sample-clip', includeKeyframes: false });
      let state = createEditorProjectState({
        source: { clipId: 'sample-clip', title: 'Sample Clip', url: '', origin: 'hybrid' },
        analysis,
      });
      state = addLayer(state, {
        operation: 'title_card',
        label: 'title',
        prompt: '',
        params: { text: 'COMING SOON', color: '#c81e1e' },
        targetScope: { shotIds: [analysis.shots[1].shotId], timeRange: { startSec: 3, endSec: 6 }, regionType: 'full_frame', preserveAudio: true },
      });
      const out = await renderLayerStackPreview({ sourcePath: src, workDir, analysis, layers: state.editLayers });
      assert.ok((await ssim(src, out, 3.2, 5.8)) < 0.995);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
