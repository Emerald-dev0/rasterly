export interface PeakData {
  min: Float32Array;
  max: Float32Array;
  buckets: number;
}

/**
 * Compute per-bucket min/max peaks from a mono channel. Pure and allocation
 * bounded so it can run in Node tests or the browser.
 */
export function computePeaks(channel: Float32Array, buckets: number): PeakData {
  const count = Math.max(1, Math.floor(buckets));
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  const step = channel.length / count;
  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(channel.length, Math.floor((b + 1) * step));
    let lo = 0;
    let hi = 0;
    for (let i = start; i < end; i++) {
      const v = channel[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { min, max, buckets: count };
}

/** Mix all channels to a single peak envelope (for waveform display). */
export function channelPeaks(buffer: {
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}, buckets: number): PeakData {
  const count = Math.max(1, Math.floor(buckets));
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const peaks = computePeaks(buffer.getChannelData(c), count);
    for (let i = 0; i < count; i++) {
      if (peaks.min[i] < min[i]) min[i] = peaks.min[i];
      if (peaks.max[i] > max[i]) max[i] = peaks.max[i];
    }
  }
  return { min, max, buckets: count };
}