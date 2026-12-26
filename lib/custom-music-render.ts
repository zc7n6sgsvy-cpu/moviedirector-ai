/**
 * Local instrumental composer for MovieDirector.ai.
 * Writes a 48 kHz stereo WAV from a CustomMusicBrief using oscillators and envelopes.
 * Instrumental only — this path does not synthesize sung vocals.
 */

import { writeFile } from 'fs/promises';
import {
  briefFromUnknown,
  parseMusicDescription,
  type CustomMusicBrief,
  type MusicInstrument,
  type MusicKey,
  type MusicRole,
} from '@/lib/custom-music';
import { getSoundtrackPreset, type SoundtrackCue, type SoundtrackPresetId } from '@/lib/soundtrack';

const SAMPLE_RATE = 48000;

const KEY_TONIC: Record<MusicKey, number> = {
  'C major': 60,
  'G major': 67,
  'F major': 65,
  'A minor': 69,
  'D minor': 62,
  'E minor': 64,
};

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

type NoteEvent = { midi: number; start: number; dur: number; gain: number };

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function midiHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function scaleFor(key: MusicKey): number[] {
  return key.endsWith('minor') ? MINOR : MAJOR;
}

function degreeMidi(key: MusicKey, degree: number, octaveShift = 0): number {
  const scale = scaleFor(key);
  const tonic = KEY_TONIC[key];
  const wrapped = ((degree % 7) + 7) % 7;
  const oct = Math.floor(degree / 7) + octaveShift;
  return tonic + scale[wrapped] + oct * 12;
}

function melodyContour(role: MusicRole, seed: number): number[] {
  const opening = [0, 2, 4, 3, 2, 0, 6, 0, 4, 5, 4, 2, 0, 2, 4, 7];
  const trailer = [0, 0, 4, 5, 7, 5, 4, 2, 0, 4, 7, 8, 7, 5, 4, 0];
  const mid = [0, 2, 4, 2, 0, 5, 4, 2, 0, 4, 2, 0];
  const ending = [4, 2, 0, 2, 4, 5, 4, 2, 0, 6, 0];
  const base =
    role === 'trailer' || role === 'commercial'
      ? trailer
      : role === 'ending' || role === 'closing'
        ? ending
        : role === 'mid'
          ? mid
          : opening;
  const rotate = seed % base.length;
  return base.map((_, i) => base[(i + rotate) % base.length]);
}

function chordDegrees(role: MusicRole, minor: boolean): number[][] {
  if (role === 'ending' || role === 'closing') return minor ? [[0, 2, 4], [5, 0, 2], [3, 5, 0], [4, 6, 1], [0, 2, 4]] : [[0, 2, 4], [3, 5, 0], [4, 6, 1], [0, 2, 4]];
  if (role === 'trailer' || role === 'commercial') return [[0, 2, 4], [5, 0, 2], [3, 5, 0], [4, 6, 1], [0, 2, 4], [5, 0, 2]];
  if (minor) return [[0, 2, 4], [5, 0, 2], [2, 4, 6], [4, 6, 1], [0, 2, 4], [3, 5, 0]];
  return [[0, 2, 4], [4, 6, 1], [5, 0, 2], [3, 5, 0], [0, 2, 4]];
}

function instrumentPartials(instrument: MusicInstrument): Array<{ mul: number; amp: number }> {
  if (instrument === 'strings') return [{ mul: 1, amp: 0.55 }, { mul: 2, amp: 0.22 }, { mul: 3, amp: 0.1 }, { mul: 4.01, amp: 0.05 }];
  if (instrument === 'guitar') return [{ mul: 1, amp: 0.62 }, { mul: 2, amp: 0.18 }, { mul: 3, amp: 0.08 }];
  if (instrument === 'pulse') return [{ mul: 1, amp: 0.5 }, { mul: 2, amp: 0.12 }, { mul: 0.5, amp: 0.18 }];
  return [{ mul: 1, amp: 0.7 }, { mul: 2, amp: 0.2 }, { mul: 3, amp: 0.07 }, { mul: 4, amp: 0.03 }];
}

function envelope(t: number, dur: number, instrument: MusicInstrument): number {
  if (t < 0 || t > dur) return 0;
  const attack = instrument === 'strings' ? 0.08 : instrument === 'pulse' ? 0.01 : 0.012;
  const release = instrument === 'strings' ? 0.18 : 0.12;
  const a = t < attack ? t / attack : 1;
  const r = t > dur - release ? Math.max(0, (dur - t) / release) : 1;
  const decay = instrument === 'piano' || instrument === 'guitar' ? Math.exp(-1.8 * (t / Math.max(0.08, dur))) : 0.82 + 0.18 * r;
  return a * r * decay;
}

function addNote(
  left: Float32Array,
  right: Float32Array,
  event: NoteEvent,
  instrument: MusicInstrument,
  pan: number
) {
  const start = Math.max(0, Math.floor(event.start * SAMPLE_RATE));
  const end = Math.min(left.length, Math.floor((event.start + event.dur) * SAMPLE_RATE));
  const hz = midiHz(event.midi);
  const partials = instrumentPartials(instrument);
  const lGain = event.gain * (0.5 - pan * 0.35);
  const rGain = event.gain * (0.5 + pan * 0.35);
  for (let i = start; i < end; i++) {
    const t = (i - start) / SAMPLE_RATE;
    const env = envelope(t, event.dur, instrument);
    if (env <= 0) continue;
    let sample = 0;
    for (const partial of partials) {
      sample += Math.sin(2 * Math.PI * hz * partial.mul * t) * partial.amp;
    }
    left[i] += sample * env * lGain;
    right[i] += sample * env * rGain;
  }
}

