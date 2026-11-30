import { buildGraph, projectDuration } from './graph.js';
import type { AudioProject } from './model.js';
import type { AssetResolver } from './graph.js';

export interface RenderAudioOptions {
  sampleRate?: number;
  channels?: number;
  duration?: number;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
}

export interface RenderedAudioBuffer {
  buffer: AudioBuffer;
  duration: number;
  sampleRate: number;
  channels: number;
}

/** Offline render using OfflineAudioContext. Same graph as preview. */
export async function renderProject(
  project: AudioProject,
  resolve: AssetResolver,
  options: RenderAudioOptions = {},
): Promise<RenderedAudioBuffer> {
  const sampleRate = options.sampleRate ?? project.sampleRate;
  const channels = options.channels ?? project.channels;
  const duration = Math.max(0.05, options.duration ?? projectDuration(project));
  const length = Math.max(1, Math.ceil(duration * sampleRate));
  const Ctor = (globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Ctor) throw new Error('OfflineAudioContext is not available in this environment');
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  options.onProgress?.(0.05);
  const context = new Ctor(channels, length, sampleRate);
  const graph = buildGraph(context, project, resolve, context.destination);
  options.onProgress?.(0.2);
  try {
    const buffer = await context.startRendering();
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    options.onProgress?.(1);
    return { buffer, duration: buffer.duration, sampleRate, channels };
  } finally {
    graph.dispose();
  }
}