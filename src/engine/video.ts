import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RenderError } from './errors.js';
import { getBrowserManager } from './browser.js';
import { preparePage } from './page.js';
import { compileJsx } from './jsx-compiler.js';
import { buildDocument } from './document-builder.js';
import { normalizeConfig } from './render.js';
import type { AssetBundle } from './assets.js';
import type { InputType, NormalizedRenderConfig } from './types.js';

export type VideoFormat = 'mp4' | 'webm';
export type CaptureMode = 'deterministic' | 'realtime';

export interface VideoConfig {
  code: string;
  inputType: InputType;
  format: VideoFormat;
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  mode: CaptureMode;
  fullPage?: boolean;
  transparent?: boolean;
  backgroundColor: string;
  timeoutMs?: number;
}

export interface VideoMetadata {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  frames: number;
  format: VideoFormat;
  mode: CaptureMode;
  bytes: number;
  renderMs: number;
}

export interface VideoResult {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  metadata: VideoMetadata;
}

export interface VideoOptions {
  browser?: ReturnType<typeof getBrowserManager>;
  assets?: AssetBundle;
}

const MIME: Record<VideoFormat, string> = { mp4: 'video/mp4', webm: 'video/webm' };

function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

async function runFfmpeg(args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    child.on('error', (error) =>
      reject(new RenderError('INTERNAL_ERROR', 'ffmpeg is required for video export', String(error))),
    );
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new RenderError('INTERNAL_ERROR', 'ffmpeg failed', stderr.slice(-4000)));
    });
  });
}

async function encodeFrames(dir: string, fps: number, out: string, format: VideoFormat): Promise<void> {
  const codec = format === 'mp4' ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18'] : ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30'];
  await runFfmpeg([
    '-y',
    '-framerate', String(fps),
    '-i', join(dir, 'f%05d.png'),
    ...codec,
    '-movflags', '+faststart',
    out,
  ]);
}

async function buildHtml(config: NormalizedRenderConfig): Promise<string> {
  let compiled;
  if (config.inputType === 'jsx' || config.inputType === 'tsx' || config.inputType === 'next') {
    compiled = await compileJsx(config.code, {
      loader: config.inputType === 'tsx' || config.inputType === 'next' ? 'tsx' : 'jsx',
      next: config.inputType === 'next',
    });
  }
  return buildDocument(config, compiled).html;
}

export async function renderToVideo(input: VideoConfig, options: VideoOptions = {}): Promise<VideoResult> {
  const started = Date.now();
  const base = normalizeConfig({
    code: input.code,
    inputType: input.inputType,
    format: 'png',
    width: input.width,
    height: input.height,
    scale: 1,
    fullPage: input.fullPage ?? false,
    transparent: input.transparent ?? false,
    backgroundColor: input.backgroundColor,
    quality: 90,
    timeoutMs: input.timeoutMs,
  });
  const fps = Math.max(1, Math.min(60, Math.round(input.fps)));
  const durationMs = Math.max(100, Math.min(120_000, Math.round(input.durationMs)));
  const frames = Math.max(1, Math.round((durationMs / 1000) * fps));
  const manager = options.browser ?? getBrowserManager();
  const workDir = await mkdtemp(join(tmpdir(), 'rasterly-video-'));
  const frameDir = join(workDir, 'frames');
  await mkdir(frameDir);

  try {
    if (input.mode === 'realtime') {
      const context = await manager.createContext({
        recordVideo: { dir: workDir, size: { width: input.width, height: input.height } },
      });
      try {
        const page = await preparePage(context, {
          width: input.width,
          height: input.height,
          timeoutMs: base.timeoutMs,
          html: await buildHtml(base),
          assets: options.assets,
        });
        await page.waitForTimeout(durationMs);
        const video = page.video();
        await context.close();
        manager.releaseContext();
        const webmPath = video ? await video.path() : null;
        if (!webmPath) throw new RenderError('INTERNAL_ERROR', 'No video was recorded');
        const out = join(workDir, `out.${input.format}`);
        if (input.format === 'webm') {
          await writeFile(out, await readFile(webmPath));
        } else {
          await runFfmpeg(['-y', '-i', webmPath, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', out]);
        }
        const buffer = await readFile(out);
        return {
          buffer,
          mimeType: MIME[input.format],
          extension: input.format,
          metadata: {
            width: input.width,
            height: input.height,
            fps,
            durationMs,
            frames,
            format: input.format,
            mode: 'realtime',
            bytes: buffer.length,
            renderMs: Date.now() - started,
          },
        };
      } catch (error) {
        await context.close().catch(() => undefined);
        manager.releaseContext();
        throw error;
      }
    }

    // Deterministic: step the document clock + Web Animations one frame at a time.
    const context = await manager.createContext();
    try {
      const page = await preparePage(context, {
        width: input.width,
        height: input.height,
        timeoutMs: base.timeoutMs,
        html: await buildHtml(base),
        assets: options.assets,
        installClock: true,
      });
      await page.evaluate(() => {
        for (const a of document.getAnimations()) {
          try {
            a.pause();
            a.currentTime = 0;
          } catch {
            /* ignore */
          }
        }
      });
      const step = 1000 / fps;
      for (let i = 0; i < frames; i++) {
        const t = i * step;
        await page.evaluate((time) => {
          for (const a of document.getAnimations()) {
            try {
              a.currentTime = time;
            } catch {
              /* ignore */
            }
          }
        }, t);
        await page.clock.runFor(step);
        const buf = await page.screenshot({ type: 'png' });
        await writeFile(join(frameDir, `f${String(i).padStart(5, '0')}.png`), buf);
      }
      const out = join(workDir, `out.${input.format}`);
      await encodeFrames(frameDir, fps, out, input.format);
      const buffer = await readFile(out);
      return {
        buffer,
        mimeType: MIME[input.format],
        extension: input.format,
        metadata: {
          width: input.width,
          height: input.height,
          fps,
          durationMs,
          frames,
          format: input.format,
          mode: 'deterministic',
          bytes: buffer.length,
          renderMs: Date.now() - started,
        },
      };
    } finally {
      manager.releaseContext();
      await context.close().catch(() => undefined);
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}