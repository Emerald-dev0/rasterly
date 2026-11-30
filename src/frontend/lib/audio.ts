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

export async function renderAudioMix(
  assetId: string,
  assetPath: string,
  duration: number,
  format: 'wav' | 'mp3' = 'wav',
): Promise<Blob> {
  const project = {
    version: 1,
    sampleRate: 48000,
    channels: 2,
    master: { volume: 1 },
    tracks: [
      {
        id: 'track_1',
        name: 'Mix',
        volume: 1,
        pan: 0,
        muted: false,
        solo: false,
        clips: [
          {
            id: 'clip_1',
            assetPath,
            start: 0,
            offset: 0,
            duration,
            trimStart: 0,
            trimEnd: 0,
            fadeIn: 0,
            fadeOut: 0,
            gain: 1,
          },
        ],
        effects: [],
        automation: [],
      },
    ],
  };
  const res = await fetch('/api/audio/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, format, assetId }),
  });
  if (!res.ok) {
    let message = `Render failed (${res.status})`;
    try {
      const data = await res.json();
      message = data.message || message;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  return res.blob();
}