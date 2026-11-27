import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import sharp from 'sharp';
import { renderToImage } from '../src/engine/render.js';
import { BrowserManager } from '../src/engine/browser.js';

let manager: BrowserManager;
beforeAll(() => {
  manager = new BrowserManager({ concurrency: 2 });
});
afterAll(async () => {
  await manager.close();
});

const base = {
  inputType: 'html' as const,
  format: 'png' as const,
  scale: 1 as const,
  transparent: false,
  backgroundColor: '#ffffff',
  quality: 90,
};

describe('canvas sizing', () => {
  it('full-page honours a 1080-wide design inside a 1200 config (no white strip)', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1080px;height:1440px;background:#5b8cff"></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1080);
    expect(r.metadata.height).toBe(1440);
  });

  it('full-page trims trailing whitespace when content is shorter than the config', async () => {
    const r = await renderToImage(
      { ...base, code: '<div style="height:600px;background:#5b8cff"></div>', width: 1200, height: 800, fullPage: true },
      { browser: manager },
    );
    expect(r.metadata.height).toBe(600);
  });

  it('full-page expands to content wider than the config', async () => {
    const r = await renderToImage(
      { ...base, code: '<div style="width:1400px;height:500px;background:#5b8cff"></div>', width: 1200, height: 800, fullPage: true },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1400);
    expect(r.metadata.height).toBe(500);
  });

  it('full-page respects a fluid 100%-width design', async () => {
    const r = await renderToImage(
      { ...base, code: '<div style="width:100%;height:500px;background:#5b8cff"></div>', width: 1000, height: 700, fullPage: true },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1000);
    expect(r.metadata.height).toBe(500);
  });

  it('custom size captures exactly the configured canvas', async () => {
    const r = await renderToImage(
      { ...base, code: '<div style="width:300px;height:200px;background:#5b8cff"></div>', width: 1200, height: 800, fullPage: false },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1200);
    expect(r.metadata.height).toBe(800);
  });

  it('custom size respects a portrait canvas', async () => {
    const r = await renderToImage(
      { ...base, code: '<div style="width:1080px;height:1440px;background:#5b8cff"></div>', width: 1080, height: 1440, fullPage: false },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1080);
    expect(r.metadata.height).toBe(1440);
  });

  it('full-page captures artwork that overflows via transform', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1080px;height:1200px;background:#eee;position:relative"><div style="position:absolute;left:0;top:0;width:1080px;height:300px;background:#5b8cff;transform:translateX(200px)"></div></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1280);
    expect(r.metadata.height).toBe(1200);
  });

  it('full-page ignores invisible layout wrappers that inflate scroll width', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1427px;height:1440px"><div style="width:1080px;height:1440px;background:#5b8cff"><div style="width:300px;height:200px;background:#ff3b00"></div></div></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1080);
    expect(r.metadata.height).toBe(1440);
  });

  it('full-page respects ancestor overflow clipping (no phantom width)', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1080px;height:1440px;overflow:hidden;position:relative;background:#eee"><img style="position:absolute;left:-70px;top:0;width:1497px;height:1200px;background:#5b8cff"></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1080);
    expect(r.metadata.height).toBe(1440);
  });

  it('renders referenced-but-unembedded common fonts without clipping', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1080px;height:300px;overflow:hidden;background:#ffffff"><div style="font:400 262px/1 Anton;letter-spacing:-3px;white-space:nowrap;color:#000000">DECEMBER</div></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    const { data, info } = await sharp(r.buffer).raw().toBuffer({ resolveWithObject: true });
    const w = info.width;
    const c = info.channels;
    const i = (150 * w + (w - 1)) * c;
    expect(r.metadata.width).toBe(1080);
    // Right edge must be the white background, not clipped black text.
    expect(data[i]).toBeGreaterThan(240);
  });

  it('full-page captures absolutely positioned artwork beyond the container', async () => {
    const r = await renderToImage(
      {
        ...base,
        code: '<div style="width:1080px;height:1200px;background:#eee;position:relative"><div style="position:absolute;left:1000px;top:0;width:400px;height:300px;background:#5b8cff"></div></div>',
        width: 1200,
        height: 800,
        fullPage: true,
      },
      { browser: manager },
    );
    expect(r.metadata.width).toBe(1400);
  });
});