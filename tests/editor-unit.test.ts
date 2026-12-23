import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planEditDeterministic } from '../lib/editor/agent-targeter';
import {
  addLayer,
  addLayerVersion,
  computeActiveStack,
  createEditorProjectState,
  redo,
  restoreLayer,
  setActiveVersion,
  softRemoveLayer,
  toggleLayerVisibility,
  undo,
} from '../lib/editor/layer-stack';
import { resolveExecution } from '../lib/editor/v2v-adapters';
import {
  LOCAL_FFMPEG_BADGE,
  PREVIEW_SIMULATION_BADGE,
  defaultFinishing,
  defaultStudioEditorProfile,
  parseAgentEditPlan,
  parseEditorProjectState,
  parseTargetScope,
  parseVideoAnalysisIR,
  type VideoAnalysisIR,
} from '../lib/editor/types';
import { V2V_ADAPTERS } from '../lib/editor/v2v-adapters';
import { splitShotAt } from '../lib/editor/shot-cuts';

function sampleAnalysis(): VideoAnalysisIR {
  return {
    clipId: 'clip-1',
    durationSec: 9,
    width: 1280,
    height: 720,
    fps: 24,
    hasAudio: true,
    footageOrigin: 'hybrid',
    styleProfile: 'test',
    audioProfile: {
      lufs: -18,
      peakDb: -2,
      speechSegments: [{ startSec: 0.2, endSec: 2.4 }],
      silenceRanges: [{ startSec: 2.4, endSec: 3 }],
      musicCues: [],
    },
    shots: [
      {
        shotId: 'clip-1-shot-1',
        index: 0,
        startSec: 0,
        endSec: 3,
        keyframes: {},
        characters: [],
        objects: [],
        actions: [],
        lighting: 'day',
        cameraMotion: 'locked',
        motionIntensity: 0.2,
        dialogueText: 'Speech detected in this shot',
      },
      {
        shotId: 'clip-1-shot-2',
        index: 1,
        startSec: 3,
        endSec: 6,
        keyframes: {},
        characters: [],
        objects: [],
        actions: [],
        lighting: 'day',
        cameraMotion: 'locked',
        motionIntensity: 0.22,
        dialogueText: '',
      },
      {
        shotId: 'clip-1-shot-3',
        index: 2,
        startSec: 6,
        endSec: 9,
        keyframes: {},
        characters: [],
        objects: [],
        actions: ['high motion'],
        lighting: 'day',
        cameraMotion: 'moving',
        motionIntensity: 0.7,
        dialogueText: '',
      },
    ],
  };
}

