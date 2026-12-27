import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ProductionControlDeck from '../components/ProductionControlDeck';
import {
  MICRO_DRAMA_ASPECT_RATIO,
  MICRO_DRAMA_LABEL,
  MICRO_DRAMA_PRESET_ID,
  applyMicroDramaBuild,
  isMicroDramaProject,
  microDramaExportFrame,
  microDramaPromptBlock,
  planMicroDramaShots,
} from '../lib/micro-drama';
import {
  RUNTIME_MINUTES,
  defaultRuntimeMinutes,
  estimateProductionQuote,
  resolveRuntimeFormat,
  runtimeChoicesFor,
  suggestedEpisodeRuntimes,
} from '../lib/runtime-formats';
import { getScriptPreset } from '../lib/script-presets';
import { canvasSize, projectAspectRatio } from '../lib/aspect-ratio';
import { buildMasterEpisodePlan } from '../lib/master-render';
import { generateFramePrompt, generateVideoPrompt } from '../lib/prompts';
import type { Project } from '../lib/types';

const ROOT = join(__dirname, '..');

function sampleProject(overrides?: Partial<Project>): Project {
  return {
    id: 'p-micro',
    title: 'Night Ward',
    type: 'film',
    logline: 'A night nurse hears her name from a locked ward.',
    berserker: false,
    format: 'show',
    shots: [
      {
        id: 's1',
        number: 1,
        description: 'The nurse freezes at the locked door.',
        camera: 'close',
        duration: 5,
      },
    ],
    characters: [
      {
        id: 'c-mara',
        name: 'Mara',
        role: 'lead',
        description: 'Night nurse with a clipped cadence.',
      },
    ],
    generationSettings: { spendMode: 'reserve', aspectRatio: '16:9', runtimeMinutes: 12 },
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

describe('micro drama specialized episode build', () => {
  it('selecting Micro drama applies 9:16, 1-2 minute runtime, reserve spend, and the existing cliffhanger preset', () => {
    const built = applyMicroDramaBuild(sampleProject());
    assert.equal(isMicroDramaProject(built), true);
    assert.equal(built.format, 'show');
    assert.equal(built.generationSettings?.episodeFormat, 'micro-drama');
    assert.equal(built.generationSettings?.scriptPresetId, MICRO_DRAMA_PRESET_ID);
    assert.equal(built.generationSettings?.aspectRatio, MICRO_DRAMA_ASPECT_RATIO);
    assert.equal(built.generationSettings?.runtimeMinutes, 2);
    assert.equal(built.generationSettings?.spendMode, 'reserve');
    assert.equal(projectAspectRatio(built), '9:16');
    assert.deepEqual([...runtimeChoicesFor('micro-drama')], [1, 2]);
    assert.equal(defaultRuntimeMinutes('film', 'show', 'micro-drama'), 2);

    const oneMinute = applyMicroDramaBuild(sampleProject(), 1);
    assert.equal(oneMinute.generationSettings?.runtimeMinutes, 1);
    const preset = getScriptPreset(MICRO_DRAMA_PRESET_ID);
    assert.equal(preset.id, 'micro-drama-cliffhanger');
    assert.match(preset.blurb, /Vertical 60–120s/);
  });

  it('uses the micro-drama hook and cliffhanger structure instead of the default 5-minute episode spine', () => {
    const micro = resolveRuntimeFormat(2, 'film', 'show', 'micro-drama');
    const standard = resolveRuntimeFormat(5, 'sitcom', 'show');
    assert.equal(micro.formatName, 'Micro Drama');
    assert.equal(micro.minutes, 2);
    assert.match(micro.structureLine, /0–5s Hook/);
    assert.match(micro.structureLine, /Cliffhanger/);
    assert.match(micro.pacingNote, /9:16/);
    assert.notEqual(micro.structureLine, standard.structureLine);
    assert.notEqual(micro.formatName, standard.formatName);
    assert.deepEqual([...RUNTIME_MINUTES], [5, 7, 12, 18, 22]);

    const prompt = microDramaPromptBlock(2);
    assert.match(prompt, /micro-drama-cliffhanger|Micro-drama cliffhanger/);
    assert.match(prompt, /first seconds/);
    assert.match(prompt, /locked cast/);
    assert.match(prompt, /locked character voices/);
    assert.match(prompt, /next episode/);

    const shots = planMicroDramaShots({
      premise: 'A night nurse hears her name from a locked ward.',
      runtimeMinutes: 2,
      characterIds: ['c-mara'],
    });
    assert.equal(shots.length, micro.targetShotCount);
    assert.match(shots[0].description, /0–5s hook/);
    assert.match(shots[0].camera, /Vertical close-up/);
    assert.doesNotMatch(shots[0].camera, /Wide establishing/);
    assert.match(shots[shots.length - 1].description, /Cliffhanger/);
    assert.match(shots[shots.length - 1].description, /locked cast and voice/);
    assert.deepEqual(shots[0].characterIds, ['c-mara']);
    assert.equal(shots[0].duration, 5);
  });

  it('frames export and generation as vertical 9:16 and keeps locked cast continuity', () => {
    const built = applyMicroDramaBuild(sampleProject());
    const frame = microDramaExportFrame(built.generationSettings?.runtimeMinutes);
    assert.equal(frame.aspectRatio, '9:16');
    assert.equal(frame.width, 1080);
    assert.equal(frame.height, 1920);
    assert.deepEqual(canvasSize(projectAspectRatio(built)), { width: 1080, height: 1920 });

    const plan = buildMasterEpisodePlan({ project: built, includeOpener: true });
    assert.equal(plan.aspectRatio, '9:16');
    assert.equal(plan.width, 1080);
    assert.equal(plan.height, 1920);

    const shot = built.shots[0];
    assert.match(generateFramePrompt(built, shot), /Vertical 9:16 micro drama/);
    assert.match(generateVideoPrompt(built, shot), /locked character voices/);
    assert.match(generateVideoPrompt(built, shot), /next episode/);
  });

  it('keeps default 5-minute quote estimates unchanged and only adds estimator quotes for 1-2 minute micro drama', () => {
    const five = estimateProductionQuote({ runtimeMinutes: 5, projectType: 'sitcom', quality: 'final', resolution: '720p' });
    const twelve = estimateProductionQuote({ runtimeMinutes: 12, projectType: 'sitcom', quality: 'final', resolution: '720p' });
    assert.equal(five.spec.minutes, 5);
    assert.equal(five.spec.formatName, 'Mini-Episode Short');
    assert.equal(twelve.spec.minutes, 12);
    assert.ok(twelve.heroUsdMin > five.heroUsdMin);

    const micro = estimateProductionQuote({
      runtimeMinutes: 2,
      projectType: 'film',
      productionFormat: 'show',
      episodeFormat: 'micro-drama',
      quality: 'final',
      resolution: '720p',
    });
    assert.equal(micro.runtimeMinutes, 2);
    assert.equal(micro.spec.formatName, 'Micro Drama');
    assert.equal(micro.assembledSeconds, 120);
    assert.match(micro.estimateNote, /Estimate only/);
    assert.equal(five.assembledSeconds, 300);
    assert.equal(twelve.assembledSeconds, 720);
  });

  it('surfaces Micro drama in the director format picker and new-production flow', () => {
    const html = renderToStaticMarkup(
      createElement(ProductionControlDeck, {
        project: sampleProject(),
        videoEngine: 'grok-imagine-video-1.5-lite',
        genQuality: 'draft',
        watermarkOn: false,
        onChangeType: () => undefined,
        onChangeFormat: () => undefined,
        onChangeEpisodeFormat: () => undefined,
        onChangeRuntime: () => undefined,
        onChangeSpendMode: () => undefined,
        onSendBrief: () => undefined,
        onLockBeats: () => undefined,
        onRenderEpisode: () => undefined,
      })
    );
    assert.match(html, /Micro drama/);
    assert.match(html, />5m</);
    assert.doesNotMatch(html, />1m</);

    const selected = renderToStaticMarkup(
      createElement(ProductionControlDeck, {
        project: applyMicroDramaBuild(sampleProject()),
        videoEngine: 'grok-imagine-video-1.5-lite',
        genQuality: 'draft',
        watermarkOn: false,
        onChangeType: () => undefined,
        onChangeFormat: () => undefined,
        onChangeEpisodeFormat: () => undefined,
        onChangeRuntime: () => undefined,
        onChangeSpendMode: () => undefined,
        onSendBrief: () => undefined,
        onLockBeats: () => undefined,
        onRenderEpisode: () => undefined,
      })
    );
    assert.match(selected, /Micro drama/);
    assert.match(selected, />1m</);
    assert.match(selected, />2m</);
    assert.match(selected, /0–5s Hook/);
    assert.match(selected, /Cliffhanger/);
    assert.doesNotMatch(selected, />5m</);
    assert.match(selected, /Reserve Spend/);

    const page = readFileSync(join(ROOT, 'app/page.tsx'), 'utf8');
    const deck = readFileSync(join(ROOT, 'components/ProductionControlDeck.tsx'), 'utf8');
    const builder = readFileSync(join(ROOT, 'components/ScriptBuilderPanel.tsx'), 'utf8');
    const scriptRoute = readFileSync(join(ROOT, 'app/api/generate/script/route.ts'), 'utf8');
    assert.match(page, /MICRO_DRAMA_LABEL/);
    assert.match(page, /episodeFormat: 'micro-drama'/);
    assert.match(page, /planMicroDramaShots/);
    assert.match(page, /MICRO_DRAMA_PRESET_ID/);
    assert.match(deck, /MICRO_DRAMA_LABEL/);
    assert.match(builder, /MICRO_DRAMA_PRESET_ID/);
    assert.match(scriptRoute, /micro-drama-cliffhanger/);
    assert.match(scriptRoute, /microDramaPromptBlock/);

    const suggestions = suggestedEpisodeRuntimes('film', 'show', 'micro-drama');
    assert.deepEqual(
      suggestions.map((row) => row.minutes),
      [1, 2]
    );

    const banned = ['in', 'die'].join('');
    for (const file of [
      'lib/micro-drama.ts',
      'lib/runtime-formats.ts',
      'components/ProductionControlDeck.tsx',
      'components/ScriptBuilderPanel.tsx',
      'app/page.tsx',
      'tests/micro-drama.test.ts',
    ]) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(text.toLowerCase().includes(banned), false, file);
    }
    assert.equal(MICRO_DRAMA_LABEL, 'Micro drama');
  });
});