function addPulse(left: Float32Array, right: Float32Array, time: number, gain: number, bright: boolean) {
  const start = Math.max(0, Math.floor(time * SAMPLE_RATE));
  const dur = bright ? 0.045 : 0.09;
  const end = Math.min(left.length, start + Math.floor(dur * SAMPLE_RATE));
  for (let i = start; i < end; i++) {
    const t = (i - start) / SAMPLE_RATE;
    const env = Math.exp(-t * (bright ? 48 : 22));
    const noise = Math.sin(i * 12.9898) * 0.35;
    const body = bright ? noise : Math.sin(2 * Math.PI * 72 * t) * 0.9 + noise * 0.15;
    const sample = body * env * gain;
    left[i] += sample;
    right[i] += sample * 0.96;
  }
}

function writeWav(left: Float32Array, right: Float32Array): Buffer {
  const n = left.length;
  const dataSize = n * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  let peak = 0.0001;
  for (let i = 0; i < n; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  const norm = 0.86 / peak;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, left[i] * norm));
    const r = Math.max(-1, Math.min(1, right[i] * norm));
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
  }
  return buf;
}

export function composeInstrumental(brief: CustomMusicBrief): Buffer {
  const duration = Math.max(4, brief.durationSec);
  const frames = Math.floor(duration * SAMPLE_RATE);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const seed = hashSeed(`${brief.role}|${brief.description}|${brief.key}|${brief.bpm}|${brief.instrument}`);
  const beat = 60 / brief.bpm;
  const melody = melodyContour(brief.role, seed);
  const chords = chordDegrees(brief.role, brief.key.endsWith('minor'));
  const melodyGain = 0.22 + brief.energy * 0.12;
  const padGain = 0.07 + (1 - brief.energy) * 0.04;

  let t = brief.role === 'opening' ? 0.15 : 0.05;
  let step = 0;
  while (t < duration - 0.35) {
    const degree = melody[step % melody.length];
    const hold = brief.role === 'trailer' && step % 4 === 3 ? beat * 0.5 : beat;
    addNote(left, right, { midi: degreeMidi(brief.key, degree, 0), start: t, dur: hold * 0.92, gain: melodyGain }, brief.instrument, -0.15);
    if (brief.role !== 'mid' || step % 2 === 0) {
      addNote(
        left,
        right,
        { midi: degreeMidi(brief.key, degree, 1), start: t + beat * 0.02, dur: hold * 0.7, gain: melodyGain * 0.28 },
        'strings',
        0.2
      );
    }
    t += hold;
    step += 1;
  }

  const bar = beat * 4;
  let barStart = 0;
  let chordIndex = 0;
  while (barStart < duration) {
    const chord = chords[chordIndex % chords.length];
    const chordDur = Math.min(bar * 1.02, duration - barStart);
    for (const degree of chord) {
      addNote(
        left,
        right,
        { midi: degreeMidi(brief.key, degree, -1), start: barStart, dur: chordDur, gain: padGain },
        'strings',
        degree === chord[0] ? -0.4 : 0.35
      );
    }
    addNote(
      left,
      right,
      { midi: degreeMidi(brief.key, chord[0], -2), start: barStart, dur: chordDur * 0.95, gain: 0.16 + brief.energy * 0.06 },
      'pulse',
      0
    );
    barStart += bar;
    chordIndex += 1;
  }

  const pulseEvery = brief.energy > 0.7 ? beat / 2 : beat;
  for (let p = 0; p < duration; p += pulseEvery) {
    addPulse(left, right, p, 0.08 + brief.energy * 0.12, brief.energy > 0.65);
  }

  if (brief.role === 'ending' || brief.role === 'closing') {
    addNote(left, right, { midi: degreeMidi(brief.key, 0, 0), start: Math.max(0, duration - 1.6), dur: 1.5, gain: 0.2 }, 'piano', 0);
  }
  if (brief.role === 'trailer' || brief.role === 'commercial') {
    addPulse(left, right, Math.max(0, duration - 0.35), 0.28, false);
  }

  return writeWav(left, right);
}

export function briefForCue(cue: SoundtrackCue | undefined, role: MusicRole, fallbackDescription = ''): CustomMusicBrief {
  if (cue?.brief) return briefFromUnknown(cue.brief, role);
  const preset = cue?.presetId ? getSoundtrackPreset(cue.presetId) : undefined;
  const description = cue?.description || fallbackDescription || preset?.mood || '';
  const parsed = parseMusicDescription(description, role, {
    bpm: preset?.bpm,
    energy: cue?.intensity,
    durationSec: cue?.durationSec,
  });
  if (preset && !cue?.description) {
    parsed.mood = preset.mood;
    parsed.bpm = preset.bpm;
  }
  return parsed;
}

export function briefForPreset(presetId: SoundtrackPresetId, role: MusicRole): CustomMusicBrief {
  const preset = getSoundtrackPreset(presetId);
  return parseMusicDescription(preset.mood, role, { bpm: preset.bpm, energy: preset.defaultIntensity });
}

export async function renderCustomMusicWav(brief: CustomMusicBrief, dest: string): Promise<Buffer> {
  const wav = composeInstrumental(brief);
  await writeFile(dest, wav);
  return wav;
}

export async function renderCueInstrumental(cue: SoundtrackCue, role: MusicRole, dest: string): Promise<void> {
  await renderCustomMusicWav(briefForCue(cue, role), dest);
}
