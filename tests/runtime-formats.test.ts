import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RUNTIME_MINUTES,
  applyRuntimeToSynopsis,
  buildRuntimeApiPayload,
  buildRuntimePromptBlock,
  defaultRuntimeMinutes,
  estimateProductionQuote,
  isRuntimeMinutes,
  normalizeRuntimeMinutes,
  quoteIsMonotonic,
  resolveRuntimeFormat,
  suggestedEpisodeRuntimes,
  resolveEpisodeRuntimeMinutes,
} from '../lib/runtime-formats';
import { validateDraftInput } from '../lib/script-draft';

const ROOT = join(__dirname, '..');

describe('runtime formats, adaptive structure, and live range quotes', () => {
  it('covers all 5 runtime presets with names, beats, acts, and shot counts', () => {
    assert.deepEqual([...RUNTIME_MINUTES], [5, 7, 12, 18, 22]);
    const expected: Record<number, { name: string; line: string; beats: number; shots: number }> = {
      5: { name: 'Mini-Episode Short', line: 'Cold Open + Tight A-Plot + Button Tag', beats: 6, shots: 8 },
      7: { name: 'Web Episode', line: 'Cold Open + Act 1 Setup + Act 2 Escalation + Tag', beats: 8, shots: 12 },
      12: {
        name: 'Half-Block Episode',
        line: 'Teaser + Act 1 + Act 2 (A/B Intercut) + Climax & Tag',
        beats: 12,
        shots: 18,
      },
      18: {
        name: 'Streaming Half-Hour',
        line: 'Cold Open + 3-Act A/B Arc + Cliffhanger / Tag',
        beats: 16,
        shots: 28,
      },
      22: {
        name: 'Full Broadcast Half-Hour',
        line: 'Cold Open + Act 1 + Act 2 + Act 3 + Tag',
        beats: 20,
        shots: 36,
      },
    };

    for (const minutes of RUNTIME_MINUTES) {
      const spec = resolveRuntimeFormat(minutes, 'sitcom', 'show');
      const want = expected[minutes];
      assert.equal(spec.minutes, minutes);
      assert.equal(spec.formatName, want.name);
      assert.equal(spec.structureLine, want.line);
      assert.equal(spec.beatCount, want.beats);
      assert.equal(spec.targetShotCount, want.shots);
      assert.ok(spec.acts.length >= 3, `${minutes}m acts`);
      assert.ok(isRuntimeMinutes(minutes));
    }
  });

  it('adapts format family and defaults runtime by project type', () => {
    assert.equal(defaultRuntimeMinutes('sitcom', 'show'), 12);
    assert.equal(defaultRuntimeMinutes('film', 'movie'), 12);
    assert.equal(defaultRuntimeMinutes('commercial', 'movie'), 5);
    assert.equal(defaultRuntimeMinutes('anime', 'movie'), 7);
    assert.equal(normalizeRuntimeMinutes(99, 12), 12);
    assert.equal(normalizeRuntimeMinutes(7, 12), 7);
    assert.equal(normalizeRuntimeMinutes(2, 12), 2);
    assert.equal(defaultRuntimeMinutes('film', 'show', 'micro-drama'), 2);

    const micro = resolveRuntimeFormat(1, 'film', 'show', 'micro-drama');
    assert.equal(micro.minutes, 1);
    assert.equal(micro.formatName, 'Micro Drama');
    assert.match(micro.structureLine, /0–5s Hook/);
    assert.match(micro.structureLine, /Cliffhanger/);

    const sitcom = resolveRuntimeFormat(5, 'sitcom');
    const film = resolveRuntimeFormat(5, 'film');
    const commercial = resolveRuntimeFormat(5, 'commercial');
    assert.equal(sitcom.family, 'sitcom');
    assert.equal(film.family, 'dramatic');
    assert.equal(commercial.family, 'short-form');
    assert.notEqual(film.formatName, sitcom.formatName);
    assert.equal(film.targetShotCount, sitcom.targetShotCount);
    assert.match(film.structureLine, /Opening/);
  });

  it('keeps live range quotes monotonic, bounded, and labeled as estimates', () => {
    assert.equal(quoteIsMonotonic('sitcom'), true);
    assert.equal(quoteIsMonotonic('film'), true);

    for (const minutes of RUNTIME_MINUTES) {
      const draft = estimateProductionQuote({
        runtimeMinutes: minutes,
        projectType: 'sitcom',
        engineId: 'grok-imagine-video-1.5-lite',
        quality: 'draft',
        resolution: '480p',
      });
      const hero = estimateProductionQuote({
        runtimeMinutes: minutes,
        projectType: 'sitcom',
        engineId: 'grok-imagine-video-1.5',
        quality: 'final',
        resolution: '720p',
      });
      assert.ok(draft.firstAdUsd < 0.01, `${minutes}m first AD stays under a cent`);
      assert.equal(draft.firstAdUsdLabel, '<$0.01');
      assert.ok(draft.firstAdTokenMin < draft.firstAdTokenMax);
      assert.ok(draft.draft480UsdMin > 0);
      assert.ok(draft.draft480UsdMax >= draft.draft480UsdMin);
      assert.ok(hero.heroUsdMin > draft.draft480UsdMin);
      assert.ok(hero.heroUsdMax >= hero.heroUsdMin);
      assert.match(draft.estimateNote, /Estimate only/);
      assert.equal(draft.targetShotCount, resolveRuntimeFormat(minutes, 'sitcom').targetShotCount);
    }

    const short = estimateProductionQuote({ runtimeMinutes: 5, projectType: 'sitcom' });
    const long = estimateProductionQuote({ runtimeMinutes: 22, projectType: 'sitcom' });
    assert.ok(long.heroUsdMax > short.heroUsdMax);
    assert.ok(long.assembledSeconds > short.assembledSeconds);
  });

  it('builds API payload and prompt inclusion for First AD / script generation', () => {
    const payload = buildRuntimeApiPayload({
      runtimeMinutes: 7,
      projectType: 'sitcom',
      productionFormat: 'show',
    });
    assert.equal(payload.runtimeMinutes, 7);
    assert.equal(payload.structure.formatName, 'Web Episode');
    assert.match(payload.promptBlock, /Runtime: 7 minutes/);
    assert.match(payload.promptBlock, /Cold Open \+ Act 1 Setup \+ Act 2 Escalation \+ Tag/);
    assert.match(payload.promptBlock, /Target shot count: 12/);
    assert.equal(payload.promptBlock, buildRuntimePromptBlock(payload.structure));

    const validated = validateDraftInput({
      action: 'generate',
      sentence: 'A night nurse hears her name from a locked ward.',
      scope: 'episode',
      presetId: 'auto',
      runtimeMinutes: 18,
    });
    assert.equal(validated.ok, true);
    if (validated.ok) {
      assert.equal(validated.value.runtimeMinutes, 18);
    }

    const synopsis = applyRuntimeToSynopsis(
      'THE LAST PITCH — logline\n\nA tight 22-minute episode. Cold open gag.',
      resolveRuntimeFormat(5, 'sitcom')
    );
    assert.match(synopsis, /5-minute Mini-Episode Short/);
    assert.doesNotMatch(synopsis, /22-minute/);

    const scriptRoute = readFileSync(join(ROOT, 'app/api/generate/script/route.ts'), 'utf8');
    const firstAdRoute = readFileSync(join(ROOT, 'app/api/first-ad/route.ts'), 'utf8');
    const narrativeRoute = readFileSync(join(ROOT, 'app/api/generate/narrative/route.ts'), 'utf8');
    assert.match(scriptRoute, /runtimeMinutes/);
    assert.match(scriptRoute, /buildRuntimeApiPayload|buildRuntimePromptBlock/);
    assert.match(firstAdRoute, /runtimeMinutes/);
    assert.match(narrativeRoute, /runtimeMinutes|buildRuntimePromptBlock/);
  });
});

it('suggestedEpisodeRuntimes returns 3 distinct valid time frames per format', () => {
  for (const [type, format] of [
    ['sitcom', 'show'],
    ['anime', 'show'],
    ['commercial', 'movie'],
    ['film', 'movie'],
  ] as const) {
    const opts = suggestedEpisodeRuntimes(type, format);
    assert.equal(opts.length, 3);
    const mins = new Set(opts.map((o) => o.minutes));
    assert.equal(mins.size, 3);
    for (const o of opts) {
      assert.ok(isRuntimeMinutes(o.minutes));
      assert.ok((RUNTIME_MINUTES as readonly number[]).includes(o.minutes));
      assert.ok(o.label.length > 0);
    }
  }
});

it('resolveEpisodeRuntimeMinutes uses episode override then project default', () => {
  const project = { type: 'sitcom', format: 'show' as const, generationSettings: { runtimeMinutes: 12 } };
  assert.equal(resolveEpisodeRuntimeMinutes({ runtimeMinutes: 22 }, project), 22);
  assert.equal(resolveEpisodeRuntimeMinutes({ runtimeMinutes: 5 }, project), 5);
  assert.equal(resolveEpisodeRuntimeMinutes({}, project), 12);
});
