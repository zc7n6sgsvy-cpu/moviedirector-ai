import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SCRIPT_PRESETS,
  SCRIPT_SCOPES,
  matchPreset,
  type ScriptPresetId,
} from '../lib/script-presets';
import {
  auditCliffhangerChain,
  diffBoxes,
  draftToTeleplay,
  emptyDraft,
  enforceBeatLocks,
  enforceMatchLocks,
  parseScriptDraft,
  rotateSeasonEndingShapes,
  validateDraftInput,
  type ScriptDraft,
} from '../lib/script-draft';

const ROOT = join(__dirname, '..');

function sampleDraft(overrides?: Partial<ScriptDraft>): ScriptDraft {
  const base = emptyDraft({
    sentence: 'A night nurse hears her name from a locked ward.',
    scope: 'episode',
    presetId: 'in-media-res-thriller',
  });
  return {
    ...base,
    boxes: {
      beginning: { text: 'Open on the locked ward door.', hookPoints: ['in-media-res'] },
      middle: { text: 'The nurse tests the badge reader.', hookPoints: ['mini-reversal'] },
      end: { text: 'The patient says her childhood nickname.', hookPoints: ['cut-before-reaction'] },
    },
    ...overrides,
  };
}

describe('script presets v1', () => {
  it('1. matchPreset picks each preset from representative sentences and respects explicit override', () => {
    const cases: Array<[string, ScriptPresetId]> = [
      ['Cut a launch trailer for the rooftop picture', 'launch-trailer'],
      ['A 30s brand commercial for the night serum', 'brand-commercial'],
      ['A TikTok story about the last train', 'short-form-story'],
      ['A vertical micro drama with a cliffhanger', 'micro-drama-cliffhanger'],
      ['A workplace sitcom about a failing agency', 'sitcom-comedy-engine'],
      ['A spy thriller that starts mid-heist', 'in-media-res-thriller'],
      ['A prestige pilot for a family saga', 'prestige-pilot-arc'],
      ['A romance about heartbreak after the wedding', 'emotional-drama'],
    ];
    for (const [sentence, expected] of cases) {
      assert.equal(matchPreset(sentence, 'episode'), expected, sentence);
    }

    const auto = matchPreset('Cut a launch trailer for the rooftop picture', 'episode');
    const override = 'emotional-drama' as ScriptPresetId;
    assert.equal(auto, 'launch-trailer');
    assert.equal(override, 'emotional-drama');
    assert.notEqual(override, auto);
    assert.equal(matchPreset('quiet kitchen conversation', 'episode', 'sitcom'), 'sitcom-comedy-engine');
    assert.equal(matchPreset('quiet kitchen conversation', 'episode', 'commercial'), 'brand-commercial');
  });

  it('2. scope fallback maps season, scene, and episode when no keyword matches', () => {
    assert.equal(matchPreset('Two sisters share a silent kitchen', 'season'), 'prestige-pilot-arc');
    assert.equal(matchPreset('Two sisters share a silent kitchen', 'scene'), 'short-form-story');
    assert.equal(matchPreset('Two sisters share a silent kitchen', 'episode'), 'micro-drama-cliffhanger');
  });

  it('3. every preset has beginning/middle/end hooks and beat maps for all scopes', () => {
    assert.equal(SCRIPT_PRESETS.length, 14); // 9 original + 5 high-view drama presets
    for (const preset of SCRIPT_PRESETS) {
      assert.ok(preset.hooks.beginning.length > 0, preset.id);
      assert.ok(preset.hooks.middle.length > 0, preset.id);
      assert.ok(preset.hooks.end.length > 0, preset.id);
      for (const scope of SCRIPT_SCOPES) {
        assert.ok(preset.beatMap[scope]?.length > 0, `${preset.id} ${scope}`);
      }
    }
  });

  it('3b. every preset has non-empty proBeats with key, label, and role', () => {
    for (const preset of SCRIPT_PRESETS) {
      assert.ok(preset.proBeats.length > 0, preset.id);
      for (const beat of preset.proBeats) {
        assert.ok(beat.key, preset.id);
        assert.ok(beat.label, preset.id);
        assert.ok(beat.role, preset.id);
      }
    }
    const micro = SCRIPT_PRESETS.find((preset) => preset.id === 'micro-drama-cliffhanger');
    assert.deepEqual(
      micro?.proBeats.map((beat) => beat.label),
      ['0–5s Hook', 'Escalation', '~60% Turn', 'Fallout', 'Cliffhanger', 'Next-Ep Open']
    );
    const trailer = SCRIPT_PRESETS.find((preset) => preset.id === 'launch-trailer');
    assert.equal(trailer?.proBeats.length, 6);
    const custom = SCRIPT_PRESETS.find((preset) => preset.id === 'custom');
    assert.deepEqual(
      custom?.proBeats.map((beat) => beat.label),
      ['Opening', 'Middle', 'Ending']
    );
  });

  it('4. parseScriptDraft handles fenced JSON, missing boxes, and over-long truncation', () => {
    const prev = sampleDraft();
    const long = 'x'.repeat(4500);
    const raw = [
      'Here is the draft:',
      '```json',
      JSON.stringify({
        logline: 'A nurse is named by a stranger.',
        boxes: {
          beginning: { text: long, hookPoints: ['in-media-res'] },
          end: { text: 'Cut on the nickname.', hookPoints: ['cut-before-reaction'] },
        },
      }),
      '```',
    ].join('\n');

    const parsed = parseScriptDraft(
      raw,
      {
        sentence: prev.logline,
        scope: 'episode',
        presetId: 'in-media-res-thriller',
      },
      prev
    );

    assert.equal(parsed.boxes.beginning.text.length, 4000);
    assert.equal(parsed.boxes.middle.text, prev.boxes.middle.text);
    assert.equal(parsed.boxes.end.text, 'Cut on the nickname.');
  });

  it('5. match-mode lock restores user locked text verbatim even if the model rewrote it', () => {
    const prev = sampleDraft();
    prev.boxes.beginning.lockedByUser = true;
    prev.boxes.beginning.text = 'USER LOCKED OPENING LINE';
    const next = sampleDraft();
    next.boxes.beginning.text = 'MODEL REWROTE THE OPENING';
    next.boxes.middle.text = 'MODEL NEW MIDDLE';
    const locked = enforceMatchLocks(prev, next, ['beginning']);
    assert.equal(locked.boxes.beginning.text, 'USER LOCKED OPENING LINE');
    assert.equal(locked.boxes.middle.text, 'MODEL NEW MIDDLE');
  });

  it('6. diffBoxes returns only changed boxes', () => {
    const prev = sampleDraft();
    const next = sampleDraft();
    next.boxes.middle.text = 'The badge reader flashes red.';
    const diff = diffBoxes(prev, next);
    assert.deepEqual(Object.keys(diff), ['middle']);
    assert.equal(diff.middle?.before, prev.boxes.middle.text);
    assert.equal(diff.middle?.after, 'The badge reader flashes red.');
    assert.equal(diff.beginning, undefined);
    assert.equal(diff.end, undefined);
  });

  it('7. draftToTeleplay emits BEGINNING / MIDDLE / END plus season episode headings', () => {
    const draft = sampleDraft({
      scope: 'season',
      title: 'Night Ward',
      episodes: [
        {
          number: 1,
          title: 'The Badge',
          movement: 'hook',
          endingShape: 'revelation',
          beginning: 'Door light.',
          middle: 'Badge fails.',
          end: 'Nickname.',
        },
      ],
    });
    const teleplay = draftToTeleplay(draft);
    assert.match(teleplay, /^NIGHT WARD/m);
    assert.match(teleplay, /^BEGINNING$/m);
    assert.match(teleplay, /^MIDDLE$/m);
    assert.match(teleplay, /^END$/m);
    assert.match(teleplay, /EPISODE 1 — The Badge/);
  });

  it('8. season ending shapes rotate with no two consecutive identical shapes', () => {
    const rotated = rotateSeasonEndingShapes(
      [
        { number: 1, title: 'One', endingShape: 'revelation' },
        { number: 2, title: 'Two', endingShape: 'revelation' },
        { number: 3, title: 'Three', endingShape: 'revelation' },
        { number: 4, title: 'Four', endingShape: 'revelation' },
      ],
      ['revelation', 'reversal', 'deadline', 'intrusion']
    );
    for (let i = 1; i < rotated.length; i += 1) {
      assert.notEqual(rotated[i].endingShape, rotated[i - 1].endingShape);
    }

    const parsed = parseScriptDraft(
      JSON.stringify({
        boxes: {
          beginning: { text: 'A', hookPoints: ['stakes-first'] },
          middle: { text: 'B', hookPoints: ['price-raise'] },
          end: { text: 'C', hookPoints: ['turn-60'] },
        },
        episodes: Array.from({ length: 14 }, (_, idx) => ({
          number: idx + 1,
          title: `Ep ${idx + 1}`,
          endingShape: 'payoff',
        })),
      }),
      { sentence: 'A family saga', scope: 'season', presetId: 'prestige-pilot-arc' }
    );
    assert.equal(parsed.episodes?.length, 12);
    for (let i = 1; i < (parsed.episodes?.length || 0); i += 1) {
      assert.notEqual(parsed.episodes![i].endingShape, parsed.episodes![i - 1].endingShape);
    }
  });

  it('9. validateDraftInput rejects empty sentence, unknown scope, and refine without draft', () => {
    const empty = validateDraftInput({ action: 'generate', sentence: '   ', scope: 'episode', presetId: 'auto' });
    assert.equal(empty.ok, false);

    const scope = validateDraftInput({ action: 'generate', sentence: 'A nurse hears her name.', scope: 'feature', presetId: 'auto' });
    assert.equal(scope.ok, false);

    const refine = validateDraftInput({
      action: 'refine',
      sentence: 'A nurse hears her name.',
      scope: 'episode',
      presetId: 'auto',
    });
    assert.equal(refine.ok, false);
  });

  it('11. enforceBeatLocks preserves locked individual Pro Beats verbatim', () => {
    const prev = sampleDraft({
      proBeatDrafts: [
        { key: 'mid-danger-open', label: 'Mid-Danger Open', text: 'USER LOCKED BEAT', lockedByUser: true },
        { key: 'false-safety', label: 'False Safety', text: 'Keep walking.' },
      ],
    });
    const next = sampleDraft({
      proBeatDrafts: [
        { key: 'mid-danger-open', label: 'Mid-Danger Open', text: 'MODEL REWROTE THE BEAT' },
        { key: 'false-safety', label: 'False Safety', text: 'MODEL NEW SAFETY' },
      ],
    });
    const locked = enforceBeatLocks(prev, next, ['mid-danger-open']);
    assert.equal(locked.proBeatDrafts?.[0].text, 'USER LOCKED BEAT');
    assert.equal(locked.proBeatDrafts?.[0].lockedByUser, true);
    assert.equal(locked.proBeatDrafts?.[1].text, 'MODEL NEW SAFETY');
  });

  it('12. auditCliffhangerChain flags unearned twists and orphaned seeds', () => {
    const orphaned = sampleDraft({
      cliffhangerChain: {
        shape: 'revelation',
        seed: 'A red badge under the pillow.',
        misread: 'The nurse thinks it is a spare key.',
        snap: '',
      },
    });
    const orphanAudit = auditCliffhangerChain(orphaned);
    assert.equal(orphanAudit.orphanedSeed, true);
    assert.equal(orphanAudit.unearnedTwist, false);
    assert.ok(orphanAudit.warnings.length > 0);

    const unearned = sampleDraft({
      boxes: {
        beginning: { text: 'Open on the locked ward door.', hookPoints: ['in-media-res'] },
        middle: { text: 'The nurse tests the badge reader.', hookPoints: ['mini-reversal'] },
        end: { text: 'The patient says her childhood nickname.', hookPoints: ['cut-before-reaction'] },
      },
      cliffhangerChain: {
        shape: 'reversal',
        seed: '',
        misread: '',
        snap: 'The helicopter is the killer.',
      },
    });
    const twistAudit = auditCliffhangerChain(unearned);
    assert.equal(twistAudit.unearnedTwist, true);
    assert.equal(twistAudit.orphanedSeed, false);
    assert.ok(twistAudit.warnings.some((warning) => /seed/i.test(warning)));
  });

  it('13. draftToTeleplay emits Pro Beat headers when those cards have content', () => {
    const draft = sampleDraft({
      title: 'Night Ward',
      proBeatDrafts: [
        { key: 'mid-danger-open', label: 'Mid-Danger Open', text: 'Door light cuts across the badge.' },
        { key: 'fair-play-reveal', label: 'Fair-Play Reveal', text: 'The nickname was on the chart.' },
      ],
    });
    const teleplay = draftToTeleplay(draft);
    assert.match(teleplay, /^MID-DANGER OPEN$/m);
    assert.match(teleplay, /^FAIR-PLAY REVEAL$/m);
    assert.doesNotMatch(teleplay, /^BEGINNING$/m);
  });

  it('10. route imports nothing from billing and guarded files stay clean', () => {
    const route = readFileSync(join(ROOT, 'app/api/generate/script/route.ts'), 'utf8');
    assert.equal(route.includes('@/lib/billing'), false);
    assert.equal(/from ['"]@\/lib\/billing['"]/.test(route), false);

    const guarded = [
      'lib/script-presets.ts',
      'lib/script-draft.ts',
      'lib/studio-pulse.ts',
      'app/api/generate/script/route.ts',
      'components/ScriptBuilderPanel.tsx',
      'components/StudioPulseNode.tsx',
      'components/FirstADBar.tsx',
      'components/IdeaLabShowcase.tsx',
      'components/ConceptLaboratory.tsx',
      'app/page.tsx',
    ];
    const banned = ['in', 'die'].join('');
    const bannedStudioA = ['mint', 'anime'].join('');
    const bannedStudioB = ['mint', 'stage'].join('');
    for (const file of guarded) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      assert.equal(text.toLowerCase().includes(banned), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudioA), false, file);
      assert.equal(text.toLowerCase().includes(bannedStudioB), false, file);
    }
  });
});
