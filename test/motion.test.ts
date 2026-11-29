import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { renderMotionFrame, compileJsx } from '../src/engine/index.js';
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
});