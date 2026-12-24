/**
 * Smart Editor Quality Report — deterministic edit QA against industry editing standards.
 *
 * Inspects a VideoAnalysisIR (shots + AudioProfile) plus optional bridge gaps and voice
 * critiques, and emits timestamped findings with recommended fix actions.
 * Pure TypeScript: no LLM, no network, no paid calls, no ffmpeg.
 *
 * AudioProfile fields used (the only ones that exist): lufs, peakDb, speechSegments,
 * silenceRanges, musicCues. Note: the analyzer stores ffmpeg mean_volume in the lufs
 * field, so loudness checks treat it as an approximate loudness reading.
 */

import type { AudioProfile, ShotAnalysis, TimeRange, VideoAnalysisIR } from '@/lib/editor/types';
import type { VoiceCritiqueSummary } from '@/lib/types';

export type EditFindingSeverity = 'pass' | 'polish' | 'below_standard';
export type EditFindingCategory = 'pacing' | 'dead_air' | 'audio' | 'continuity' | 'voice' | 'hook';
export type EditFixAction = 'trim' | 'split' | 'bridge_shot' | 'redub_tts' | 'regenerate_video' | 'normalize_audio' | 'add_cutaway' | 'keep';
export type EditGrade = 'release_ready' | 'needs_polish' | 'below_standard';

export type EditFinding = {
  id: string;
  category: EditFindingCategory;
  severity: EditFindingSeverity;
  startSec: number;
  endSec: number;
  shotId?: string;
  title: string;
  reason: string;
  recommendation: string;
  fixAction: EditFixAction;
  /** Timeline position to jump to when reviewing this finding (defaults to startSec). */
  seekSec: number;
  /** True when a silence was kept on purpose (intentional beat / pause). */
  intentional?: boolean;
  /** True when the finding comes from caller-supplied check metadata rather than measured analysis. */
  suppliedMetadata?: boolean;
};

export type BridgeGapInput = {
  fromShotId?: string;
  toShotId?: string;
  atSec?: number;
  startSec?: number;
  endSec?: number;
  needsBridge?: boolean;
  hasBridge?: boolean;
  reason?: string;
};

export type VoiceCritiqueInput = Partial<VoiceCritiqueSummary> & {
  shotId?: string;
  startSec?: number;
  endSec?: number;
  label?: string;
};

export type EditQualityReport = {
  ok: true;
  clipId: string;
  durationSec: number;
  overallScore: number;
  grade: EditGrade;
  counts: Record<EditFindingSeverity, number>;
  findings: EditFinding[];
  topFixes: EditFinding[];
  summary: string;
  thresholds: typeof EDIT_QA_THRESHOLDS;
  dispatched: false;
  dryRun: true;
  charged: false;
  creditsCharged: 0;
};

export const EDIT_QA_THRESHOLDS = Object.freeze({
  longHoldPolishSec: 8,
  longHoldBelowSec: 12,
  staticMotionMax: 0.35,
  microCutBelowSec: 0.8,
  microCutPolishSec: 1.2,
  leadingSilencePolishSec: 1.0,
  leadingSilenceBelowSec: 2.5,
  internalSilencePolishSec: 1.5,
  internalSilenceBelowSec: 3.0,
  peakClipDb: -0.5,
  peakHotDb: -1.0,
  loudMaxDb: -9,
  quietMinDb: -30,
  targetLoudnessDb: -16,
});

export type EndingHookInput = {
  hasCliffhanger?: boolean;
  note?: string;
  tailSilenceSec?: number;
};

export type VisualFlagKind = 'character_drift' | 'visual_artifact' | 'continuity_break';
export const VISUAL_FLAG_KINDS: VisualFlagKind[] = ['character_drift', 'visual_artifact', 'continuity_break'];

/** Caller-supplied visual check metadata. The report never claims to have run vision analysis itself. */
export type VisualFlagInput = {
  startSec: number;
  endSec: number;
  shotId?: string;
  kind: VisualFlagKind;
  note?: string;
};

