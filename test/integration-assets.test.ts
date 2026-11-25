import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import sharp from 'sharp';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { renderToImage } from '../src/engine/render.js';
import { BrowserManager } from '../src/engine/browser.js';
import { createAssetBundle } from '../src/engine/assets.js';
import { createApp, type ServerConfig } from '../src/server/app.js';
import { buildAssetForm, renderImage } from '../src/frontend/lib/api.js';
import type { RenderConfig } from '../src/engine/types.js';

let manager: BrowserManager;
const png = await sharp({
  create: { width: 48, height: 48, channels: 4, background: { r: 91, g: 140, b: 255, alpha: 1 } },
})
  .png()
  .toBuffer();
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="red"/></svg>',
);

beforeAll(() => {
  manager = new BrowserManager({ concurrency: 2 });
});
afterAll(async () => {
  await manager.close();
});

function cfg(overrides: Partial<RenderConfig>): RenderConfig {
  return {
    code: '<h1>Hi</h1>',
    inputType: 'html',
    format: 'png',
    width: 400,
    height: 300,
    scale: 1,
    fullPage: false,
    transparent: false,
    backgroundColor: '#ffffff',
    quality: 90,
    ...overrides,
  };
}

describe('asset rendering (engine)', () => {
  it('renders HTML with nested PNG, SVG and spaced filenames', async () => {
    const bundle = createAssetBundle([
      { path: 'assets/man.png', bytes: png },
      { path: 'assets/logo.svg', bytes: svg },
      { path: 'assets/my image.png', bytes: png },
    ]);
    const code = `
      <img src="./assets/man.png" width="48" height="48">
      <img src="/assets/logo.svg" width="32" height="32">
      <img src="./assets/my%20image.png" width="48" height="48">`;
    const r = await renderToImage(cfg({ code }), { browser: manager, assets: bundle });
    expect(r.metadata.missingAssets ?? []).toHaveLength(0);
    expect(r.metadata.bytes).toBeGreaterThan(200);
  });

  it('renders CSS background images', async () => {
    const bundle = createAssetBundle([{ path: 'assets/bg.jpg', bytes: png }]);
    const code = `<style>.hero{width:200px;height:120px;background:url('./assets/bg.jpg') center/cover}</style><div class="hero"></div>`;
    const r = await renderToImage(cfg({ code }), { browser: manager, assets: bundle });
    expect(r.metadata.missingAssets ?? []).toHaveLength(0);
  });

  it('serves local fonts referenced by @font-face', async () => {
    const bundle = createAssetBundle([{ path: 'assets/fonts/brand.woff2', bytes: Buffer.from('wOF2fontdata') }]);
    const code = `<style>@font-face{font-family:Brand;src:url('./assets/fonts/brand.woff2') format('woff2')}
      body{font-family:Brand}</style><h1>Font</h1>`;
    const r = await renderToImage(cfg({ code }), { browser: manager, assets: bundle });
    expect(r.metadata.missingAssets ?? []).toHaveLength(0);
  });

  it('resolves image references from JSX', async () => {
    const bundle = createAssetBundle([{ path: 'assets/man.png', bytes: png }]);
    const code = `export default function C(){ return <img src="/assets/man.png" width={48} height={48} alt="x" />; }`;
    const r = await renderToImage(cfg({ code, inputType: 'jsx' }), { browser: manager, assets: bundle });
    expect(r.metadata.missingAssets ?? []).toHaveLength(0);
  });

  it('reports missing assets instead of silently substituting', async () => {
    const bundle = createAssetBundle([{ path: 'assets/man.png', bytes: png }]);
    const code = `<img src="./assets/man.png"><img src="./assets/nope.png">`;
    const r = await renderToImage(cfg({ code }), { browser: manager, assets: bundle });
    expect(r.metadata.missingAssets?.some((m) => m.includes('nope.png'))).toBe(true);
  });

  it('keeps duplicate filenames in different folders distinct', async () => {
    const bundle = createAssetBundle([
      { path: 'a/x.png', bytes: png },
      { path: 'b/x.png', bytes: png },
    ]);
    const r = await renderToImage(cfg({ code: '<img src="/a/x.png"><img src="/b/x.png">' }), {
      browser: manager,
      assets: bundle,
    });
    expect(r.metadata.missingAssets ?? []).toHaveLength(0);
  });

  it('isolates assets between jobs', async () => {
    const a = createAssetBundle([{ path: 'a.png', bytes: png }]);
    const b = createAssetBundle([{ path: 'b.png', bytes: png }]);
    const ra = await renderToImage(cfg({ code: '<img src="/a.png">' }), { browser: manager, assets: a });
    const rb = await renderToImage(cfg({ code: '<img src="/b.png">' }), { browser: manager, assets: b });
    const cross = await renderToImage(cfg({ code: '<img src="/b.png">' }), { browser: manager, assets: a });
    expect(ra.metadata.missingAssets ?? []).toHaveLength(0);
    expect(rb.metadata.missingAssets ?? []).toHaveLength(0);
    expect(cross.metadata.missingAssets?.some((m) => m.includes('b.png'))).toBe(true);
  });

  it('cleans up browser contexts after asset renders', async () => {
    const bundle = createAssetBundle([{ path: 'a.png', bytes: png }]);
    await renderToImage(cfg({ code: '<img src="/a.png">' }), { browser: manager, assets: bundle });
    expect(manager.activeContextCount).toBe(0);
  });
});

