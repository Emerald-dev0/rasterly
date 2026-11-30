import type { AudioEffect, AudioProject } from './model.js';
import type { AudioBufferLike } from './decode.js';

export type AssetResolver = (path: string) => AudioBufferLike | undefined;

type EffectApplier = (ctx: BaseAudioContext, effect: AudioEffect, input: AudioNode, output: AudioNode) => void;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeImpulse(ctx: BaseAudioContext, seconds = 2, decay = 2.5): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const impulse = ctx.createBuffer(2, length, rate);
  const random = mulberry32(0x9e3779b9);
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c);
    for (let i = 0; i < length; i++) {
      data[i] = (random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

const effects: Record<AudioEffect['type'], EffectApplier> = {
  gain: (ctx, e, input, output) => {
    const node = ctx.createGain();
    node.gain.value = e.params.gain ?? 1;
    input.connect(node).connect(output);
  },
  eq: (ctx, e, input, output) => {
    const node = ctx.createBiquadFilter();
    node.type = 'peaking';
    node.frequency.value = e.params.frequency ?? 1000;
    node.Q.value = e.params.q ?? 1;
    node.gain.value = e.params.gain ?? 0;
    input.connect(node).connect(output);
  },
  compressor: (ctx, e, input, output) => {
    const node = ctx.createDynamicsCompressor();
    node.threshold.value = e.params.threshold ?? -24;
    node.knee.value = e.params.knee ?? 30;
    node.ratio.value = e.params.ratio ?? 12;
    node.attack.value = e.params.attack ?? 0.003;
    node.release.value = e.params.release ?? 0.25;
    input.connect(node).connect(output);
  },
  delay: (ctx, e, input, output) => {
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const delay = ctx.createDelay(5);
    const feedback = ctx.createGain();
    const wetAmount = e.wet ?? 0.3;
    dry.gain.value = 1 - wetAmount;
    wet.gain.value = wetAmount;
    delay.delayTime.value = e.params.time ?? 0.25;
    feedback.gain.value = e.params.feedback ?? 0.3;
    input.connect(dry).connect(output);
    input.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(wet).connect(output);
  },
  reverb: (ctx, e, input, output) => {
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const convolver = ctx.createConvolver();
    const wetAmount = e.wet ?? 0.25;
    dry.gain.value = 1 - wetAmount;
    wet.gain.value = wetAmount;
    convolver.buffer = makeImpulse(ctx, e.params.seconds ?? 2, e.params.decay ?? 2.5);
    input.connect(dry).connect(output);
    input.connect(convolver).connect(wet).connect(output);
  },
};

export function applyEffect(
  ctx: BaseAudioContext,
  effect: AudioEffect,
  input: AudioNode,
  output: AudioNode,
): void {
  const apply = effects[effect.type];
  if (!apply) throw new Error(`Unknown effect: ${effect.type}`);
  apply(ctx, effect, input, output);
}

export interface GraphHandle {
  sources: AudioBufferSourceNode[];
  dispose(): void;
}

/** Build the full mix graph. Shared by real-time preview and offline render. */
export function buildGraph(
  ctx: BaseAudioContext,
  project: AudioProject,
  resolve: AssetResolver,
  destination: AudioNode = ctx.destination,
): GraphHandle {
  const sources: AudioBufferSourceNode[] = [];
  const master = ctx.createGain();
  master.gain.value = project.master.volume;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;
  master.connect(limiter).connect(destination);

  const anySolo = project.tracks.some((t) => t.solo);

  for (const track of project.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue;
    const trackGain = ctx.createGain();
    trackGain.gain.value = track.volume;
    const panner = ctx.createStereoPanner();
    panner.pan.value = track.pan;

    let input: AudioNode = trackGain;
    for (const effect of track.effects) {
      const output = ctx.createGain();
      applyEffect(ctx, effect, input, output);
      input = output;
    }
    input.connect(panner).connect(master);

    for (const point of [...track.automation].sort((a, b) => a.time - b.time)) {
      if (point.param === 'volume') trackGain.gain.setValueAtTime(point.value, point.time);
      else panner.pan.setValueAtTime(point.value, point.time);
    }

    for (const clip of track.clips) {
      const buffer = resolve(clip.assetPath);
      if (!buffer) continue;
      const offset = clip.trimStart + clip.offset;
      const available = Math.max(0, buffer.duration - offset);
      const duration = Math.max(0, Math.min(clip.duration, available));
      if (duration <= 0) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer as unknown as AudioBuffer;
      const clipGain = ctx.createGain();
      const start = clip.start;
      const end = start + duration;
      const fadeIn = Math.min(clip.fadeIn, duration / 2);
      const fadeOut = Math.min(clip.fadeOut, duration / 2);
      clipGain.gain.setValueAtTime(fadeIn > 0 ? 0 : clip.gain, start);
      if (fadeIn > 0) clipGain.gain.linearRampToValueAtTime(clip.gain, start + fadeIn);
      if (fadeOut > 0) {
        clipGain.gain.setValueAtTime(clip.gain, Math.max(start, end - fadeOut));
        clipGain.gain.linearRampToValueAtTime(0, end);
      }
      source.connect(clipGain).connect(trackGain);
      source.start(start, offset, duration);
      sources.push(source);
    }
  }

  return {
    sources,
    dispose() {
      for (const source of sources) {
        try {
          source.stop();
          source.disconnect();
        } catch {
          /* already stopped */
        }
      }
      sources.length = 0;
      master.disconnect();
      limiter.disconnect();
    },
  };
}

export function projectDuration(project: AudioProject): number {
  let end = 0;
  for (const track of project.tracks) for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  return end;
}