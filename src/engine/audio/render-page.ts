import { build } from 'esbuild';
import { getBrowserManager } from '../browser.js';
import type { AudioProject } from './model.js';
import type { AssetBundle } from '../assets.js';

let bundlePromise: Promise<string> | null = null;

async function getBundle(): Promise<string> {
  if (!bundlePromise) {
    bundlePromise = build({
      stdin: {
        contents: `import { renderProject, encodeWavBytes } from './src/engine/audio/index.js';
window.__rasterlyAudio = { renderProject, encodeWavBytes };`,
        resolveDir: process.cwd(),
        sourcefile: 'audio-entry.js',
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['chrome110'],
      logLevel: 'silent',
    }).then((result) => result.outputFiles?.[0]?.text ?? '');
  }
  return bundlePromise;
}

/** Render a project to WAV bytes using headless Chromium (OfflineAudioContext). */
export async function renderAudioInPage(
  project: AudioProject,
  assets: AssetBundle,
  duration?: number,
): Promise<Buffer> {
  const manager = getBrowserManager();
  const context = await manager.createContext();
  try {
    const page = await context.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: await getBundle() });
    const payload = {
      project,
      duration,
      assets: assets.files.map((f) => ({ path: f.path, base64: Buffer.from(f.bytes).toString('base64') })),
    };
    const base64 = await page.evaluate(async (data: typeof payload) => {
      const w = window as unknown as { __rasterlyAudio: { renderProject: any; encodeWavBytes: any } };
      const AudioCtor = (window as unknown as { AudioContext: typeof AudioContext }).AudioContext;
      const ctx = new AudioCtor();
      const buffers = new Map<string, AudioBuffer>();
      for (const asset of data.assets) {
        const binary = atob(asset.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        buffers.set(asset.path, await ctx.decodeAudioData(bytes.buffer));
      }
      const rendered = await w.__rasterlyAudio.renderProject(
        data.project,
        (path: string) => buffers.get(path),
        data.duration ? { duration: data.duration } : {},
      );
      const wav: Uint8Array = w.__rasterlyAudio.encodeWavBytes(rendered.buffer);
      await ctx.close();
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < wav.length; i += chunk) {
        binary += String.fromCharCode(...wav.subarray(i, i + chunk));
      }
      return btoa(binary);
    }, payload);
    return Buffer.from(base64, 'base64');
  } finally {
    manager.releaseContext();
    await context.close().catch(() => undefined);
  }
}