describe('asset upload API', () => {
  let server: Server;
  let base: string;
  let store: { clear(): void; size: number };

  beforeAll(async () => {
    const config: ServerConfig = {
      port: 0,
      host: '127.0.0.1',
      maxRequestBytes: '2mb',
      enableUrlCapture: false,
      urlAllowedHosts: [],
      urlBlockedHosts: [],
      renderTimeoutMs: 30000,
      renderConcurrency: 2,
    };
    const app = createApp(config);
    store = (app as unknown as { assetStore: { clear(): void; size: number } }).assetStore;
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    store.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('uploads files, preserves paths, and renders with them', async () => {
    const form = new FormData();
    form.append('assets/man.png', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'man.png');
    const up = await fetch(`${base}/api/assets`, { method: 'POST', body: form });
    expect(up.status).toBe(200);
    const body = (await up.json()) as { assetId: string; assets: { path: string }[] };
    expect(body.assets.map((a) => a.path)).toContain('assets/man.png');

    const res = await fetch(`${base}/api/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: '<img src="./assets/man.png" width="48" height="48">',
        inputType: 'html',
        assetId: body.assetId,
        format: 'png',
        width: 300,
        height: 200,
        scale: 1,
        fullPage: false,
        transparent: false,
        backgroundColor: '#ffffff',
        quality: 90,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    const meta = JSON.parse(res.headers.get('x-rasterly-metadata') ?? '{}');
    expect(meta.missingAssets ?? []).toHaveLength(0);
  });

  it('rejects invalid file types', async () => {
    const form = new FormData();
    form.append('bad.exe', new Blob([new Uint8Array([0])], { type: 'application/octet-stream' }), 'bad.exe');
    const up = await fetch(`${base}/api/assets`, { method: 'POST', body: form });
    expect(up.status).toBe(400);
  });

  it('extracts a ZIP project and rejects path traversal', async () => {
    // Build a minimal stored ZIP with one good entry and one traversal entry.
    const { buildZipForTest } = await import('./zip-fixture.js');
    const good = buildZipForTest([{ name: 'index.html', data: Buffer.from('<h1>zip</h1>') }]);
    const form = new FormData();
    form.append('archive.zip', new Blob([new Uint8Array(good)], { type: 'application/zip' }), 'p.zip');
    const up = await fetch(`${base}/api/assets`, { method: 'POST', body: form });
    expect(up.status).toBe(200);
    const body = (await up.json()) as { assetId: string; entry?: { path: string } };
    expect(body.entry?.path).toBe('index.html');

    const evil = buildZipForTest([{ name: '../evil.png', data: Buffer.from([1]) }]);
    const form2 = new FormData();
    form2.append('archive.zip', new Blob([new Uint8Array(evil)], { type: 'application/zip' }), 'e.zip');
    const up2 = await fetch(`${base}/api/assets`, { method: 'POST', body: form2 });
    expect(up2.status).toBe(400);
  });

  it('returns 404 for an unknown/expired asset id', async () => {
    const res = await fetch(`${base}/api/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: '<h1>x</h1>',
        inputType: 'html',
        assetId: '00000000-0000-0000-0000-000000000000',
        format: 'png',
        width: 100,
        height: 100,
        scale: 1,
        fullPage: false,
        transparent: false,
        backgroundColor: '#fff',
        quality: 90,
      }),
    });
    expect(res.status).toBe(404);
  });

  describe('UI/API boundary (real client form + render client)', () => {
    const withBase = async (fn: () => Promise<void>) => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
        realFetch(
          typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input,
          init,
        )) as typeof fetch;
      try {
        await fn();
      } finally {
        globalThis.fetch = realFetch;
      }
    };

    const render = (code: string, assetId: string) =>
      renderImage({
        code,
        inputType: 'html',
        assetId,
        format: 'png',
        width: 400,
        height: 300,
        scale: 1,
        fullPage: false,
        transparent: false,
        backgroundColor: '#ffffff',
        quality: 90,
      });

    it('resolves ./assets SVG refs when files were added without folder context', async () => {
      await withBase(async () => {
        const form = buildAssetForm({
          files: [
            new File([new Uint8Array(svg)], 'logo.svg', { type: 'image/svg+xml' }),
            new File([new Uint8Array(svg)], 'illustration.svg', { type: 'image/svg+xml' }),
          ],
          zip: null,
          remove: [],
        });
        const up = await fetch(`${base}/api/assets`, { method: 'POST', body: form });
        const { assetId } = (await up.json()) as { assetId: string };
        const res = await render(
          '<img src="./assets/logo.svg"><img src="./assets/illustration.svg">',
          assetId,
        );
        expect(res.metadata.missingAssets ?? []).toHaveLength(0);
      });
    });

    it('resolves folder-style uploads with exact relative paths', async () => {
      await withBase(async () => {
        const logo = new File([new Uint8Array(svg)], 'logo.svg', { type: 'image/svg+xml' });
        Object.defineProperty(logo, 'webkitRelativePath', { value: 'assets/logo.svg' });
        const form = buildAssetForm({ files: [logo], zip: null, remove: [] });
        const up = await fetch(`${base}/api/assets`, { method: 'POST', body: form });
        const { assetId } = (await up.json()) as { assetId: string };
        const res = await render('<img src="./assets/logo.svg">', assetId);
        expect(res.metadata.missingAssets ?? []).toHaveLength(0);
      });
    });
  });
});