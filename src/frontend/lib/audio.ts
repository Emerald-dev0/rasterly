import { channelPeaks } from '../../engine/audio/waveform.js';
import { Transport } from '../../engine/audio/playback.js';

let sharedContext: AudioContext | null = null;

export function audioContext(): AudioContext {
  if (!sharedContext) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedContext = new Ctx();
  }
  return sharedContext;
}

export async function fetchAssetBytes(assetId: string, path: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/assets/${assetId}/file?path=${encodeURIComponent(path)}`);
  if (!res.ok) throw new Error(`Asset request failed (${res.status})`);
  return res.arrayBuffer();
}

export async function loadAudioBuffer(assetId: string, path: string): Promise<AudioBuffer> {
  const bytes = await fetchAssetBytes(assetId, path);
  return audioContext().decodeAudioData(bytes);
}

export function waveformPeaks(buffer: AudioBuffer, buckets: number) {
  return channelPeaks(buffer, buckets);
}

export function createTransport(): Transport {
  return new Transport(audioContext());
}

export function disposeAudioContext(): void {
  if (sharedContext) {
    void sharedContext.close();
    sharedContext = null;
  }
}