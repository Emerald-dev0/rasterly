import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToVideo } from '../src/engine/video.js';
import { BrowserManager } from '../src/engine/browser.js';

let manager: BrowserManager;
beforeAll(() => {
  manager = new BrowserManager({ concurrency: 2 });
});
afterAll(async () => {
  await manager.close();
});

const animation = `<style>
  @keyframes slide { from { transform: translateX(0) } to { transform: translateX(240px) } }
  .box { width: 80px; height: 80px; background: #5b8cff; animation: slide 1s linear infinite; }
</style><div class="box"></div>`;

describe('video export', () => {
  it('renders a deterministic H.264 MP4 with the requested frame count', async () => {
    const r = await renderToVideo(
      {
        code: animation,
        inputType: 'html',
        format: 'mp4',
        width: 400,
        height: 300,
        fps: 10,
        durationMs: 1000,
        mode: 'deterministic',
        backgroundColor: '#ffffff',
      },
      { browser: manager },
    );
    expect(r.mimeType).toBe('video/mp4');
    expect(r.extension).toBe('mp4');
    expect(r.metadata.frames).toBe(10);
    expect(r.metadata.mode).toBe('deterministic');
    // ISO BMFF: bytes 4..8 are "ftyp".
    expect(r.buffer.toString('ascii', 4, 8)).toBe('ftyp');
    expect(r.buffer.length).toBeGreaterThan(500);
  });

  it('renders a real-time WebM capture', async () => {
    const r = await renderToVideo(
      {
        code: animation,
        inputType: 'html',
        format: 'webm',
        width: 320,
        height: 240,
        fps: 15,
        durationMs: 1000,
        mode: 'realtime',
        backgroundColor: '#ffffff',
      },
      { browser: manager },
    );
    expect(r.mimeType).toBe('video/webm');
    expect(r.metadata.mode).toBe('realtime');
    // EBML magic.
    expect(r.buffer[0]).toBe(0x1a);
    expect(r.buffer[1]).toBe(0x45);
    expect(r.buffer[2]).toBe(0xdf);
    expect(r.buffer[3]).toBe(0xa3);
  });
});