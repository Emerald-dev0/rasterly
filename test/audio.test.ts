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
  splitClip,
  moveClip,
  duplicateClip,
  setFades,
  encodeWavBytes,
  analyzePcm,
  parseMidi,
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
describe('non-destructive edit ops', () => {
  const clip = {
    id: 'c1', assetPath: 'a.wav', start: 2, offset: 0, duration: 4,
    trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, gain: 1,
  };
  it('splits a clip into two with adjusted trims', () => {
    const [a, b] = splitClip(clip, 4);
    expect(a.duration).toBeCloseTo(2);
    expect(b.start).toBeCloseTo(4);
    expect(b.trimStart).toBeCloseTo(2);
    expect(a.id).not.toBe(b.id);
  });
  it('moves, duplicates and fades without mutating the original', () => {
    const moved = moveClip(clip, 10);
    const dup = duplicateClip(clip, 20);
    const faded = setFades(clip, 0.5, 0.5);
    expect(clip.start).toBe(2);
    expect(clip.fadeIn).toBe(0);
    expect(moved.start).toBe(10);
    expect(dup.id).not.toBe(clip.id);
    expect(faded.fadeIn).toBe(0.5);
  });
});

describe('wav encoding', () => {
  it('writes a valid 16-bit PCM header', () => {
    const data = new Float32Array([0, 0.5, -0.5, 1]);
    const wav = encodeWavBytes({ numberOfChannels: 1, sampleRate: 8000, length: 4, getChannelData: () => data });
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe('RIFF');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(8);
  });
});

describe('analysis', () => {
  it('produces per-frame features for a sine', () => {
    const sr = 8000;
    const data = new Float32Array(sr);
    for (let i = 0; i < sr; i++) data[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.5;
    const features = analyzePcm({ numberOfChannels: 1, sampleRate: sr, length: sr, getChannelData: () => data }, 10, 1);
    expect(features.frames).toBe(10);
    expect(features.energy[0]).toBeGreaterThan(0.1);
    expect(features.spectrum.length).toBe(10 * 16);
  });
});

describe('midi', () => {
  it('parses a single note and tempo', () => {
    const events = Buffer.from([
      0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 500000
      0x00, 0x90, 0x3c, 0x64,
      0x83, 0x60, 0x80, 0x3c, 0x40, // delta 480
      0x00, 0xff, 0x2f, 0x00,
    ]);
    const track = Buffer.alloc(8 + events.length);
    track.write('MTrk', 0);
    track.writeUInt32BE(events.length, 4);
    events.copy(track, 8);
    const header = Buffer.alloc(14);
    header.write('MThd', 0);
    header.writeUInt32BE(6, 4);
    header.writeUInt16BE(0, 8);
    header.writeUInt16BE(1, 10);
    header.writeUInt16BE(480, 12);
    const bytes = Buffer.concat([header, track]);
    const midi = parseMidi(new Uint8Array(bytes));
    expect(midi.notes).toHaveLength(1);
    expect(midi.notes[0].note).toBe(60);
    expect(midi.notes[0].duration).toBeCloseTo(0.5, 1);
  });
});

describe('server-side mix render (Chromium)', () => {
  it('renders a project to WAV', async () => {
    const { createApp } = await import('../src/server/app.js');
    const app = createApp({
      port: 0, host: '127.0.0.1', maxRequestBytes: '12mb', enableUrlCapture: false,
      urlAllowedHosts: [], urlBlockedHosts: [], renderTimeoutMs: 30000, renderConcurrency: 2,
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    const sr = 8000, n = sr;
    const wav = Buffer.alloc(44 + n * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVE', 8);
    wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
    const form = new FormData();
    form.append('audio/tone.wav', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'tone.wav');
    const up = await fetch(`http://127.0.0.1:${port}/api/assets`, { method: 'POST', body: form });
    const { assetId } = (await up.json()) as { assetId: string };
    const project = {
      version: 1, sampleRate: 48000, channels: 2, master: { volume: 1 },
      tracks: [{ id: 't1', name: 'Mix', volume: 1, pan: 0, muted: false, solo: false,
        clips: [{ id: 'c1', assetPath: 'audio/tone.wav', start: 0, offset: 0, duration: 1, trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, gain: 1 }],
        effects: [], automation: [] }],
    };
    const res = await fetch(`http://127.0.0.1:${port}/api/audio/render`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, format: 'wav', assetId }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    const out = Buffer.from(await res.arrayBuffer());
    expect(out.toString('ascii', 0, 4)).toBe('RIFF');
    expect(out.length).toBeGreaterThan(44);

    const projectWithFx = {
      ...project,
      tracks: [{ ...project.tracks[0], effects: [{ type: 'reverb', wet: 0.2, params: {} }] }],
    };
    const render = () =>
      fetch(`http://127.0.0.1:${port}/api/audio/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: projectWithFx, format: 'wav', assetId }),
      }).then((r) => r.arrayBuffer());
    const a = Buffer.from(await render());
    const b = Buffer.from(await render());
    expect(createHash('sha256').update(a).digest('hex')).toBe(createHash('sha256').update(b).digest('hex'));

    const mp3 = await fetch(`http://127.0.0.1:${port}/api/audio/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, format: 'mp3', assetId }),
    });
    expect(mp3.status).toBe(200);
    expect(mp3.headers.get('content-type')).toBe('audio/mpeg');
    const mp3Bytes = Buffer.from(await mp3.arrayBuffer());
    expect(mp3Bytes.length).toBeGreaterThan(1000);
    expect(mp3Bytes[0] === 0xff || mp3Bytes.toString('ascii', 0, 3) === 'ID3').toBe(true);

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

describe('offline render wrapper (real audio)', () => {
  it('renders non-silent, reproducible WAV bytes', async () => {
    const { renderAudioInPage } = await import('../src/engine/audio/render-page.js');
    const { createAssetBundle } = await import('../src/engine/assets.js');
    const sr = 8000;
    const n = sr;
    const wav = Buffer.alloc(44 + n * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVE', 8);
    wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
    wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sr) * 8000), 44 + i * 2);
    const assets = createAssetBundle([{ path: 'audio/tone.wav', bytes: wav }]);
    const project = {
      version: 1 as const, sampleRate: 48000, channels: 2, master: { volume: 1 },
      tracks: [{ id: 't1', name: 'A', volume: 1, pan: 0, muted: false, solo: false,
        clips: [{ id: 'c1', assetPath: 'audio/tone.wav', start: 0, offset: 0, duration: 1, trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, gain: 1 }],
        effects: [], automation: [] }],
    };
    const a = await renderAudioInPage(project, assets);
    const b = await renderAudioInPage(project, assets);
    let peak = 0;
    for (let i = 44; i + 1 < a.length; i += 2) peak = Math.max(peak, Math.abs(a.readInt16LE(i)));
    expect(peak).toBeGreaterThan(0);
    expect(createHash('sha256').update(a).digest('hex')).toBe(createHash('sha256').update(b).digest('hex'));
  });
});
