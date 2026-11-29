import type { Page } from 'playwright';

export interface AudioFeatures {
  fps: number;
  frames: number;
  bands: number;
  energy: number[];
  bass: number[];
  mid: number[];
  treble: number[];
  /** frames * bands, row-major. */
  spectrum: number[];
}

/**
 * Decode the audio asset inside the render page and precompute per-frame
 * features (RMS energy + Goertzel band powers). Doing this ahead of rendering
 * keeps exported frames reproducible and avoids live playback.
 */
export async function computeAudioFeatures(
  page: Page,
  assetPath: string,
  fps: number,
  duration: number,
): Promise<AudioFeatures> {
  return page.evaluate(async ({ assetPath, fps, duration }) => {
    const response = await fetch(assetPath);
    const bytes = await response.arrayBuffer();
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const audio = await ctx.decodeAudioData(bytes);
    const sampleRate = audio.sampleRate;
    const channel = audio.getChannelData(0);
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
        const s0 = channel[start + i] + c * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) / length;
    };

    for (let f = 0; f < frames; f++) {
      const start = Math.min(channel.length - 1, f * frameSize);
      const length = Math.max(1, Math.min(frameSize, channel.length - start));
      let sum = 0;
      for (let i = 0; i < length; i++) sum += channel[start + i] * channel[start + i];
      energy.push(Math.sqrt(sum / length));
      bass.push(power(start, length, 120));
      mid.push(power(start, length, 1200));
      treble.push(power(start, length, 6000));
      for (let b = 0; b < bands; b++) {
        const freq = 40 * Math.pow(16000 / 40, b / (bands - 1));
        spectrum.push(power(start, length, freq));
      }
    }
    await ctx.close();
    return { fps, frames, bands, energy, bass, mid, treble, spectrum };
  }, { assetPath, fps, duration });
}

export function frameAudio(features: AudioFeatures, frame: number) {
  const i = Math.max(0, Math.min(features.frames - 1, frame));
  return {
    energy: features.energy[i] ?? 0,
    bass: features.bass[i] ?? 0,
    mid: features.mid[i] ?? 0,
    treble: features.treble[i] ?? 0,
    spectrum: features.spectrum.slice(i * features.bands, (i + 1) * features.bands),
  };
}