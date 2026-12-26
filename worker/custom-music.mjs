/**
 * Local instrumental composer for the optional stitch worker.
 * Melody + harmony WAV, no paid music vendor, no sung vocal.
 */
import fs from 'fs/promises';

const SAMPLE_RATE = 48000;

function midiHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function writeWav(left, right) {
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
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const norm = 0.86 / peak;
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i] * norm)) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i] * norm)) * 32767), 46 + i * 4);
  }
  return buf;
}

function addNote(left, right, midi, start, dur, gain) {
  const s = Math.max(0, Math.floor(start * SAMPLE_RATE));
  const e = Math.min(left.length, Math.floor((start + dur) * SAMPLE_RATE));
  const hz = midiHz(midi);
  for (let i = s; i < e; i++) {
    const t = (i - s) / SAMPLE_RATE;
    const env = Math.min(1, t / 0.02) * Math.max(0, 1 - Math.max(0, t - (dur - 0.1)) / 0.1) * Math.exp(-1.4 * t);
    const sample = (Math.sin(2 * Math.PI * hz * t) * 0.7 + Math.sin(4 * Math.PI * hz * t) * 0.2) * env * gain;
    left[i] += sample;
    right[i] += sample * 0.94;
  }
}

export function composeWorkerInstrumental({ durationSec = 8, bpm = 76, role = 'opening' } = {}) {
  const duration = Math.max(4, durationSec);
  const frames = Math.floor(duration * SAMPLE_RATE);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const beat = 60 / bpm;
  const melody = role === 'trailer' ? [69, 72, 76, 74, 72, 69, 67, 69] : [69, 72, 76, 74, 72, 69, 67, 64];
  let t = 0.1;
  let step = 0;
  while (t < duration - 0.3) {
    addNote(left, right, melody[step % melody.length], t, beat * 0.9, 0.28);
    addNote(left, right, melody[step % melody.length] - 12, t, beat * 1.8, 0.12);
    t += beat;
    step += 1;
  }
  return writeWav(left, right);
}

export async function renderWorkerInstrumental(dest, opts) {
  await fs.writeFile(dest, composeWorkerInstrumental(opts));
}
