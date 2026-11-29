import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RenderError } from '../errors.js';
import { getBrowserManager } from '../browser.js';
import { preparePage } from '../page.js';
import { compileJsx } from '../jsx-compiler.js';
import { buildDocument } from '../document-builder.js';
import { normalizeConfig } from '../render.js';
import { buildRuntimeScript } from './runtime.js';
import { evaluateFrame } from './evaluate.js';
import { computeAudioFeatures, frameAudio } from './audio.js';
import type { MotionProject } from './schema.js';
import type { AssetBundle } from '../assets.js';

export type MotionVideoFormat = 'mp4' | 'webm';

export interface MotionVideoOptions {
  browser?: ReturnType<typeof getBrowserManager>;
  assets?: AssetBundle;
  format?: MotionVideoFormat;
  onProgress?: (progress: { frame: number; frames: number; ratio: number }) => void;
  signal?: AbortSignal;
}

export interface MotionVideoResult {
  buffer: Buffer;
  mimeType: string;
  extension: MotionVideoFormat;
  metadata: {
    width: number;
    height: number;
    fps: number;
    duration: number;
    frames: number;
    format: MotionVideoFormat;
    bytes: number;
    renderMs: number;
    audio: boolean;
  };
}

function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

async function buildHtml(project: MotionProject): Promise<string> {
  const { composition } = project;
  let compiled;
  if (composition.inputType === 'jsx' || composition.inputType === 'tsx' || composition.inputType === 'next') {
    compiled = await compileJsx(composition.code, {
      loader: composition.inputType === 'tsx' || composition.inputType === 'next' ? 'tsx' : 'jsx',
      next: composition.inputType === 'next',
    });
  }
  const config = normalizeConfig({
    code: composition.code,
    inputType: composition.inputType,
    format: 'png',
    width: project.width,
    height: project.height,
    scale: 1,
    fullPage: false,
    transparent: false,
    backgroundColor: '#000000',
    quality: 90,
  });
  return buildDocument(config, compiled).html;
}

/** Deterministic frame-by-frame render streamed into ffmpeg. */
export async function renderMotionVideo(
  project: MotionProject,
  options: MotionVideoOptions = {},
): Promise<MotionVideoResult> {
  const started = Date.now();
  const format = options.format ?? 'mp4';
  const frames = Math.max(1, Math.round(project.duration * project.fps));
  const manager = options.browser ?? getBrowserManager();
  const workDir = await mkdtemp(join(tmpdir(), 'rasterly-motion-'));
  const out = join(workDir, `out.${format}`);
  const context = await manager.createContext();

  const checkAbort = () => {
    if (options.signal?.aborted) throw new RenderError('RENDER_TIMEOUT', 'Render cancelled');
  };

  try {
    const page = await preparePage(context, {
      width: project.width,
      height: project.height,
      timeoutMs: 30_000,
      html: await buildHtml(project),
      assets: options.assets,
      installClock: true,
      initScript: buildRuntimeScript(project),
    });

    let audioPath: string | undefined;
    let features: Awaited<ReturnType<typeof computeAudioFeatures>> | undefined;
    if (project.audio && options.assets) {
      const asset = options.assets.files.find((f) => f.path === project.audio!.assetPath);
      if (!asset) throw new RenderError('INVALID_INPUT', `Audio asset not found: ${project.audio.assetPath}`);
      const audioFile = join(workDir, 'audio.bin');
      await writeFile(audioFile, asset.bytes);
      audioPath = audioFile;
      features = await computeAudioFeatures(page, project.audio.assetPath, project.fps, project.duration);
    }

    const args = ['-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(project.fps), '-i', '-'];
    if (audioPath) args.push('-i', audioPath, '-c:a', 'aac', '-b:a', '192k', '-shortest');
    if (format === 'mp4') args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart');
    else args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30');
    args.push(out);

    const child = spawn(ffmpegPath(), args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    const closed = new Promise<void>((resolve, reject) => {
      child.on('error', (error) => reject(new RenderError('INTERNAL_ERROR', 'ffmpeg is required for video export', String(error))));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new RenderError('INTERNAL_ERROR', 'ffmpeg failed', stderr.slice(-4000)))));
    });
    const abort = () => child.kill('SIGKILL');
    options.signal?.addEventListener('abort', abort, { once: true });

    try {
      for (let i = 0; i < frames; i++) {
        checkAbort();
        const audio = features ? frameAudio(features, i) : undefined;
        await evaluateFrame(page, i, project.fps, project.duration, 'step', audio);
        const frame = await page.screenshot({ type: 'jpeg', quality: 90 });
        if (!child.stdin.write(frame)) await once(child.stdin, 'drain');
        options.onProgress?.({ frame: i + 1, frames, ratio: (i + 1) / frames });
      }
      child.stdin.end();
      await closed;
    } finally {
      options.signal?.removeEventListener('abort', abort);
    }

    const buffer = await readFile(out);
    return {
      buffer,
      mimeType: format === 'mp4' ? 'video/mp4' : 'video/webm',
      extension: format,
      metadata: {
        width: project.width,
        height: project.height,
        fps: project.fps,
        duration: project.duration,
        frames,
        format,
        bytes: buffer.length,
        renderMs: Date.now() - started,
        audio: Boolean(audioPath),
      },
    };
  } finally {
    await context.close().catch(() => undefined);
    manager.releaseContext();
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}