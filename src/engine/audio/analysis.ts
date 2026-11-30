import type { PcmSource } from './encode.js';

export interface AudioFeatures {
  fps: number;
  frames: number;
  bands: number;
  energy: number[];
  bass: number[];
  mid: number[];
  treble: number[];
  spectrum: number[];
}

/** Pure per-frame analysis matching the Motion AudioFeatures contract. */
export function analyzePcm(source: PcmSource, fps: number, duration: number): AudioFeatures {
  const channel = source.getChannelData(0);
  const sampleRate = source.sampleRate;
  const frames = Math.max(1, Math.round(duration * fps));
  const frameSize = Math.max(1, Math.round(sampleRate / fps));
  const bands = 16;
  const energy: number[] = [];
  const bass: number[] = [];
  const mid: number[] = [];
  const treble: number[] = [];
  const spectrum: number[] = [];

  const power = (start: number, length: number, freq: number): number => {
    const w = (2 * Math.PI * freq) / sampleRate;
    const c = 2 * Math.cos(w);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < length; i++) {
      const s0 = (channel[start + i] ?? 0) + c * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / length;
  };

  for (let f = 0; f < frames; f++) {
    const start = Math.min(Math.max(0, channel.length - 1), f * frameSize);
    const length = Math.max(1, Math.min(frameSize, channel.length - start));
    let sum = 0;
    for (let i = 0; i < length; i++) sum += (channel[start + i] ?? 0) ** 2;
    energy.push(Math.sqrt(sum / length));
    bass.push(power(start, length, 120));
    mid.push(power(start, length, 1200));
    treble.push(power(start, length, 6000));
    for (let b = 0; b < bands; b++) {
      spectrum.push(power(start, length, 40 * Math.pow(16000 / 40, b / (bands - 1))));
    }
  }
  return { fps, frames, bands, energy, bass, mid, treble, spectrum };
}