import { describe, it, expect } from 'vitest';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import {
  audioProjectSchema,
  createAudioProject,
  computePeaks,
  DecodeCache,
  Transport,
  type AudioBufferLike,
  type DecodeContext,
  type PlaybackContext,
} from '../src/engine/index.js';

function fakeBuffer(duration = 10, channels = 1, length = 480000): AudioBufferLike {
  const data = new Float32Array(length);
  return {
    duration,
    sampleRate: 48000,
    numberOfChannels: channels,
    length,
    getChannelData: () => data,
  };
}

describe('audio model', () => {
  it('serializes and round-trips a project', () => {
    const project = createAudioProject({ sampleRate: 48000, channels: 2 });
    project.tracks.push({
      id: 't1',
      name: 'Vocals',
      volume: 1,
      pan: 0,
      muted: false,
      solo: false,
      clips: [
        { id: 'c1', assetPath: 'audio/v.wav', start: 0, offset: 0, duration: 3, trimStart: 0, trimEnd: 0, fadeIn: 0.2, fadeOut: 0.2, gain: 1 },
      ],
      effects: [],
      automation: [],
    });
    const json = JSON.stringify(project);
    expect(audioProjectSchema.parse(JSON.parse(json))).toEqual(project);
    expect(createHash('sha256').update(json).digest('hex')).toHaveLength(64);
  });

  it('rejects invalid pan/volume', () => {
    expect(audioProjectSchema.safeParse({ tracks: [{ id: 't', name: 'x', pan: 5 }] }).success).toBe(false);
  });
});

describe('waveform peaks', () => {
  it('computes min/max per bucket', () => {
    const channel = new Float32Array([0, 1, -1, 0.5, 0, -0.5, 1, 0]);
    const peaks = computePeaks(channel, 2);
    expect(peaks.buckets).toBe(2);
    expect(peaks.max[0]).toBeCloseTo(1);
    expect(peaks.min[0]).toBeCloseTo(-1);
    expect(peaks.max[1]).toBeCloseTo(1);
    expect(peaks.min[1]).toBeCloseTo(-0.5);
  });
});

describe('decode cache', () => {
  const makeCtx = (calls: { n: number }): DecodeContext => ({
    decodeAudioData: async () => {
      calls.n += 1;
      return fakeBuffer(1, 1, 48000);
    },
  });

  it('caches by key and evicts oldest when over budget', async () => {
    const calls = { n: 0 };
    const cache = new DecodeCache(makeCtx(calls), 1000);
    const bytes = new Uint8Array([1, 2, 3]);
    await cache.load('a', bytes);
    await cache.load('a', bytes);
    expect(calls.n).toBe(1);
    // Each buffer is 48000*1*4 = 192000 bytes > budget, so only one entry stays.
    await cache.load('b', bytes);
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('rejects when the signal is already aborted', async () => {
    const cache = new DecodeCache(makeCtx({ n: 0 }));
    const controller = new AbortController();
    controller.abort();
    await expect(cache.load('a', new Uint8Array([1]), controller.signal)).rejects.toBeInstanceOf(DOMException);
  });
});

describe('transport', () => {
  const makeCtx = () => {
    const state = { now: 0 };
    const context: PlaybackContext = {
      get currentTime() {
        return state.now;
      },
      destination: {},
      createBufferSource: () => ({
        buffer: null,
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
        onended: null,
      }),
    };
    return { context, state };
  };

  it('plays, advances, pauses, seeks and disposes', () => {
    const { context, state } = makeCtx();
    const transport = new Transport(context);
    transport.load(fakeBuffer(10));
    expect(transport.duration).toBe(10);
    transport.play();
    expect(transport.playing).toBe(true);
    state.now = 2;
    expect(transport.position).toBeCloseTo(2);
    transport.pause();
    expect(transport.playing).toBe(false);
    expect(transport.position).toBeCloseTo(2);
    transport.seek(5);
    expect(transport.position).toBeCloseTo(5);
    state.now = 6;
    transport.play();
    expect(transport.position).toBeCloseTo(5);
    state.now = 7;
    expect(transport.position).toBeCloseTo(6);
    transport.dispose();
    expect(transport.playing).toBe(false);
    expect(transport.duration).toBe(0);
  });
});

describe('asset file serving + real decode (Chromium)', () => {
  it('serves an uploaded audio asset and decodes it', async () => {
    const { chromium } = await import('playwright');
    const { createApp } = await import('../src/server/app.js');
    const app = createApp({
      port: 0,
      host: '127.0.0.1',
      maxRequestBytes: '12mb',
      enableUrlCapture: false,
      urlAllowedHosts: [],
      urlBlockedHosts: [],
      renderTimeoutMs: 30000,
      renderConcurrency: 2,
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;

    const sampleRate = 8000;
    const n = sampleRate;
    const wav = Buffer.alloc(44 + n * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + n * 2, 4);
    wav.write('WAVE', 8);
    wav.write('fmt ', 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 8000), 44 + i * 2);

    const form = new FormData();
    form.append('audio/tone.wav', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'tone.wav');
    const up = await fetch(`http://127.0.0.1:${port}/api/assets`, { method: 'POST', body: form });
    const { assetId } = (await up.json()) as { assetId: string };

    const fileRes = await fetch(`http://127.0.0.1:${port}/api/assets/${assetId}/file?path=audio%2Ftone.wav`);
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('content-type')).toBe('audio/wav');
    const bytes = Buffer.from(await fileRes.arrayBuffer());
    expect(bytes.length).toBe(wav.length);

    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const duration = await page.evaluate(async (base64) => {
      const bin = atob(base64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const ctx = new AudioContext();
      const buffer = await ctx.decodeAudioData(arr.buffer);
      await ctx.close();
      return buffer.duration;
    }, bytes.toString('base64'));
    expect(duration).toBeCloseTo(1, 1);
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});