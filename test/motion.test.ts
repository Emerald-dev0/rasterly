import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { renderMotionFrame, renderMotionVideo, compileJsx, createAssetBundle } from '../src/engine/index.js';
import { BrowserManager } from '../src/engine/browser.js';
import type { MotionProject } from '../src/engine/motion/schema.js';

let manager: BrowserManager;
beforeAll(() => {
  manager = new BrowserManager({ concurrency: 2 });
});
afterAll(async () => {
  await manager.close();
});

const project: MotionProject = {
  version: 1,
  width: 320,
  height: 240,
  fps: 10,
  duration: 1,
  lyrics: [],
  timeline: { tracks: [] },
  composition: {
    inputType: 'html',
    code: `<style>@keyframes m{from{transform:translateX(0)}to{transform:translateX(200px)}}.b{width:60px;height:60px;background:#5b8cff;animation:m 1s linear infinite}</style><div class="b"></div>`,
  },
};

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('motion foundation (M1)', () => {
  it('renders a deterministic frame as PNG with metadata', async () => {
    const r = await renderMotionFrame(project, 0, { browser: manager });
    const m = await sharp(r.buffer).metadata();
    expect(m.format).toBe('png');
    expect(m.width).toBe(320);
    expect(m.height).toBe(240);
    expect(r.frame).toBe(0);
    expect(r.time).toBe(0);
  });

  it('produces identical bytes for the same frame (reproducible)', async () => {
    const a = await renderMotionFrame(project, 5, { browser: manager });
    const b = await renderMotionFrame(project, 5, { browser: manager });
    expect(hash(a.buffer)).toBe(hash(b.buffer));
  });

  it('evaluates different frames to different output', async () => {
    const a = await renderMotionFrame(project, 0, { browser: manager });
    const b = await renderMotionFrame(project, 8, { browser: manager });
    expect(hash(a.buffer)).not.toBe(hash(b.buffer));
  });

  it('exposes the runtime to compositions (frame-driven DOM)', async () => {
    const runtimeProject: MotionProject = {
      ...project,
      composition: {
        inputType: 'html',
        code: `<div id="x" style="width:320px;height:240px"></div><script>
          RasterlyMotion.onFrame(function (s) {
            document.getElementById('x').style.background = s.frame % 2 ? '#000000' : '#ffffff';
          });
        </script>`,
      },
    };
    const even = await renderMotionFrame(runtimeProject, 0, { browser: manager });
    const odd = await renderMotionFrame(runtimeProject, 1, { browser: manager });
    expect(hash(even.buffer)).not.toBe(hash(odd.buffer));
  });

  it('compiles the rasterly-motion React bridge', async () => {
    const result = await compileJsx(
      `import { useMotion, useFrame } from 'rasterly-motion';
       export default function Scene(){ const m = useMotion(); const f = useFrame(); return <div>{f}:{m.time.toFixed(2)}</div>; }`,
      { loader: 'tsx' },
    );
    expect(result.code).toContain('useSyncExternalStore');
    expect(result.code).toContain('__RasterlyComponent');
  });

  it('renders a streaming MP4 with the requested frame count', async () => {
    const r = await renderMotionVideo(project, { browser: manager, format: 'mp4' });
    expect(r.mimeType).toBe('video/mp4');
    expect(r.metadata.frames).toBe(10);
    expect(r.metadata.audio).toBe(false);
    expect(r.buffer.toString('ascii', 4, 8)).toBe('ftyp');
  });

  it('renders with audio features and muxes the audio track', async () => {
    const sampleRate = 8000;
    const seconds = 0.6;
    const count = Math.round(sampleRate * seconds);
    const wav = Buffer.alloc(44 + count * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + count * 2, 4);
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
    wav.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i++) {
      wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 8000), 44 + i * 2);
    }
    const assets = createAssetBundle([{ path: 'audio/tone.wav', bytes: wav }]);
    const withAudio: MotionProject = {
      ...project,
      duration: 0.6,
      audio: { assetPath: 'audio/tone.wav', offset: 0, gain: 1 },
      composition: {
        inputType: 'html',
        code: `<div id="x" style="width:320px;height:240px"></div><script>RasterlyMotion.onFrame(function(s){document.getElementById('x').style.background='hsl('+(s.audio.energy*40)+',80%,50%)'})</script>`,
      },
    };
    const r = await renderMotionVideo(withAudio, { browser: manager, assets, format: 'mp4' });
    expect(r.metadata.audio).toBe(true);
    expect(r.metadata.frames).toBe(6);
    expect(r.buffer.toString('ascii', 4, 8)).toBe('ftyp');
  });

  it('resolves active lyrics from the timeline', async () => {
    const lyricProject: MotionProject = {
      ...project,
      duration: 2,
      lyrics: [
        { start: 0, end: 1, text: 'ONE' },
        { start: 1, end: 2, text: 'TWO' },
      ],
      composition: {
        inputType: 'html',
        code: `<div id="x" style="width:320px;height:240px"></div><script>RasterlyMotion.onFrame(function(s){document.getElementById('x').style.background=s.lyrics.activeLine==='TWO'?'#000':'#fff'})</script>`,
      },
    };
    const a = await renderMotionFrame(lyricProject, 5, { browser: manager });
    const b = await renderMotionFrame(lyricProject, 15, { browser: manager });
    expect(hash(a.buffer)).not.toBe(hash(b.buffer));
  });

  it('cancels an already-aborted render', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(renderMotionVideo(project, { browser: manager, signal: controller.signal })).rejects.toMatchObject({
      code: 'RENDER_TIMEOUT',
    });
  });
});