describe('editor types validation', () => {
  it('accepts a complete analysis IR and rejects missing frame size', () => {
    const ok = parseVideoAnalysisIR(sampleAnalysis());
    assert.equal(ok.ok, true);
    const bad = parseVideoAnalysisIR({ clipId: 'x', durationSec: 2 });
    assert.equal(bad.ok, false);
  });

  it('defaults preserveAudio to true and clamps bbox', () => {
    const scope = parseTargetScope({ shotIds: ['clip-1-shot-2'], bbox: { x: 0.9, y: 0.9, w: 0.4, h: 0.4 } }, 9);
    assert.equal(scope.ok, true);
    if (!scope.ok) return;
    assert.equal(scope.value.preserveAudio, true);
    assert.ok((scope.value.bbox?.w || 0) <= 0.1 + 1e-9);
  });

  it('exposes a portable studio editor profile with cinematic defaults', () => {
    const profile = defaultStudioEditorProfile('drama');
    assert.equal(profile.defaultGrade, 'teal_orange');
    assert.equal(profile.defaultAspect, '16:9');
    assert.equal(profile.duckDialogueDefault, true);
    assert.equal(defaultStudioEditorProfile('trailer').defaultAspect, '2.35:1');
    assert.equal(defaultStudioEditorProfile('series').defaultAspect, '9:16');
    const blob = JSON.stringify(profile).toLowerCase();
    assert.equal(blob.includes('anime'), false);
  });

  it('parses project state finishing defaults', () => {
    const parsed = parseEditorProjectState({
      source: { clipId: 'clip-1', title: 'Sample', url: '/editor/sample-clip.mp4', origin: 'hybrid' },
      analysis: sampleAnalysis(),
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.value.finishing.aspectRatio, '16:9');
    assert.equal(parsed.value.finishing.normalizeLufs, true);
  });
});

describe('layer stack undo redo soft-remove', () => {
  it('adds, stacks, toggles, versions, soft-removes, restores, undoes, and redoes', () => {
    let state = createEditorProjectState({
      source: { clipId: 'clip-1', title: 'Sample', url: '', origin: 'hybrid' },
      analysis: sampleAnalysis(),
      finishing: defaultFinishing(),
    });
    state = addLayer(state, {
      operation: 'grade',
      label: 'Grade shot 2',
      prompt: 'grade shot 2',
      params: { preset: 'teal_orange' },
      targetScope: {
        shotIds: ['clip-1-shot-2'],
        timeRange: { startSec: 3, endSec: 6 },
        regionType: 'full_frame',
        preserveAudio: true,
      },
    });
    state = addLayer(state, {
      operation: 'relight',
      label: 'Relight shot 2',
      prompt: 'relight shot 2',
      params: { preset: 'warm_golden' },
      targetScope: {
        shotIds: ['clip-1-shot-2'],
        timeRange: { startSec: 3, endSec: 6 },
        regionType: 'full_frame',
        preserveAudio: true,
      },
    });
    assert.equal(computeActiveStack(state).length, 2);
    const firstId = state.editLayers[0].layerId;
    state = toggleLayerVisibility(state, firstId);
    assert.equal(computeActiveStack(state).length, 1);
    state = toggleLayerVisibility(state, firstId);
    state = addLayerVersion(state, firstId, { executionMode: 'local_ffmpeg', warnings: [] });
    assert.equal(state.editLayers[0].versions.length, 2);
    const v1 = state.editLayers[0].versions[0].versionId;
    state = setActiveVersion(state, firstId, v1);
    assert.equal(state.editLayers[0].activeVersionId, v1);
    const historyLen = state.editLayers[0].versions.length;
    state = softRemoveLayer(state, firstId);
    assert.equal(state.editLayers[0].removed, true);
    assert.equal(state.editLayers[0].versions.length, historyLen);
    assert.equal(computeActiveStack(state).some((layer) => layer.layerId === firstId), false);
    state = restoreLayer(state, firstId);
    assert.equal(state.editLayers[0].removed, false);
    assert.equal(state.editLayers[0].versions.length, historyLen);
    const beforeUndo = state.editLayers.length;
    state = undo(state);
    assert.ok(state.history.future.length >= 1);
    state = redo(state);
    assert.equal(state.editLayers.length, beforeUndo);
    assert.equal(state.editLayers[0].versions.length, historyLen);
  });
});

describe('agent targeter natural language', () => {
  const analysis = sampleAnalysis();

  const cases: Array<{ prompt: string; operation?: string; shot?: number; clarify?: boolean; region?: string }> = [
    { prompt: 'change only the background in the second shot', operation: 'change_location', shot: 2, region: 'background' },
    { prompt: 'relight shot 1 warm golden hour', operation: 'relight', shot: 1 },
    { prompt: 'blur the top-right corner in shot 2', operation: 'brush_region_edit', shot: 2, region: 'bbox' },
    { prompt: 'zoom in slowly on shot 3', operation: 'move_camera', shot: 3 },
    { prompt: 'crop to widescreen 2.35:1', operation: 'grade' },
    { prompt: "add a red trailer title card 'COMING SOON'", operation: 'title_card' },
    { prompt: 'duck music under dialogue', operation: 'audio_mix' },
    { prompt: 'swap the person in shot 2', operation: 'swap_person', shot: 2 },
    { prompt: 'grade shots 1 and 3 teal orange', operation: 'grade', shot: 1 },
    { prompt: 'relight from 4 to 8 seconds warm golden hour', operation: 'relight' },
    { prompt: 'make the background cooler in the third shot', operation: 'change_location', shot: 3 },
    { prompt: 'pan left on shot 2', operation: 'move_camera', shot: 2 },
    { prompt: 'fix that', clarify: true },
    { prompt: 'make it better', clarify: true },
  ];

  for (const row of cases) {
    it(`resolves: ${row.prompt}`, () => {
      const plan = planEditDeterministic({ prompt: row.prompt, analysis });
      if (row.clarify) {
        assert.equal(plan.needsClarification, true);
        assert.ok(plan.clarificationQuestion);
        return;
      }
      assert.equal(plan.needsClarification, undefined);
      assert.equal(plan.operation, row.operation);
      assert.equal(plan.targetScope.preserveAudio, true);
      if (row.shot) {
        const shot = analysis.shots[row.shot - 1];
        assert.ok(plan.targetScope.shotIds.includes(shot.shotId));
      }
      if (row.region) assert.equal(plan.targetScope.regionType, row.region);
      const parsed = parseAgentEditPlan(plan, analysis.durationSec);
      assert.equal(parsed.ok, true);
    });
  }

  it('warns on high-motion swap scopes and speech overlap', () => {
    const plan = planEditDeterministic({ prompt: 'swap the person in shot 3', analysis });
    assert.ok(plan.warnings.some((warning) => /High-motion/i.test(warning)));
    const speech = planEditDeterministic({ prompt: 'swap the person in shot 1', analysis });
    assert.ok(speech.warnings.some((warning) => /Speech/i.test(warning)));
  });
});

describe('v2v adapters honest execution modes', () => {
  const previous = {
    xai: process.env.XAI_API_KEY,
    replicate: process.env.REPLICATE_API_TOKEN,
    kling: process.env.KLING_API_KEY,
    runway: process.env.RUNWAYML_API_SECRET,
  };

  before(() => {
    delete process.env.XAI_API_KEY;
    delete process.env.REPLICATE_API_TOKEN;
    delete process.env.KLING_API_KEY;
    delete process.env.RUNWAYML_API_SECRET;
  });

  after(() => {
    if (previous.xai) process.env.XAI_API_KEY = previous.xai;
    if (previous.replicate) process.env.REPLICATE_API_TOKEN = previous.replicate;
    if (previous.kling) process.env.KLING_API_KEY = previous.kling;
    if (previous.runway) process.env.RUNWAYML_API_SECRET = previous.runway;
  });

  it('marks local ffmpeg ops as Instant Local FFmpeg · $0', () => {
    const grade = resolveExecution('grade');
    assert.equal(grade.mode, 'local_ffmpeg');
    assert.equal(grade.badge, LOCAL_FFMPEG_BADGE);
    assert.equal(resolveExecution('relight').badge, LOCAL_FFMPEG_BADGE);
  });

  it('returns preview simulation for generative swaps when keys are unset', () => {
    const swap = resolveExecution('swap_person');
    assert.equal(swap.mode, 'preview_simulation');
    assert.equal(swap.badge, PREVIEW_SIMULATION_BADGE);
    assert.ok(swap.vendorPayload);
  });

  it('keeps Seedance 2.6 on a 720p floor and reserves 480p draft for Kling 4.5', () => {
    const seedance = V2V_ADAPTERS.find((adapter) => adapter.id === 'bytedance/seedance-2.6');
    const kling = V2V_ADAPTERS.find((adapter) => adapter.id === 'kling-4.5-preview');
    assert.ok(seedance && kling);
    const seedancePayload = seedance!.buildPayload({
      operation: 'swap_person',
      prompt: 'swap',
      params: {},
      targetScope: { shotIds: [], timeRange: { startSec: 0, endSec: 1 }, regionType: 'full_frame', preserveAudio: true },
    });
    const klingPayload = kling!.buildPayload({
      operation: 'swap_person',
      prompt: 'swap',
      params: {},
      targetScope: { shotIds: [], timeRange: { startSec: 0, endSec: 1 }, regionType: 'full_frame', preserveAudio: true },
    });
    assert.equal(seedancePayload.minResolution, '720p');
    assert.equal(seedancePayload.draftResolution, '720p');
    assert.equal(klingPayload.draftResolution, '480p');
    assert.equal(klingPayload.finalResolution, '1080p');
  });

  it('returns live model badges only when the matching key is set', () => {
    process.env.XAI_API_KEY = 'test-key-not-real';
    const live = resolveExecution('swap_person');
    assert.equal(live.mode, 'live_model');
    assert.match(live.badge, /^Live Model: /);
    delete process.env.XAI_API_KEY;
    process.env.KLING_API_KEY = 'test-kling';
    const kling = resolveExecution('change_location');
    assert.equal(kling.mode, 'live_model');
    assert.match(kling.badge, /Kling/);
    delete process.env.KLING_API_KEY;
  });
});

describe('manual cut here', () => {
  it('splits a shot at the playhead', () => {
    const next = splitShotAt(sampleAnalysis(), 4.5);
    assert.equal(next.shots.length, 4);
    assert.equal(next.shots[1].endSec, 4.5);
    assert.equal(next.shots[2].startSec, 4.5);
  });
});
