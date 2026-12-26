import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TURNAROUND_PANELS,
  buildTurnaroundSheetPrompt,
  compileSealedShotPrompt,
  scheduleAnchorFirstShots,
} from '../lib/turnaround-consistency';
import { planGrok15References } from '../lib/reference-planner';
import { planAutopilotPipeline } from '../lib/mcp-autopilot';
import type { Project, Shot } from '../lib/types';

describe('6-panel turnaround sheet, sealed prompt compiler, and anchor-first scheduler', () => {
  it('builds a 6-panel numbered turnaround sheet prompt with verbatim ALWAYS / NEVER invariance rules', () => {
    assert.equal(TURNAROUND_PANELS.length, 6);
    const prompt = buildTurnaroundSheetPrompt({
      name: 'Commander Kael',
      role: 'Lead',
      medium: 'cinematic anime',
      faceNotes: 'Sharp jaw, scar over left brow, ice-blue eyes',
      wardrobe: 'Open-faced silver helmet, dark indigo coat',
      signatureProp: 'Twin obsidian daggers',
      doNotChange: 'Open-faced helmet ALWAYS visible; never close visor or change eye color.',
    });
    for (let n = 1; n <= 6; n++) {
      assert.ok(prompt.includes(`Panel ${n} (`), `Missing Panel ${n}`);
    }
    assert.ok(prompt.includes('ALWAYS:'));
    assert.ok(prompt.includes('NEVER: Open-faced helmet ALWAYS visible'));
    assert.ok(prompt.includes('Twin obsidian daggers'));
  });

  it('compiles a 4-block sealed storyboard prompt with 180-degree left/right lock and vendor reference tags', () => {
    const compiled = compileSealedShotPrompt({
      chapterOrScene: 'Chapter 2 - Rooftop Clash',
      durationSec: 10,
      visualStyle: 'Dark anime cel shading',
      beatSummary: 'Kael parries Vex on the rain-slick spire',
      characters: [
        { name: 'Kael', faceNotes: 'Scar over left brow', doNotChange: 'Never close helmet visor' },
        { name: 'Vex', wardrobe: 'Crimson cloak' },
      ],
      screenLeft: ['Kael'],
      screenRight: ['Vex'],
      cameraDirection: 'Low-angle tracking arc',
      actionBeat: 'Kael deflects Vex downward slash with sparks flying',
      referenceSyntax: 'kling',
    });
    assert.ok(compiled.blocks.header.includes('Chapter 2 - Rooftop Clash'));
    assert.ok(compiled.blocks.characterInvariance.includes('(@Image1)'));
    assert.ok(compiled.blocks.characterInvariance.includes('(@Image2)'));
    assert.ok(compiled.blocks.spatialLock.includes('Screen-LEFT: Kael'));
    assert.ok(compiled.blocks.spatialLock.includes('Screen-RIGHT: Vex'));
    assert.ok(compiled.blocks.spatialLock.includes('180-degree'));
  });

  it('schedules anchor close-ups BEFORE wide/action shots while preserving story order for assembly', () => {
    const schedule = scheduleAnchorFirstShots(
      [
        { id: 's1', storyIndex: 1, prompt: 'Wide establishing battle across the frozen valley', shotType: 'wide', characterNames: ['Kael', 'Vex'] },
        { id: 's2', storyIndex: 2, prompt: 'Tight close-up of Kael eyes narrowing', shotType: 'close-up', characterNames: ['Kael'] },
        { id: 's3', storyIndex: 3, prompt: 'Medium close-up reaction of Vex smirking', shotType: 'mcu', characterNames: ['Vex'] },
      ],
      []
    );
    assert.equal(schedule.anchorCount, 2);
    assert.equal(schedule.dependentCount, 1);
    assert.deepEqual(
      schedule.renderQueue.map((s) => s.id),
      ['s2', 's3', 's1']
    );
    assert.deepEqual(schedule.storyOrderIds, ['s1', 's2', 's3']);
  });

  it('prioritizes character turnaround_sheet ahead of front_neutral in planGrok15References', () => {
    const project = {
      id: 'p1',
      title: 'Test',
      characters: [{ id: 'c1', name: 'Kael', description: 'Hero', referenceImageUrl: 'https://cdn.moviedirector.ai/front.jpg' }],
      shots: [],
    } as unknown as Project;
    const shot = { id: 'sh1', number: 1, prompt: 'Kael draws his blade', characterIds: ['c1'] } as unknown as Shot;

    const plan = planGrok15References({
      project,
      shot,
      prompt: 'Kael draws his blade',
      characterBanks: [
        {
          id: 'cb1',
          name: 'Kael',
          plates: [
            { role: 'front_neutral', imageUrl: 'https://cdn.moviedirector.ai/front.jpg' },
            { role: 'turnaround_sheet', imageUrl: 'https://cdn.moviedirector.ai/turnaround-6panel.jpg' },
          ],
        } as never,
      ],
    });
    assert.ok(plan.refs.length >= 2);
    assert.equal(plan.refs[0].role, 'character_turnaround_sheet');
    assert.equal(plan.refs[0].url, 'https://cdn.moviedirector.ai/turnaround-6panel.jpg');
  });

  it('includes anchorFirstSchedule inside MCP planAutopilotPipeline output', () => {
    const res = planAutopilotPipeline({
      sourceText: 'INT. WAR ROOM - NIGHT\nKAEL looks at the map.\nKAEL\nMove at dawn.\nEXT. CANYON - DAWN\nWide establishing battle across the ridge.',
      maxCredits: 500,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(res.anchorFirstSchedule);
    assert.ok(res.anchorFirstSchedule.renderQueue.length >= 1);
  });
});