export type QualityReportInput = {
  analysis: VideoAnalysisIR;
  bridgeGaps?: BridgeGapInput[];
  voiceCritiques?: VoiceCritiqueInput[];
  targetPacingSec?: number;
  intentionalSilenceRanges?: TimeRange[];
  endingHook?: EndingHookInput;
  visualFlags?: VisualFlagInput[];
};

function cleanRanges(ranges: unknown): TimeRange[] {
  if (!Array.isArray(ranges)) return [];
  return ranges
    .filter((r): r is TimeRange => Boolean(r) && typeof r === 'object' && Number.isFinite((r as TimeRange).startSec) && Number.isFinite((r as TimeRange).endSec))
    .map((r) => ({ startSec: Math.max(0, Math.min(r.startSec, r.endSec)), endSec: Math.max(r.startSec, r.endSec) }))
    .slice(0, 500);
}

function overlapSec(a: TimeRange, ranges: TimeRange[]): number {
  return ranges.reduce((acc, r) => acc + Math.max(0, Math.min(a.endSec, r.endSec) - Math.max(a.startSec, r.startSec)), 0);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmt(n: number): string {
  const s = Math.max(0, n);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m + ':' + r.toFixed(1).padStart(4, '0');
}

function coveredByMusic(range: TimeRange, music: TimeRange[]): boolean {
  const len = range.endSec - range.startSec;
  if (len <= 0) return false;
  const covered = music.reduce((acc, m) => acc + Math.max(0, Math.min(range.endSec, m.endSec) - Math.max(range.startSec, m.startSec)), 0);
  return covered / len >= 0.6;
}

export function buildEditQualityReport(input: QualityReportInput): EditQualityReport {
  const { analysis } = input;
  const T = EDIT_QA_THRESHOLDS;
  const duration = analysis.durationSec;
  const shots: ShotAnalysis[] = [...(analysis.shots || [])].sort((a, b) => a.startSec - b.startSec || a.index - b.index);
  const audio: AudioProfile = analysis.audioProfile || { lufs: null, peakDb: null, speechSegments: [], silenceRanges: [], musicCues: [] };
  const target = typeof input.targetPacingSec === 'number' && input.targetPacingSec > 0 ? input.targetPacingSec : null;
  const findings: EditFinding[] = [];
  let n = 0;
  const add = (f: Omit<EditFinding, 'id' | 'seekSec'> & { seekSec?: number }) => {
    n += 1;
    const startSec = round2(Math.max(0, f.startSec));
    findings.push({
      id: 'finding-' + n,
      ...f,
      startSec,
      endSec: round2(Math.max(f.startSec, f.endSec)),
      seekSec: round2(Math.max(0, typeof f.seekSec === 'number' && Number.isFinite(f.seekSec) ? f.seekSec : startSec)),
    });
  };
  const intentional = cleanRanges(input.intentionalSilenceRanges);
  const isIntentional = (range: TimeRange) => {
    const len = range.endSec - range.startSec;
    return len > 0 && intentional.length > 0 && overlapSec(range, intentional) / len >= 0.8;
  };

  // ---- Pacing / hold length -------------------------------------------------
  const microPolish: ShotAnalysis[] = [];
  for (const shot of shots) {
    const len = shot.endSec - shot.startSec;
    if (len <= 0) continue;
    const motion = typeof shot.motionIntensity === 'number' ? shot.motionIntensity : 0;
    const staticHold = motion <= T.staticMotionMax && !/mov|pan|track|handheld|push|drift/i.test(shot.cameraMotion || '');
    const holdLimit = target ? Math.max(T.longHoldPolishSec, target * 2) : T.longHoldPolishSec;
    if (len > T.longHoldBelowSec) {
      add({
        category: 'pacing',
        severity: 'below_standard',
        startSec: shot.startSec,
        endSec: shot.endSec,
        shotId: shot.shotId,
        title: (staticHold ? 'Static hold' : 'Long hold') + ' of ' + len.toFixed(1) + 's',
        reason: 'Shot holds for ' + len.toFixed(1) + 's (' + fmt(shot.startSec) + '–' + fmt(shot.endSec) + '), beyond the ' + T.longHoldBelowSec + 's ceiling for a single uncut shot in narrative editing.',
        recommendation: 'Split the shot or cut away to a reaction / insert, keeping the hold under ' + T.longHoldPolishSec + 's unless the stillness is intentional.',
        fixAction: staticHold ? 'add_cutaway' : 'split',
      });
    } else if (len > holdLimit) {
      add({
        category: 'pacing',
        severity: 'polish',
        startSec: shot.startSec,
        endSec: shot.endSec,
        shotId: shot.shotId,
        title: (staticHold ? 'Static hold' : 'Long hold') + ' of ' + len.toFixed(1) + 's',
        reason: 'Shot holds for ' + len.toFixed(1) + 's, longer than the ' + holdLimit + 's pacing guide.',
        recommendation: 'Trim the tail or add a cutaway to keep momentum.',
        fixAction: 'trim',
      });
    }
    if (len < T.microCutBelowSec) {
      add({
        category: 'pacing',
        severity: 'below_standard',
        startSec: shot.startSec,
        endSec: shot.endSec,
        shotId: shot.shotId,
        title: 'Micro-cut of ' + len.toFixed(2) + 's',
        reason: 'Shot is only ' + len.toFixed(2) + 's, under the ' + T.microCutBelowSec + 's readability floor; viewers cannot register the image.',
        recommendation: 'Extend the shot or merge it with the neighbour.',
        fixAction: 'trim',
      });
    } else if (len < T.microCutPolishSec) {
      microPolish.push(shot);
    }
  }
  if (microPolish.length >= 2) {
    for (const shot of microPolish) {
      const len = shot.endSec - shot.startSec;
      add({
        category: 'pacing',
        severity: 'polish',
        startSec: shot.startSec,
        endSec: shot.endSec,
        shotId: shot.shotId,
        title: 'Short cut of ' + len.toFixed(2) + 's (repeated)',
        reason: len.toFixed(2) + 's shot; ' + microPolish.length + ' shots are under ' + T.microCutPolishSec + 's, which reads as erratic pacing.',
        recommendation: 'Lengthen the short cuts or vary the rhythm so the sequence breathes.',
        fixAction: 'trim',
      });
    }
  }

  // ---- Dead air / silence ---------------------------------------------------
  const silences = [...(audio.silenceRanges || [])].sort((a, b) => a.startSec - b.startSec);
  for (const s of silences) {
    const len = s.endSec - s.startSec;
    if (len <= 0) continue;
    if (coveredByMusic(s, audio.musicCues || [])) continue;
    const leading = s.startSec <= 0.05;
    const trailing = s.endSec >= duration - 0.05;
    if (isIntentional(s)) {
      const whereI = leading && trailing ? 'Whole clip' : leading ? 'Leading' : trailing ? 'Trailing' : 'Internal';
      add({
        category: 'dead_air',
        severity: 'pass',
        startSec: s.startSec,
        endSec: s.endSec,
        intentional: true,
        title: 'Intentional silence drop (' + whereI.toLowerCase() + ', ' + len.toFixed(1) + 's)',
        reason: whereI + ' silence from ' + fmt(s.startSec) + ' to ' + fmt(s.endSec) + ' falls inside a marked intentional beat / pause, so it is kept as a deliberate silence drop rather than penalized as dead air.',
        recommendation: 'Keep the intentional pause. Remove the intentional marker only if the beat no longer needs it.',
        fixAction: 'keep',
      });
      continue;
    }
    const edge = leading || trailing;
    const polishAt = edge ? T.leadingSilencePolishSec : T.internalSilencePolishSec;
    const belowAt = edge ? T.leadingSilenceBelowSec : T.internalSilenceBelowSec;
    if (len < polishAt) continue;
    const where = leading && trailing ? 'Whole clip' : leading ? 'Leading' : trailing ? 'Trailing' : 'Internal';
    add({
      category: 'dead_air',
      severity: len >= belowAt ? 'below_standard' : 'polish',
      startSec: s.startSec,
      endSec: s.endSec,
      title: where + ' silence of ' + len.toFixed(1) + 's',
      reason: where + ' dead air from ' + fmt(s.startSec) + ' to ' + fmt(s.endSec) + ' with no speech or music bed.',
      recommendation: edge ? 'Trim the ' + (leading && !trailing ? 'head' : 'tail') + ' so the cut starts and ends on content.' : 'Tighten the gap or cover it with room tone, music, or a cutaway.',
      fixAction: edge ? 'trim' : 'add_cutaway',
    });
  }
  if (!analysis.hasAudio) {
    add({
      category: 'audio',
      severity: 'polish',
      startSec: 0,
      endSec: duration,
      title: 'No audio track',
      reason: 'The clip has no audio track.',
      recommendation: 'Add dialogue, ambience, or music before release unless the piece is intentionally silent.',
      fixAction: 'normalize_audio',
    });
  }

  // ---- Audio quality --------------------------------------------------------
  if (analysis.hasAudio) {
    if (typeof audio.peakDb === 'number') {
      if (audio.peakDb >= T.peakClipDb) {
        add({
          category: 'audio',
          severity: 'below_standard',
          startSec: 0,
          endSec: duration,
          title: 'Clipping risk (peak ' + audio.peakDb.toFixed(1) + ' dB)',
          reason: 'Peak level ' + audio.peakDb.toFixed(1) + ' dB is at or above ' + T.peakClipDb + ' dB, so transients are likely clipped.',
          recommendation: 'Lower the gain and apply a limiter or normalize to leave headroom.',
          fixAction: 'normalize_audio',
        });
      } else if (audio.peakDb >= T.peakHotDb) {
        add({
          category: 'audio',
          severity: 'polish',
          startSec: 0,
          endSec: duration,
          title: 'Hot peaks (peak ' + audio.peakDb.toFixed(1) + ' dB)',
          reason: 'Peak level ' + audio.peakDb.toFixed(1) + ' dB leaves almost no headroom.',
          recommendation: 'Normalize with about -1 dB of headroom.',
          fixAction: 'normalize_audio',
        });
      }
    }
    if (typeof audio.lufs === 'number') {
      if (audio.lufs > T.loudMaxDb) {
        add({
          category: 'audio',
          severity: 'below_standard',
          startSec: 0,
          endSec: duration,
          title: 'Loudness too high (' + audio.lufs.toFixed(1) + ' dB)',
          reason: 'Average loudness ' + audio.lufs.toFixed(1) + ' dB is well above delivery targets (about ' + T.targetLoudnessDb + ' dB for online platforms).',
          recommendation: 'Normalize loudness down toward the delivery target.',
          fixAction: 'normalize_audio',
        });
      } else if (audio.lufs < T.quietMinDb) {
        add({
          category: 'audio',
          severity: 'polish',
          startSec: 0,
          endSec: duration,
          title: 'Loudness too low (' + audio.lufs.toFixed(1) + ' dB)',
          reason: 'Average loudness ' + audio.lufs.toFixed(1) + ' dB is below ' + T.quietMinDb + ' dB; dialogue may be hard to hear.',
          recommendation: 'Raise dialogue level and normalize toward the delivery target.',
          fixAction: 'normalize_audio',
        });
      }
    }
    // Abrupt tails: a shot boundary that lands inside a speech segment (dialogue cut mid-line).
    for (let i = 1; i < shots.length; i++) {
      const cut = shots[i].startSec;
      // Only a cut that lands in the final fraction of a speech segment clips the tail of the line.
      const seg = (audio.speechSegments || []).find((sp) => sp.startSec + 0.15 < cut && sp.endSec > cut && sp.endSec - cut <= 0.3);
      if (seg) {
        add({
          category: 'audio',
          severity: 'polish',
          startSec: Math.max(seg.startSec, cut - 0.5),
          endSec: Math.min(seg.endSec, cut + 0.5),
          shotId: shots[i].shotId,
          title: 'Abrupt audio tail at cut ' + fmt(cut),
          reason: 'The cut at ' + fmt(cut) + ' lands inside a speech segment (' + fmt(seg.startSec) + '–' + fmt(seg.endSec) + '), which can clip a word or breath.',
          recommendation: 'Move the cut to a pause, or add a short audio crossfade or J-/L-cut.',
          fixAction: 'trim',
        });
      }
    }
    // Dropouts: speech segment fully swallowed by a silence range (inconsistent detection).
    for (const sp of audio.speechSegments || []) {
      const swallowed = silences.find((s) => s.startSec <= sp.startSec + 0.01 && s.endSec >= sp.endSec - 0.01);
      if (swallowed) {
        add({
          category: 'audio',
          severity: 'polish',
          startSec: sp.startSec,
          endSec: sp.endSec,
          title: 'Possible audio dropout',
          reason: 'A speech segment sits entirely inside a silent range.',
          recommendation: 'Check the track for dropouts and restore or replace the audio.',
          fixAction: 'normalize_audio',
        });
      }
    }
  }

  // ---- Continuity / bridge coverage -----------------------------------------
  const gaps = Array.isArray(input.bridgeGaps) ? input.bridgeGaps : [];
  for (const gap of gaps) {
    const needs = gap.needsBridge === true || (gap.needsBridge === undefined && gap.hasBridge !== true);
    if (!needs) continue;
    const from = shots.find((s) => s.shotId === gap.fromShotId);
    const to = shots.find((s) => s.shotId === gap.toShotId);
    const at = typeof gap.atSec === 'number' ? gap.atSec : from ? from.endSec : to ? to.startSec : typeof gap.startSec === 'number' ? gap.startSec : 0;
    const start = typeof gap.startSec === 'number' ? gap.startSec : Math.max(0, at - 0.5);
    const end = typeof gap.endSec === 'number' ? gap.endSec : Math.min(duration, at + 0.5);
    add({
      category: 'continuity',
      severity: 'below_standard',
      startSec: start,
      endSec: end,
      shotId: gap.toShotId || gap.fromShotId,
      title: 'Scene jump without bridge' + (gap.fromShotId && gap.toShotId ? ' (' + gap.fromShotId + ' → ' + gap.toShotId + ')' : ''),
      reason: gap.reason || 'Adjacent shots jump location, time, or cast with no bridge or transition cue.',
      recommendation: 'Add a Bridge Creator transition between the two shots, or insert a cutaway / establishing bridge shot.',
      fixAction: 'bridge_shot',
    });
  }
  if (!gaps.length) {
    // Heuristic: hard cut between shots with disjoint detected casts and a day/night lighting change.
    for (let i = 1; i < shots.length; i++) {
      const a = shots[i - 1];
      const b = shots[i];
      const castA = new Set((a.characters || []).map((c) => c.label.toLowerCase()));
      const castB = new Set((b.characters || []).map((c) => c.label.toLowerCase()));
      const disjoint = castA.size > 0 && castB.size > 0 && ![...castA].some((c) => castB.has(c));
      const lightJump = Boolean(a.lighting && b.lighting && a.lighting !== b.lighting && /night|day|dark|bright/i.test(a.lighting + ' ' + b.lighting));
      if (disjoint && lightJump) {
        add({
          category: 'continuity',
          severity: 'polish',
          startSec: Math.max(0, b.startSec - 0.5),
          endSec: Math.min(duration, b.startSec + 0.5),
          shotId: b.shotId,
          title: 'Possible unbridged scene jump at ' + fmt(b.startSec),
          reason: 'Cast and lighting both change across the cut at ' + fmt(b.startSec) + ', which often marks a scene or location jump.',
          recommendation: 'Confirm continuity; if this is a scene change, add a Bridge Creator transition or establishing cutaway.',
          fixAction: 'bridge_shot',
        });
      }
    }
  }

  // ---- Voice delivery -------------------------------------------------------
  const critiques = Array.isArray(input.voiceCritiques) ? input.voiceCritiques : [];
  critiques.forEach((vc, idx) => {
    if (!vc || !vc.status || vc.status === 'pass') return;
    const shot = shots.find((s) => s.shotId === vc.shotId);
    const start = typeof vc.startSec === 'number' ? vc.startSec : shot ? shot.startSec : 0;
    const end = typeof vc.endSec === 'number' ? vc.endSec : shot ? shot.endSec : duration;
    const regen = vc.recommendedAction === 'regen_video_audio' || (vc.status === 'regen_recommended' && vc.source === 'video_audio');
    add({
      category: 'voice',
      severity: vc.status === 'regen_recommended' ? 'below_standard' : 'polish',
      startSec: start,
      endSec: end,
      shotId: vc.shotId,
      title: 'Voice delivery ' + (vc.status === 'regen_recommended' ? 'needs regeneration' : 'needs review') + (vc.label ? ': ' + vc.label : ' (line ' + (idx + 1) + ')'),
      reason:
        (vc.reasons && vc.reasons.length ? vc.reasons.join(' ') : 'Voice critique flagged this line as ' + vc.status + '.') +
        (typeof vc.roboticScore === 'number' ? ' Robotic score ' + vc.roboticScore + '.' : ''),
      recommendation: regen
        ? 'Regenerate the video with native audio, or replace the baked-in voice with a fresh dub.'
        : 'Re-dub the line with TTS using corrected emotion and delivery tags.',
      fixAction: regen ? 'regenerate_video' : 'redub_tts',
    });
  });

  // ---- Hook / cliffhanger strength -------------------------------------------
  const OPEN_WINDOW = Math.min(5, duration);
  if (duration > 0 && OPEN_WINDOW > 0) {
    const open: TimeRange = { startSec: 0, endSec: OPEN_WINDOW };
    const silentOpen = overlapSec(open, silences.filter((r) => !coveredByMusic(r, audio.musicCues || [])));
    const speechOpen = overlapSec(open, audio.speechSegments || []);
    const musicOpen = overlapSec(open, audio.musicCues || []);
    const openShots = shots.filter((sh) => sh.startSec < OPEN_WINDOW && sh.endSec > 0);
    const openMotion = openShots.length ? openShots.reduce((acc, sh) => acc + (typeof sh.motionIntensity === 'number' ? sh.motionIntensity : 0), 0) / openShots.length : 0;
    const firstShot = openShots[0];
    if (isIntentional(open)) {
      add({
        category: 'hook',
        severity: 'pass',
        startSec: 0,
        endSec: OPEN_WINDOW,
        shotId: firstShot?.shotId,
        intentional: true,
        title: 'Intentional quiet cold open',
        reason: 'The opening 0–' + OPEN_WINDOW.toFixed(0) + 's is marked as an intentional beat, so the quiet open is treated as a deliberate choice.',
        recommendation: 'Keep as is.',
        fixAction: 'keep',
      });
    } else if (analysis.hasAudio && silentOpen >= OPEN_WINDOW * 0.6) {
      add({
        category: 'hook',
        severity: silentOpen >= OPEN_WINDOW * 0.9 ? 'below_standard' : 'polish',
        startSec: 0,
        endSec: OPEN_WINDOW,
        shotId: firstShot?.shotId,
        title: 'Silent cold open (' + silentOpen.toFixed(1) + 's of the first ' + OPEN_WINDOW.toFixed(0) + 's)',
        reason: 'The first ' + OPEN_WINDOW.toFixed(0) + ' seconds are mostly silent, which weakens the opening hook unless the pause is intentional.',
        recommendation: 'Open on dialogue, a sound cue, or music, or mark the pause as an intentional beat.',
        fixAction: 'trim',
      });
    } else if (speechOpen < 0.5 && musicOpen < 0.5 && openShots.length > 0 && openMotion <= T.staticMotionMax) {
      add({
        category: 'hook',
        severity: 'polish',
        startSec: 0,
        endSec: OPEN_WINDOW,
        shotId: firstShot?.shotId,
        title: 'Flat cold open',
        reason: 'The opening 0–' + OPEN_WINDOW.toFixed(0) + 's has no dialogue or music and mostly static framing, so the hook may not land.',
        recommendation: 'Start with a question, conflict, striking image, or sound cue within the first 5 seconds.',
        fixAction: 'add_cutaway',
      });
    } else {
      add({
        category: 'hook',
        severity: 'pass',
        startSec: 0,
        endSec: OPEN_WINDOW,
        shotId: firstShot?.shotId,
        title: 'Opening hook present',
        reason: 'The opening 0–' + OPEN_WINDOW.toFixed(0) + 's has audio or visual activity.',
        recommendation: 'Keep as is.',
        fixAction: 'keep',
      });
    }
  }

  const ending = input.endingHook && typeof input.endingHook === 'object' ? input.endingHook : null;
  if (ending) {
    const tailStart = Math.max(0, duration - 5);
    const note = typeof ending.note === 'string' ? ending.note.trim().slice(0, 500) : '';
    const tailSilence = typeof ending.tailSilenceSec === 'number' && Number.isFinite(ending.tailSilenceSec) ? Math.max(0, ending.tailSilenceSec) : null;
    const trailingSilence = silences.find((r) => r.endSec >= duration - 0.05);
    const measuredTail = trailingSilence ? trailingSilence.endSec - trailingSilence.startSec : 0;
    const tail = tailSilence ?? measuredTail;
    const lastShot = shots[shots.length - 1];
    if (ending.hasCliffhanger === false) {
      add({
        category: 'hook',
        severity: 'polish',
        startSec: tailStart,
        endSec: duration,
        shotId: lastShot?.shotId,
        title: 'Ending has no cliffhanger',
        reason: 'The supplied ending check says the episode does not end on a cliffhanger or hook.' + (note ? ' Note: ' + note : ''),
        recommendation: 'End on an unanswered question, reveal, reversal, or deadline that pulls viewers into the next episode.',
        fixAction: 'keep',
      });
    } else if (ending.hasCliffhanger === true) {
      add({
        category: 'hook',
        severity: 'pass',
        startSec: tailStart,
        endSec: duration,
        shotId: lastShot?.shotId,
        title: 'Ending cliffhanger present',
        reason: 'The supplied ending check confirms a cliffhanger or hook.' + (note ? ' Note: ' + note : ''),
        recommendation: 'Keep as is.',
        fixAction: 'keep',
      });
    } else if (!note) {
      add({
        category: 'hook',
        severity: 'polish',
        startSec: tailStart,
        endSec: duration,
        shotId: lastShot?.shotId,
        title: 'Ending hook not described',
        reason: 'No cliffhanger flag or ending hook note was supplied, so the ending hook cannot be confirmed.',
        recommendation: 'Describe the ending hook, or confirm whether the episode ends on a cliffhanger.',
        fixAction: 'keep',
      });
    }
    if (tail >= 1.5 && !(trailingSilence && isIntentional(trailingSilence))) {
      add({
        category: 'hook',
        severity: tail >= 3 ? 'below_standard' : 'polish',
        startSec: Math.max(0, duration - tail),
        endSec: duration,
        shotId: lastShot?.shotId,
        title: 'Ending trails off (' + tail.toFixed(1) + 's silent tail)',
        reason: 'The episode ends with ' + tail.toFixed(1) + 's of silence, which dulls the final hook.',
        recommendation: 'Cut on the hook beat, or land a sound cue / sting on the final frame.',
        fixAction: 'trim',
      });
    }
  }

  // ---- Supplied visual check metadata (drift / artifacts / continuity) --------
  const visualFlags = Array.isArray(input.visualFlags) ? input.visualFlags : [];
  const FLAG_LABEL: Record<VisualFlagKind, string> = {
    character_drift: 'Character drift',
    visual_artifact: 'Visual artifact',
    continuity_break: 'Continuity break',
  };
  for (const flag of visualFlags.slice(0, 500)) {
    if (!flag || typeof flag !== 'object' || !VISUAL_FLAG_KINDS.includes(flag.kind)) continue;
    const start = Number.isFinite(flag.startSec) ? Math.max(0, flag.startSec) : 0;
    const end = Number.isFinite(flag.endSec) ? Math.max(start, flag.endSec) : start;
    const shot = flag.shotId ? shots.find((sh) => sh.shotId === flag.shotId) : shots.find((sh) => sh.startSec <= start && sh.endSec > start);
    const note = typeof flag.note === 'string' ? flag.note.trim().slice(0, 500) : '';
    add({
      category: 'continuity',
      severity: flag.kind === 'visual_artifact' ? 'polish' : 'below_standard',
      startSec: start,
      endSec: end,
      shotId: flag.shotId || shot?.shotId,
      suppliedMetadata: true,
      title: FLAG_LABEL[flag.kind] + ' (supplied check) at ' + fmt(start),
      reason: 'Supplied check metadata flagged ' + FLAG_LABEL[flag.kind].toLowerCase() + ' from ' + fmt(start) + ' to ' + fmt(end) + '.' + (note ? ' Note: ' + note : '') + ' This report did not run its own vision analysis.',
      recommendation:
        flag.kind === 'character_drift'
          ? 'Re-anchor the shot to the locked character reference, or regenerate with the locked cast reference.'
          : flag.kind === 'visual_artifact'
            ? 'Regenerate or repair the affected frames, or cover them with a cutaway.'
            : 'Fix the continuity break with a Bridge Creator transition or a matching reshoot.',
      fixAction: flag.kind === 'continuity_break' ? 'bridge_shot' : 'regenerate_video',
    });
  }

  // ---- Score / grade --------------------------------------------------------
  findings.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec || a.id.localeCompare(b.id));
  const counts: Record<EditFindingSeverity, number> = { pass: 0, polish: 0, below_standard: 0 };
  for (const f of findings) counts[f.severity] += 1;
  const checks: Array<[EditFindingCategory, string]> = [
    ['pacing', 'Pacing within hold and cut-length standards'],
    ['dead_air', 'No dead air'],
    ['audio', 'Audio levels within delivery standards'],
    ['continuity', 'Scene jumps bridged'],
    ['voice', 'Voice delivery passes critique'],
  ];
  for (const [cat, title] of checks) {
    if (cat === 'voice' && !critiques.length) continue;
    if (!findings.some((f) => f.category === cat && f.severity !== 'pass')) {
      n += 1;
      findings.push({ id: 'finding-' + n, category: cat, severity: 'pass', startSec: 0, endSec: round2(duration), seekSec: 0, title, reason: 'No issues detected.', recommendation: 'Keep as is.', fixAction: 'keep' });
      counts.pass += 1;
    }
  }

  const penalty = Math.min(60, counts.below_standard * 15) + Math.min(30, counts.polish * 5);
  const overallScore = Math.max(0, Math.min(100, 100 - penalty));
  const grade: EditGrade = counts.below_standard > 0 || overallScore < 60 ? 'below_standard' : counts.polish > 0 || overallScore < 85 ? 'needs_polish' : 'release_ready';

  const weight = (f: EditFinding) => (f.severity === 'below_standard' ? 2 : f.severity === 'polish' ? 1 : 0);
  const topFixes = findings
    .filter((f) => f.severity !== 'pass')
    .sort((a, b) => weight(b) - weight(a) || a.startSec - b.startSec)
    .slice(0, 5);

  const summary =
    grade === 'release_ready'
      ? 'Release ready: ' + shots.length + ' shots checked against pacing, dead air, audio, continuity, and voice standards with no issues found. Score ' + overallScore + '/100.'
      : (grade === 'below_standard' ? 'Below industry standard' : 'Needs polish') + ': ' + counts.below_standard + ' below-standard and ' + counts.polish +
        ' polish finding' + (counts.polish === 1 ? '' : 's') + ' across ' + shots.length + ' shots. Top fix: ' +
        (topFixes[0] ? topFixes[0].title + ' at ' + fmt(topFixes[0].startSec) + ' — ' + topFixes[0].recommendation : 'none.') + ' Score ' + overallScore + '/100.';

  return {
    ok: true,
    clipId: analysis.clipId,
    durationSec: duration,
    overallScore,
    grade,
    counts,
    findings,
    topFixes,
    summary,
    thresholds: T,
    dispatched: false,
    dryRun: true,
    charged: false,
    creditsCharged: 0,
  };
}
